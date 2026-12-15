import { lstat, opendir, realpath } from "node:fs/promises";
import path from "node:path";
import { readEditorFile } from "./editor.ts";

const ignored = new Set(["node_modules", "dist", "build", "target", "vendor", "coverage", "__pycache__"]);

// Scan only on demand. A nested Git marker is useful for navigation, never
// permission to execute commands with the nested repository's configuration.
export async function discoverRepositories(cwd: string, search?: string, contents = false) {
  const root = await realpath(cwd);
  const repositories: string[] = [];
  const matches: { repository: string; path: string; file: string; line?: number; snippet?: string }[] = [];
  const query = typeof search === "string" ? search.trim().toLowerCase().slice(0, 120) : "";
  const queue = [{ directory: root, repository: "", depth: 0 }];
  let budget = 30000;
  let bytes = 48 * 1024 * 1024;
  let truncated = false;
  const deadline = Date.now() + 4000;
  while (queue.length) {
    const { directory, repository, depth } = queue.shift()!;
    if (Date.now() > deadline || budget <= 0 || repositories.length >= 100 || matches.length >= 100) {
      truncated = true;
      break;
    }
    const canonical = await realpath(directory).catch(() => undefined);
    if (!canonical || path.relative(directory, canonical)) continue;
    const marker = await lstat(path.join(directory, ".git")).catch(() => undefined);
    const isRepo = marker?.isFile() || marker?.isDirectory();
    if (isRepo) repositories.push(directory);
    const owner = isRepo ? directory : repository;
    const entries = await opendir(directory).catch(() => undefined);
    if (!entries) continue;
    for await (const entry of entries) {
      if (--budget <= 0 || matches.length >= 100 || Date.now() > deadline) {
        truncated = true;
        break;
      }
      if (entry.isSymbolicLink() || entry.name.startsWith(".") || ignored.has(entry.name)) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (depth < (query ? 9 : 3) && queue.length < 2000) {
          queue.push({ directory: file, repository: owner, depth: depth + 1 });
        } else truncated = true;
      } else if (query && owner && entry.isFile()) {
        const match = { repository: path.relative(root, owner) || ".", path: file, file: path.relative(owner, file) };
        if (!contents) {
          if (entry.name.toLowerCase().includes(query)) matches.push(match);
          continue;
        }
        const stat = await lstat(file).catch(() => undefined);
        if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 2 * 1024 * 1024) continue;
        if (stat.size > bytes) { truncated = true; budget = 0; break; }
        bytes -= stat.size;
        const state = await readEditorFile([owner], file).catch(() => undefined);
        if (!state || path.relative(file, state.path)) continue;
        let line = 0;
        for (const result of state.content.matchAll(/[^\n]*(?:\n|$)/g)) {
          if (Date.now() > deadline) { truncated = true; break; }
          const row = result[0];
          line++;
          const column = row.toLowerCase().indexOf(query);
          if (column < 0) continue;
          const start = Math.max(0, column - 60);
          const snippet = (start ? "…" : "") + row.slice(start, start + 240).trimEnd() +
            (row.length > start + 240 ? "…" : "");
          matches.push({ ...match, line, snippet });
          if (matches.length >= 100) { truncated = true; break; }
        }
      }
    }
  }
  return { directories: repositories.sort().map(directory => ({ directory, label: path.relative(root, directory) || "." })),
    matches, truncated, query };
}
