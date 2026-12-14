import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const reviewing = new Set<string>();
const diffOptions = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--full-index"];

export type ReviewScope = "all" | "staged" | "unstaged" | "last";
export type ReviewRequest = {
  action?: "stage" | "unstage" | "commit";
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
  return output.split("\0\0").flatMap(block => {
    const fields = block.split("\0");
    const directory = fields[0]?.slice("worktree ".length);
    if (!directory || fields.includes("bare") || fields.some(field => field.startsWith("prunable"))) return [];
    const branch = fields.find(field => field.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
    return [{ directory, branch, current: !path.relative(root, directory) }];
  });
}

// The route resolves the active trusted project. Only paths and revisions
// returned by Git in this repository can be used as action targets.
export async function reviewWorkspace(cwd: string, request: ReviewRequest) {
  const { action, scope = "all", create = false } = request;
  if (!["all", "staged", "unstaged", "last"].includes(scope)) throw Error("Unknown Git review scope.");
  if (typeof create !== "boolean" || (create && action)) throw Error("Invalid worktree request.");
  if (action !== undefined && !["stage", "unstage", "commit"].includes(action)) throw Error("Unknown Git action.");
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" } as NodeJS.ProcessEnv;
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_PREFIX"]) delete env[key];
  async function git(...args: string[]) {
    const { stdout } = await execute("git", ["--no-pager", "--literal-pathspecs", ...args], {
      cwd, windowsHide: true, timeout: action || create ? 120_000 : 15_000, maxBuffer: 4 * 1024 * 1024,
      encoding: "utf8", env,
    });
    return stdout;
  }

  const root = (await git("rev-parse", "--show-toplevel")).replace(/\r?\n$/, "");
  if (path.relative(root, cwd)) throw Error("Open the Git repository root to review this workspace.");
  if (reviewing.has(root)) throw Error("A Git action is in progress. Refresh when it finishes.");
  if (action || create) reviewing.add(root);
  try {
    const commit = (await git("rev-parse", "--verify", "HEAD")).trim();
    const branch = (await git("branch", "--show-current")).trim();
    const branches = async () => (await git("for-each-ref", "--sort=-committerdate", "--format=%(refname:strip=2)", "refs/heads/"))
      .split("\n").filter(Boolean);
    if (create) {
      let start = commit;
      if (request.base) {
        const name = (await branches()).find(item => item === request.base);
        if (!name) throw Error("The selected branch is no longer available.");
        start = (await git("rev-parse", "--verify", "refs/heads/" + name + "^{commit}")).trim();
      }
      const suffix = randomUUID().slice(0, 10);
      const destination = path.join(path.dirname(root), path.basename(root) + "-chat-" + suffix);
      const newBranch = "chat/" + suffix;
      await git("worktree", "add", "-b", newBranch, destination, start);
      return { destination, branch: newBranch };
    }

    const [status, index] = await Promise.all([
      git("--no-optional-locks", "status", "--porcelain=v1", "--no-renames", "-z", "--untracked-files=all"),
      git("diff", ...diffOptions, "--cached", "--raw", "--no-abbrev", "-z", commit, "--"),
    ]);
    const files = parseStatus(status);
    const file = request.file === undefined ? undefined : files.find(item => item.file === request.file);
    if (request.file !== undefined && !file) throw Error("The file changed. Refresh the review.");
    const comparison = scope === "last"
      ? ["show", "--format=", "--diff-merges=first-parent", ...diffOptions, commit]
      : ["diff", ...diffOptions, ...(scope === "staged" ? ["--cached", commit] : scope === "all" ? [commit] : [])];
    const diff = await git(...comparison, "--");
    // Include the index's object IDs even for binary changes and split edits
    // where the combined HEAD-to-working-tree diff can be empty.
    const snapshot = createHash("sha256").update(JSON.stringify([branch, commit, scope, status, index, diff])).digest("hex");
    if (action) {
      if (scope === "last" || request.snapshot !== snapshot) throw Error("Git changes have moved on. Refresh and review them again.");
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
        if (!file || !(action === "stage" ? file.unstaged : file.staged)) throw Error("Review the current file status before continuing.");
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
        if (action === "stage") await git("add", "--", file.file);
        else await git("restore", "--staged", "--source=" + commit, "--", file.file);
      }
      return { completed: action };
    }
    const [worktrees, names] = await Promise.all([git("worktree", "list", "--porcelain", "-z"), branches()]);
    return { files, diff, commit, branch, scope, snapshot, branches: names, worktrees: parseWorktrees(worktrees, root) };
  } finally {
    if (action || create) reviewing.delete(root);
  }
}

export type WorkspaceReview = Extract<Awaited<ReturnType<typeof reviewWorkspace>>, { snapshot: string }>;
