import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { SettingsManager } from "@earendil-works/pi-coding-agent";

// Only exact inspection commands. Never infer safety from the first word of a shell script.
const inspections = /^(?:pwd|ls(?: -[Aalh1]+)?|git (?:status(?: --short| -s| -sb| --porcelain)?|diff(?: --cached| --staged)?(?: --stat| --name-only| --check)|branch --show-current|rev-parse --show-toplevel))$/;
const sourceFile = /\.(?:txt|md|mdx|rst|css|scss|less|html?|[cm]?[jt]sx?|vue|svelte|py|rb|java|go|rs|c|cc|cpp|h|hpp|cs|kt|swift|dart|php|lua|sql|graphql)$/i;
const protectedName = /^(?:\.|node_modules$|vendor$|secrets?$|credentials?$|(?:agents|claude|gemini|skill)\.md$|(?:setup|conftest|sitecustomize|usercustomize)\.py$|build\.rs$)|(?:^|[._-])(?:config|credentials?|secrets?|tokens?|passwords?|private[-_]?key)(?:[._-]|$)/i;
const maxChange = 64 * 1024;

function isSmallEdit(input: Record<string, unknown>) {
  const edits = input.edits ?? [input];
  if (!Array.isArray(edits) || !edits.length || edits.length > 32) return false;
  let size = 0;
  for (const edit of edits) {
    if (typeof edit?.oldText !== "string" || !edit.oldText.trim() ||
        typeof edit.newText !== "string" || !edit.newText.trim()) return false;
    size += edit.oldText.length + edit.newText.length;
    if (size > maxChange || edit.oldText.length > 1024 && edit.newText.length < edit.oldText.length / 2) return false;
  }
  return true;
}

async function ordinaryFile(cwd: string, requested: string, create: boolean) {
  // Reject aliases Pi would expand, path traversal, hidden directories and device paths.
  if (!requested || /^[@~]|^[/\\]{2}|[\x00-\x1f\u00a0\u2000-\u200a\u202f\u205f\u3000]/.test(requested) ||
      requested.split(/[\\/]/).includes("..")) return false;
  const root = path.resolve(cwd);
  if (root === path.parse(root).root || !path.relative(homedir(), root) || await realpath(root) !== root) return false;
  const relative = path.relative(root, path.resolve(root, requested));
  if (!relative || path.isAbsolute(relative) || !sourceFile.test(relative)) return false;
  const parts = relative.split(path.sep);
  if (parts.some(part => protectedName.test(part) || /[:\\]|[. ]$|^(?:con|nul|prn|aux|com\d|lpt\d)\./i.test(part))) return false;

  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!stat) return create;
    if (stat.isSymbolicLink() || await realpath(current) !== current) return false;
    if (index === parts.length - 1) return !create && stat.isFile() && stat.nlink === 1 && stat.size <= 2 * 1024 * 1024;
    if (!stat.isDirectory()) return false;
  }
  return false;
}

/** A decision to prompt is the fallback for every unrecognized input or filesystem error. */
export async function routineToolCall(
  settings: SettingsManager, cwd: string, name: string, input: Record<string, unknown>,
): Promise<boolean> {
  try {
    if (!settings.isProjectTrusted()) return false;
    if (name === "bash") {
      return !settings.getShellCommandPrefix() && !settings.getShellPath() &&
        typeof input.command === "string" && inspections.test(input.command.trim());
    }
    if (typeof input.path !== "string") return false;
    if (name === "write" && typeof input.content === "string" && input.content.length <= maxChange) {
      return await ordinaryFile(cwd, input.path, true);
    }
    if (name === "edit" && isSmallEdit(input)) return await ordinaryFile(cwd, input.path, false);
    return false;
  } catch {
    return false;
  }
}
