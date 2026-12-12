import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

// The caller resolves the active trusted project. No command, revision or
// destination path comes from the browser.
export async function reviewWorkspace(cwd: string, create: boolean) {
  async function git(...args: string[]) {
    const { stdout } = await execute("git", ["--no-pager", ...args], {
      cwd, windowsHide: true, timeout: create ? 120_000 : 15_000, maxBuffer: 4 * 1024 * 1024,
      encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return stdout;
  }
  const root = (await git("rev-parse", "--show-toplevel")).trimEnd();
  if (path.relative(root, cwd)) throw Error("Open the Git repository root to review this workspace.");
  const commit = (await git("rev-parse", "--verify", "HEAD")).trim();
  if (create) {
    const suffix = randomUUID().slice(0, 10);
    const destination = path.join(path.dirname(root), path.basename(root) + "-chat-" + suffix);
    const branch = "chat/" + suffix;
    await git("worktree", "add", "-b", branch, destination, commit);
    return { destination, branch };
  }
  const changes = await git("status", "--short", "--untracked-files=normal");
  const diff = await git("diff", "--no-color", "--no-ext-diff", "--no-textconv", commit, "--");
  return { changes, diff, commit };
}

