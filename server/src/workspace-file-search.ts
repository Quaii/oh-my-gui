import { promises as fs } from "node:fs";
import path from "node:path";

const ignoredDirectories = new Set([".git", ".hg", ".svn", ".cache", ".next", ".ssh", ".venv", "__pycache__", "node_modules"]);
const ignoredMetadata = new Set([".git", ".hg", ".svn"]);
const maxEntries = 12_000;
const maxDirectories = 750;
const maxResults = 18;

// Retain names only, scoped to the verified folder identity. Revalidate each
// result on disk, even while the index is warm. Never cache cancelled scans.
type NameIndex = { entries: WorkspaceFileSearch["files"]; limited: boolean; prefix: string; expires: number };
const indexes = new Map<string, NameIndex>();

export function workspaceFileQuery(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 160 || /[\x00-\x1f]/.test(value)) return null;
  const query = value.trim();
  return query.length >= 2 ? query : null;
}

type Candidate = { name: string; path: string; rank: number };
export type WorkspaceFileSearch = { files: Array<{ name: string; path: string }>; limited: boolean };

export type WorkspaceSearchRoot = { canonical: string; device: bigint; inode: bigint };

export async function captureWorkspaceSearchRoot(root: string): Promise<WorkspaceSearchRoot | undefined> {
  const canonical = await fs.realpath(root);
  const info = await fs.stat(canonical, { bigint: true });
  if (!info.isDirectory() || info.ino === 0n || path.relative(canonical, await fs.realpath(root))) return undefined;
  return { canonical, device: info.dev, inode: info.ino };
}

export async function matchesWorkspaceSearchRoot(root: string, initial: WorkspaceSearchRoot) {
  const current = await captureWorkspaceSearchRoot(root).catch(() => undefined);
  return !!current && !path.relative(initial.canonical, current.canonical) &&
    initial.device === current.device && initial.inode === current.inode;
}

function contains(root: string, file: string) {
  const relative = path.relative(root, file);
  return !!relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

const display = (relative: string) => path.sep === "\\" ? relative.replaceAll("\\", "/") : relative;

/** Search names only. The caller authorizes this exact workspace; query text never becomes a filesystem path. */
export async function searchWorkspaceFiles(root: string, query: string, signal?: AbortSignal,
  expectedRoot?: WorkspaceSearchRoot): Promise<WorkspaceFileSearch> {
  const input = workspaceFileQuery(query);
  if (!input) return { files: [], limited: false };
  signal?.throwIfAborted();
  const term = display(input).replace(/^\.\//, "").toLowerCase();
  if (!term) return { files: [], limited: false };
  const words = term.split(/\s+/);
  const preferred = term.split("/").filter(Boolean).slice(0, -1);
  // The actual opened root must still be the directory authorized at attach.
  if (expectedRoot && !await matchesWorkspaceSearchRoot(root, expectedRoot))
    throw Error("The project folder changed. Reopen the chat.");
  const canonical = expectedRoot?.canonical ?? await fs.realpath(root);
  signal?.throwIfAborted();
  const key = expectedRoot && JSON.stringify([canonical,String(expectedRoot.device),String(expectedRoot.inode)]);
  const prefix = preferred.join("/");
  const now = performance.now();
  for (const [id,index] of indexes) if (index.expires <= now) indexes.delete(id);
  const cached = key ? indexes.get(key) : undefined;
  const reuse = cached && (!cached.limited || cached.prefix === prefix);
  const entries: WorkspaceFileSearch["files"] = reuse ? cached.entries : [];
  const regular: string[] = [""], priority: string[] = [];
  let regularIndex = 0, priorityIndex = 0, visited = 0, directories = 0, limited = false, missed = false;
  const candidates: Candidate[] = [];
  const compare = (a: Candidate, b: Candidate) => a.rank - b.rank ||
    a.path.length - b.path.length || a.path.localeCompare(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const deadline = performance.now() + 850;
  const timedOut = () => performance.now() >= deadline;
  const seen = new Set<string>();

  while (!reuse && (priorityIndex < priority.length || regularIndex < regular.length)) {
    signal?.throwIfAborted();
    if (visited >= maxEntries || directories >= maxDirectories || timedOut()) { limited = true; break; }
    const relative = priorityIndex < priority.length ? priority[priorityIndex++] : regular[regularIndex++];
    const absolute = path.join(canonical, relative);
    directories++;
    try {
      if (relative) {
        const [real, info] = await Promise.all([fs.realpath(absolute), fs.lstat(absolute)]);
        if (!info.isDirectory() || info.isSymbolicLink() || !contains(canonical, real) || path.relative(absolute, real)) continue;
      }
      signal?.throwIfAborted();
      for await (const entry of await fs.opendir(absolute)) {
        signal?.throwIfAborted();
        if (visited >= maxEntries || timedOut()) { limited = true; break; }
        visited++;
        const file = path.join(relative, entry.name);
        const shown = display(file);
        if (shown.length > 2048 || /[\x00-\x1f]/.test(shown)) continue;
        const folded = shown.toLowerCase(), leaf = entry.name.toLowerCase();
        if (ignoredMetadata.has(leaf)) continue;
        if (entry.isDirectory()) {
          if (ignoredDirectories.has(leaf)) continue;
          const parts = folded.split("/");
          if (parts.length <= preferred.length && parts.every((part, i) => part === preferred[i])) priority.push(file);
          else if (regular.length - regularIndex < maxDirectories) regular.push(file);
          else limited = true;
        } else if (entry.isFile() && !seen.has(shown)) {
          seen.add(shown);
          entries.push({name:entry.name, path:shown});
        }
      }
    } catch (error) {
      signal?.throwIfAborted();
      if (!relative) throw error;
      limited = true; // An unreadable child must not abort the rest of the project.
    }
  }

  signal?.throwIfAborted();
  if (reuse) limited = cached.limited;
  for (const {name, path:shown} of entries) {
    const folded = shown.toLowerCase(), leaf = name.toLowerCase();
    const rank = folded === term || leaf === term ? 0 :
      folded.endsWith("/" + term) ? 1 : leaf.startsWith(term) ? 2 :
      leaf.includes(term) ? 3 : folded.includes(term) ? 4 :
      words.length > 1 && words.every(word => folded.includes(word)) ? 5 : -1;
    if (rank < 0) continue;
    const hit = { name, path: shown, rank };
    if (candidates.length === maxResults * 3 && compare(hit, candidates.at(-1)!) >= 0) { missed = true; continue; }
    candidates.push(hit);
    candidates.sort(compare);
    if (candidates.length > maxResults * 3) { candidates.pop(); missed = true; }
  }
  const files: WorkspaceFileSearch["files"] = [];
  for (const candidate of candidates) {
    if (files.length >= maxResults) { missed = true; break; }
    signal?.throwIfAborted();
    const absolute = path.join(canonical, candidate.path);
    try {
      const [real, info] = await Promise.all([fs.realpath(absolute), fs.lstat(absolute)]);
      if (info.isFile() && !info.isSymbolicLink() && contains(canonical, real) && !path.relative(absolute, real))
        files.push({ name: candidate.name, path: candidate.path });
    } catch { /* The file may have moved while its name was being indexed. */ }
  }
  signal?.throwIfAborted();
  if (expectedRoot && !await matchesWorkspaceSearchRoot(root, expectedRoot))
    throw Error("The project folder changed. Reopen the chat.");
  signal?.throwIfAborted();
  if (key && !reuse) {
    indexes.set(key, {entries,limited,prefix,expires:performance.now()+5000});
    if (indexes.size > 4) indexes.delete(indexes.keys().next().value!);
  }
  return { files, limited: limited || missed };
}
