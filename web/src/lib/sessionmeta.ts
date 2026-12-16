/**
 * Client-side session metadata (pin, archive, and sidebar project).
 *
 * Pi stores a session's name in the JSONL file (RPC `set_session_name`), but
 * it has no notion of pinning or archiving a thread. Rather than fake a
 * backend, these preferences live in localStorage keyed by session path. They
 * are only used for organization — deleting the session drops them, and they
 * never leave this browser.
 */

import { projectForSession } from "../../../shared/workspace.ts";

export type SessionMeta = { pinned?: boolean; archived?: boolean; restoredAt?: number; autoArchived?: boolean; projectId?: string | null };

const KEY = "ompfe.sessionmeta";

type MetaMap = Record<string, SessionMeta>;
const listeners = new Set<() => void>();

const emptyMap: MetaMap = Object.freeze({});
let cachedRaw: string | null | undefined;
let cached: MetaMap = emptyMap;

function read(): MetaMap {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === cachedRaw) return cached;
    cachedRaw = raw;
    cached = emptyMap;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) cached = parsed as MetaMap;
    }
    return cached;
  } catch {
    return emptyMap;
  }
}

function write(map: MetaMap) {
  try {
    const raw = JSON.stringify(map);
    localStorage.setItem(KEY, raw);
    cachedRaw = raw;
    // Keep the cache in exactly the same shape as persisted JSON (including
    // omission of undefined properties), not as the caller's mutable draft.
    cached = JSON.parse(raw) as MetaMap;
  } catch {}
  listeners.forEach((fn) => fn());
}

export function getSessionMeta(path: string): SessionMeta {
  const snapshot = read();
  return Object.hasOwn(snapshot, path) ? { ...snapshot[path] } : {};
}

export function setSessionMeta(path: string, patch: SessionMeta) {
  const map = { ...read() };
  const next = { ...map[path], ...patch };
  if (patch.archived !== undefined) {
    delete next.autoArchived;
    if (!patch.archived) next.restoredAt = Date.now();
  }
  if (!next.pinned && !next.archived && !next.restoredAt && next.projectId === undefined) delete map[path];
  else map[path] = next;
  write(map);
}

export function clearSessionMeta(path: string) {
  const map = { ...read() };
  if (!Object.hasOwn(map, path)) return;
  delete map[path];
  write(map);
}

export function subscribeSessionMeta(fn: () => void): () => void {
  listeners.add(fn);
  const fromAnotherWindow = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) fn();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", fromAnotherWindow);
  return () => {
    listeners.delete(fn);
    if (typeof window !== "undefined") window.removeEventListener("storage", fromAnotherWindow);
  };
}

export function sidebarProjectForSession<T extends { id: string; path: string }>(
  session: { path: string; cwd?: string },
  projects: T[],
): T | undefined {
  const { projectId } = getSessionMeta(session.path);
  if (projectId === null) return undefined;
  return projects.find(project => project.id === projectId) ?? projectForSession(session, projects);
}

export type Group = { label: string; items: any[] };

const DAY = 86_400_000;

function dayStart(d: Date) {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c.getTime();
}

/** Pinned first, then Today / Yesterday / Previous 7 days / Older. */
export function groupSessions(sessions: any[], includeArchived = false): Group[] {
  const pinned: any[] = [];
  const buckets: Group[] = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "Previous 7 days", items: [] },
    { label: "Older", items: [] },
  ];
  const now = dayStart(new Date());
  const metadata = read();

  const time = (item:any) => Date.parse(item.updatedAt ?? item.timestamp ?? "") || 0;
  for (const s of [...sessions].sort((a,b)=>time(b)-time(a))) {
    const m = metadata[s.path] ?? {};
    if (m.archived && !includeArchived) continue;
    if (m.pinned && !m.archived) {
      pinned.push(s);
      continue;
    }
    const t = Date.parse(s.updatedAt ?? s.timestamp ?? "") || 0;
    const diff = Math.round((now - dayStart(new Date(t))) / DAY);
    if (diff <= 0) buckets[0].items.push(s);
    else if (diff === 1) buckets[1].items.push(s);
    else if (diff < 7) buckets[2].items.push(s);
    else buckets[3].items.push(s);
  }

  const out: Group[] = [];
  if (pinned.length) out.push({ label: "Pinned", items: pinned });
  for (const b of buckets) if (b.items.length) out.push(b);
  return out;
}

export function archivedCount(sessions: any[]): number {
  const metadata = read();
  return sessions.reduce((n, s) => n + (metadata[s.path]?.archived ? 1 : 0), 0);
}

export const archivePolicyKey = "ompfe.archiveDays";
export function archiveDays() {
  let days: number;
  try { days = Number(localStorage.getItem(archivePolicyKey)); } catch { return 0; }
  return [7, 14, 30, 60, 90, 180].includes(days) ? days : 0;
}

type ArchiveRow = { path: string; updatedAt: string; id: string; live?: boolean };
export function archiveInactive(rows: ArchiveRow[], protectedChat: (row: ArchiveRow) => boolean) {
  const days = archiveDays();
  if (!days) return;
  const cutoff = Date.now() - days * 86400000;
  const map = { ...read() };
  let changed = false;
  for (const row of rows) {
    const meta = map[row.path];
    if (!row.id || !row.path || row.live || meta?.pinned || meta?.archived ||
        !(Date.parse(row.updatedAt) < cutoff) || (meta?.restoredAt ?? 0) >= cutoff || protectedChat(row)) continue;
    map[row.path] = { ...meta, archived: true, autoArchived: true };
    changed = true;
  }
  if (changed) write(map);
}

export function automaticArchiveCount() {
  return Object.values(read()).filter(m => m?.autoArchived).length;
}

export function restoreAutomaticArchives() {
  const map = { ...read() };
  for (const [path, meta] of Object.entries(map)) {
    if (!meta?.autoArchived) continue;
    const { autoArchived: _autoArchived, ...saved } = meta;
    map[path] = { ...saved, archived: false, restoredAt: Date.now() };
  }
  write(map);
}
