import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { discoverRepositories } from "./repository-discovery.ts";
import { commitActivity, githubOrigin, publishReview, type Publication } from "./github-activity.ts";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { WorkerReview } from "../../shared/workers.ts";
import { workspacePath } from "../../shared/workspace.ts";

const execute = promisify(execFile);
const reviewing = new Set<string>();
const diffOptions = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--full-index",
  "--src-prefix=a/", "--dst-prefix=b/"];

export type ReviewScope = "all" | "staged" | "unstaged" | "last" | "branch";
export type ReviewRequest = {
  action?: "stage" | "unstage" | "commit" | "resolve";
  discover?: boolean;
  search?: string;
  contents?: boolean;
  publish?: Publication;
  remoteInfo?: boolean;
  maintenance?: "lock" | "unlock" | "remove";
  target?: string;
  expectedBranch?: string;
  expectedHead?: string;
  hunk?: number;
  ignoreWhitespace?: boolean;
  branchName?: string;
  create?: boolean;
  base?: string;
  scope?: ReviewScope;
  file?: string;
  snapshot?: string;
  message?: string;
};

function parseStatus(status: string) {
  return status.split("\0").filter(Boolean).map(row => {
    const code = row.slice(0, 2);
    const file = row.slice(3);
    const conflict = ["DD", "AU", "UD", "UA", "DU", "AA", "UU"].includes(code);
    const eligible = !conflict && !!file && !file.includes("\uFFFD") && !file.endsWith("/");
    return {
      file, code, conflict,
      staged: eligible && code[0] !== " " && code[0] !== "?",
      unstaged: eligible && code[1] !== " ",
    };
  });
}

// Use Git's NUL-delimited paths, including spaces, tabs and embedded newlines.
function parseWorktrees(output: string, root: string) {
  return output.split("\0\0").flatMap((block, ordinal) => {
    const fields = block.split("\0");
    const directory = fields[0]?.slice("worktree ".length);
    if (!directory || fields.includes("bare") || fields.some(field => field.startsWith("prunable"))) return [];
    const branch = fields.find(field => field.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
    return [{ directory, branch, main: ordinal === 0, head: fields.find(field => field.startsWith("HEAD "))?.slice(5),
      current: !path.relative(root, directory),
      locked: fields.some(field => field.startsWith("locked")),
      commit: fields.find(field => field.startsWith("HEAD "))?.slice(5, 13) }];
  });
}

// Only offer individual hunks for regular, existing text files. Git quotes unusual
// paths and encodes mode changes, symlinks, submodules and deletions differently.
// Always reconstruct the exact patch from a freshly validated server snapshot.
function reviewHunks(diff: string) {
  const lines = diff.split("\n");
  const hunks: { line: number; file: string; start: number; end: number }[] = [];
  let start = -1;
  for (let line = 0; line < lines.length; line++) {
    if (lines[line].startsWith("diff --git ")) start = line;
    if (start < 0 || !/^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/.test(lines[line]) ||
        !/^index [0-9a-f]{40,64}\.\.[0-9a-f]{40,64} 100(?:644|755)$/.test(lines[start + 1])) continue;
    const file = lines[start + 2]?.match(/^--- a\/([^\t\r\n"\\]+)\t?$/)?.[1];
    if (!file || lines[start] !== "diff --git a/" + file + " b/" + file ||
        lines[start + 3]?.replace(/\t$/, "") !== "+++ b/" + file) continue;
    let end = line + 1;
    while (end < lines.length && /^[ +\\-]/.test(lines[end])) end++;
    hunks.push({ line, file, start, end });
    line = end - 1;
  }
  return hunks;
}

function applyHunk(cwd: string, env: NodeJS.ProcessEnv, patch: string, reverse: boolean) {
  return new Promise<void>((resolve, reject) => {
    const proc = execFile("git", ["apply", "--cached", "--whitespace=nowarn", ...(reverse ? ["--reverse"] : []), "-"],
      { cwd, env, windowsHide: true, timeout: 15000 }, error => {
        if (error) reject(Error("Git could not apply this hunk to the index. Refresh and review the current changes."));
        else resolve();
      });
    proc.stdin?.on("error", reject);
    proc.stdin?.end(patch);
  });
}

// The route resolves the active trusted project. Only paths and revisions
// returned by Git in this repository can be used as action targets.
export async function reviewWorkspace(cwd: string, request: ReviewRequest, active?: () => string[]) {
  const { maintenance, discover, remoteInfo, publish } = request;
  if ([maintenance, discover, remoteInfo, publish, request.action, request.create].filter(Boolean).length > 1)
    throw Error("Choose one Git review action at a time.");
  if (discover === true) return discoverRepositories(cwd, request.search, request.contents === true);
  const { action, scope = "all", create = false } = request;
  if (!["all", "staged", "unstaged", "last", "branch"].includes(scope)) throw Error("Unknown Git review scope.");
  if (action && (request.ignoreWhitespace || scope === "branch" || scope === "last")) throw Error("Use a full working tree diff to change the index.");
  if (request.hunk !== undefined && !((action === "stage" && scope === "unstaged") || (action === "unstage" && scope === "staged"))) {
    throw Error("Open staged or unstaged changes to select a hunk.");
  }
  if (typeof create !== "boolean" || (create && action)) throw Error("Invalid worktree request.");
  if (action !== undefined && !["stage", "unstage", "commit", "resolve"].includes(action)) throw Error("Unknown Git action.");
  const env = gitEnvironment();
  async function git(...args: string[]) {
    const { stdout } = await execute("git", ["--no-pager", "--literal-pathspecs", ...args], {
      cwd, windowsHide: true, timeout: action || create ? 120_000 : 15_000, maxBuffer: 4 * 1024 * 1024,
      encoding: "utf8", env,
    });
    return stdout;
  }

  const root = (await git("rev-parse", "--show-toplevel")).replace(/\r?\n$/, "");
  if (path.relative(root, cwd)) throw Error("Open the Git repository root to review this workspace.");
  const lock = workspacePath(root);
  if (reviewing.has(lock)) throw Error("A Git action is in progress. Refresh when it finishes.");
  if (action || create || maintenance || publish) reviewing.add(lock);
  try {
    const commit = (await git("rev-parse", "--verify", "HEAD")).trim();
    const branch = (await git("branch", "--show-current")).trim();
    const branches = async () => (await git("for-each-ref", "--sort=-committerdate", "--format=%(refname:strip=2)", "refs/heads/"))
      .split("\n").filter(Boolean);
    if (publish) {
      if (request.expectedHead !== commit || request.expectedBranch !== branch)
        throw Error("Branch or commit changed. Refresh the review.");
      return await publishReview(cwd, await git("remote", "get-url", "origin"), branch, commit, publish);
    }
    if (remoteInfo === true) {
      if (request.expectedHead !== commit) throw Error("The current commit changed. Refresh the review.");
      const remote = await git("remote", "get-url", "origin");
      return commitActivity(cwd,remote,commit);
    }
    if (maintenance) {
      if (!["lock", "unlock", "remove"].includes(maintenance)) throw Error("Unknown worktree action.");
      const tree = parseWorktrees(await git("worktree", "list", "--porcelain", "-z"), root)
        .find(item => item.directory === request.target);
      if (!tree || tree.current || tree.main || !tree.head || tree.head !== request.expectedHead ||
          tree.branch !== request.expectedBranch || tree.locked !== (maintenance === "unlock"))
        throw Error("This worktree changed or is unavailable. Refresh before continuing.");
      if (maintenance === "remove") {
        if (!tree.branch || !active) throw Error("Keep detached worktrees until their commits have a branch.");
        const directory = await realpath(tree.directory);
        const status = await git("-C", directory, "--no-optional-locks", "status", "--porcelain=v1", "--ignored", "--untracked-files=all");
        if (status) throw Error("Keep this worktree until you have reviewed its changed, untracked and ignored files.");
        const checkouts = await Promise.all(active().map(item => realpath(item).catch(() => item)));
        if (checkouts.some(item => {
          const relative = path.relative(directory, item);
          return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..";
        })) throw Error("A chat still uses this worktree. Close it before removing this folder.");
      }
      await git("worktree", maintenance, "--", tree.directory);
      return { maintained: maintenance };
    }
    if (create) {
      let start = commit;
      if (request.base) {
        const name = (await branches()).find(item => item === request.base);
        if (!name) throw Error("The selected branch is no longer available.");
        start = (await git("rev-parse", "--verify", "refs/heads/" + name + "^{commit}")).trim();
      }
      const suffix = randomUUID().slice(0, 10);
      const destination = path.join(path.dirname(root), path.basename(root) + "-chat-" + suffix);
      const newBranch = request.branchName || "chat/" + suffix;
      if (typeof newBranch !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,99}$/.test(newBranch) ||
          await git("check-ref-format", "--branch", newBranch).then(() => false, () => true)) {
        throw Error("Choose a valid branch name using letters, numbers, slashes, dots, underscores and hyphens.");
      }
      await git("worktree", "add", "-b", newBranch, destination, start);
      return { destination, branch: newBranch, start };
    }

    const [status, index] = await Promise.all([
      git("--no-optional-locks", "status", "--porcelain=v1", "--no-renames", "-z", "--untracked-files=all"),
      git("diff", ...diffOptions, "--cached", "--raw", "--no-abbrev", "-z", commit, "--"),
    ]);
    const files = parseStatus(status);
    const file = request.file === undefined ? undefined : files.find(item => item.file === request.file);
    if (request.file !== undefined && !file) throw Error("The file changed. Refresh the review.");
    let compareBase: string | undefined;
    if (scope === "branch") {
      if (!request.base || !(await branches()).includes(request.base)) throw Error("Choose a local branch to compare.");
      compareBase = (await git("merge-base", "refs/heads/" + request.base, commit)).trim();
    }
    const comparison = compareBase ? ["diff", ...diffOptions, compareBase, commit] : scope === "last"
      ? ["show", "--format=", "--diff-merges=first-parent", ...diffOptions, commit]
      : ["diff", ...diffOptions, ...(scope === "staged" ? ["--cached", commit] : scope === "all" ? [commit] : [])];
    const diff = await git(...comparison, ...(request.ignoreWhitespace ? ["--ignore-all-space"] : []), "--");
    const hunks = !request.ignoreWhitespace && !diff.includes("\uFFFD") && (scope === "staged" || scope === "unstaged")
      ? reviewHunks(diff) : [];
    // Include the index's object IDs even for binary changes and split edits
    // where the combined HEAD-to-working-tree diff can be empty.
    const snapshot = createHash("sha256").update(JSON.stringify([branch, commit, scope, status, index, diff, compareBase, !!request.ignoreWhitespace])).digest("hex");
    if (action) {
      if (request.snapshot !== snapshot) throw Error("Git changes have moved on. Refresh and review them again.");
      if (action === "commit") {
        const message = request.message;
        if (scope !== "staged" || !files.some(item => item.staged) || files.some(item => item.conflict)) {
          throw Error("Review staged files and resolve conflicts before committing.");
        }
        if (typeof message !== "string" || !message.trim() || message.length > 2000 || message.includes("\0")) {
          throw Error("Enter a commit message of up to 2,000 characters.");
        }
        await git("commit", "-m", message.trim());
      } else {
        if (!file || !(action === "resolve" ? file.conflict && scope === "all" : action === "stage" ? file.unstaged : file.staged)) throw Error("Review the current file status before continuing.");
        // A literal directory pathspec can still recursively stage children if a
        // tracked file was replaced by a folder. Never pass Git that target.
        const relative = path.relative(root, path.resolve(root, file.file));
        if (!relative || path.isAbsolute(relative) || relative.split(path.sep)[0] === "..") {
          throw Error("Select a file in this repository.");
        }
        const stat = await lstat(path.join(root, relative)).catch(error => {
          if (error.code !== "ENOENT") throw error;
          return undefined;
        });
        if (stat?.isDirectory() || files.some(item => item.file.startsWith(file.file + "/"))) {
          throw Error("Review directories and submodules directly in Git.");
        }
        if (action === "resolve") {
          const target = path.join(root, relative);
          if (!stat?.isFile() || stat.size > 2 * 1024 * 1024 || path.relative(target, await realpath(target)))
            throw Error("Resolve deleted, linked and large files directly in Git.");
          const content = await readFile(target, "utf8");
          if (content.includes("\0") || content.includes("\uFFFD") || /^(?:<{7,}|>{7,}|={7,}|\|{7,})(?: |$)/m.test(content))
            throw Error("Remove conflict markers, save the file, then refresh the review before marking it resolved.");
          await git("add", "--", file.file);
        } else if (request.hunk !== undefined) {
          const hunk = hunks.find(item => item.line === request.hunk && item.file === file.file);
          if (!hunk || file.conflict) throw Error("This hunk is unavailable. Refresh the review.");
          const lines = diff.split("\n");
          const patch = [...lines.slice(hunk.start, hunk.start + 4), ...lines.slice(hunk.line, hunk.end), ""].join("\n");
          await applyHunk(cwd, env, patch, action === "unstage");
        } else if (action === "stage") await git("add", "--", file.file);
        else await git("restore", "--staged", "--source=" + commit, "--", file.file);
      }
      return { completed: action };
    }
    const [worktrees, names] = await Promise.all([git("worktree", "list", "--porcelain", "-z"), branches()]);
    const github = await git("remote", "get-url", "origin").then(githubOrigin, () => undefined);
    return { files, diff, commit, branch, scope, snapshot, github, branches: names, worktrees: parseWorktrees(worktrees, root),
      hunks: hunks.map(({ file, line, end }) => ({ file, line, end })), compareBase,
      compareBranch: compareBase ? request.base : undefined, ignoreWhitespace: !!request.ignoreWhitespace };
  } finally {
    if (action || create || maintenance || publish) reviewing.delete(lock);
  }
}

export type WorkspaceReview = Extract<Awaited<ReturnType<typeof reviewWorkspace>>, { snapshot: string }>;

function gitEnvironment() {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const key of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i.test(key))
      delete env[key];
  }
  return env;
}

// A saved link should never confer review access to a replacement repository.
export async function verifyLinkedCheckout(parent: string, child: string, expectedBranch?: string) {
  async function common(cwd: string) {
    const { stdout } = await execute("git", ["rev-parse","--path-format=absolute","--git-common-dir"],
      { cwd, env: gitEnvironment(), windowsHide:true, timeout:5000, maxBuffer:65536, encoding:"utf8" });
    return realpath(stdout.replace(/\r?\n$/, ""));
  }
  const [left,right] = await Promise.all([common(parent), common(child)]);
  if (path.relative(left,right)) throw Error("The linked checkout no longer belongs to this project.");
  if (expectedBranch) {
    const { stdout } = await execute("git", ["worktree", "list", "--porcelain", "-z"],
      { cwd: parent, env: gitEnvironment(), windowsHide: true, timeout: 5000, encoding: "utf8" });
    const folder = await realpath(child);
    if (path.relative(child, folder) || !parseWorktrees(stdout, parent).some(tree =>
        !tree.main && !tree.current && !path.relative(folder, tree.directory) && tree.branch === expectedBranch))
      throw Error("The linked worktree was moved or switched to another branch.");
  }
}

// Only the saved child link supplies the Git target. Compare immutable commit IDs
// and re-create the exact preview before making any change to either checkout.
export async function reviewWorkerTree(parent: string, child: string, id: string, branch: string,
  base: string, action: "review" | "integrate" | "cleanup", expected: string | undefined, guard: () => void) {
  const [root, folder] = await Promise.all([realpath(parent), realpath(child)]);
  if (path.relative(child, folder) || path.relative(path.dirname(root), path.dirname(folder)) ||
      !path.basename(folder).startsWith(path.basename(root) + "-chat-") ||
      !/^agent\/[0-9a-f-]{12}$/.test(branch) || !/^[0-9a-f]{40,64}$/.test(base))
    throw Error("The linked worktree no longer matches the original project.");
  const locks = [root, folder].map(workspacePath);
  if (locks.some(key => reviewing.has(key))) throw Error("Wait for the current Git operation to finish.");
  for (const key of locks) reviewing.add(key);
  const env = gitEnvironment();
  async function git(cwd: string, ...args: string[]) {
    const { stdout } = await execute("git", ["--no-pager", "--literal-pathspecs", ...args], {
      cwd, env, windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024, encoding: "utf8",
    });
    return stdout;
  }
  const status = (cwd: string, ignored = false) => git(cwd, "--no-optional-locks", "status",
    "--porcelain=v1", "--no-renames", "-z", "--untracked-files=all", "--ignore-submodules=none",
    ...(ignored ? ["--ignored=matching"] : []));
  async function pair() {
    const trees = parseWorktrees(await git(root, "worktree", "list", "--porcelain", "-z"), root);
    const owner = trees.find(tree => tree.current);
    const worker = trees.find(tree => !tree.main && !tree.current && !path.relative(folder, tree.directory));
    if (!worker?.head || worker.branch !== branch || !owner?.head || !owner.branch)
      throw Error("Check both worktree paths and branches in Git review.");
    return { head: owner.head, branch: owner.branch, workerHead: worker.head, locked: worker.locked };
  }
  try {
    await verifyLinkedCheckout(root, folder);
    const info = await pair();
    const { head, workerHead } = info;
    const [parentStatus, childStatus, common] = await Promise.all([
      status(root), status(folder, true), git(root, "merge-base", head, workerHead),
      git(root, "merge-base", "--is-ancestor", base, workerHead),
      git(root, "merge-base", "--is-ancestor", base, head),
    ]);
    const entries = childStatus.split("\0").filter(Boolean);
    const localChanges = entries.filter(row => !row.startsWith("!! "));
    const ignored = entries.length !== localChanges.length;
    let outcome: WorkerReview["outcome"] = localChanges.length ? "pending"
      : common.trim() === workerHead ? "included"
      : common.trim() === head ? "fastForward" : "stage";
    let target = workerHead;
    if (outcome === "stage") {
      try {
        target = (await git(root, "merge-tree", "--write-tree", head, workerHead)).trim();
        if (!/^[0-9a-f]{40,64}$/.test(target)) throw Error("Git could not produce a clean merge preview.");
      } catch (error: any) {
        if (error.code !== 1) throw error;
        outcome = "conflicts";
      }
    }
    const diff = outcome === "pending" ? await git(folder, "diff", ...diffOptions, base, "--")
      : await git(root, "diff", ...diffOptions, outcome === "conflicts" ? common.trim() : head,
        outcome === "included" ? head : target, "--");
    if (outcome === "stage" && !diff) outcome = "included";
    const snapshot = createHash("sha256").update(JSON.stringify([
      root, folder, id, branch, base, info, target, outcome, parentStatus, childStatus, diff,
    ])).digest("hex");
    const review: WorkerReview = { id, ...info, diff, snapshot, localChanges, ignored, outcome,
      parentDirty: !!parentStatus };
    if (action === "review") return review;
    if (expected !== snapshot) throw Error("The worktree changed. Refresh and review the new changes.");
    if (localChanges.length) throw Error("Commit or move the subagent’s outstanding files before continuing.");
    const [latest, latestChild, latestParent] = await Promise.all([pair(), status(folder, true), status(root)]);
    if (JSON.stringify(info) !== JSON.stringify(latest) || latestChild !== childStatus || latestParent !== parentStatus)
      throw Error("Git changed while checking the worktree. Refresh and review again.");
    guard();
    if (action === "cleanup") {
      if (info.locked || ignored) throw Error("Unlock the worktree and move ignored files before removing it.");
      // No --force, no branch deletion. Even an unmerged result stays recoverable.
      await git(root, "worktree", "remove", "--", folder);
    } else {
      if (parentStatus || (outcome !== "stage" && outcome !== "fastForward"))
        throw Error("Integrating requires a clean parent and a conflict-free review.");
      if (outcome === "fastForward") {
        await git(root, "merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", workerHead);
      } else {
        // Diverged branches: apply only the conflict-free merge result, without
        // starting a merge or creating a commit on behalf of the user.
        const patch = await git(root, "diff", ...diffOptions, "--binary", head, target, "--");
        if (JSON.stringify(await pair()) !== JSON.stringify(info) || await status(root))
          throw Error("The parent checkout changed. Refresh the review.");
        if (patch.includes("\uFFFD")) throw Error("Review non-UTF-8 changes in a Git client.");
        guard();
        await new Promise<void>((resolve, reject) => {
          const proc = execFile("git", ["apply", "--index", "--whitespace=nowarn", "-"],
            {cwd: root, env, windowsHide: true, timeout: 30000}, error => {
              if (error) reject(Error("Git could not safely stage this result. Refresh the review."));
              else resolve();
            });
          proc.stdin?.on("error", reject);
          proc.stdin?.end(patch);
        });
      }
    }
    return review;
  } catch (error: any) {
    if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw Error("This review is too large. Open it in your Git client.");
    throw error;
  } finally {
    for (const key of locks) reviewing.delete(key);
  }
}
