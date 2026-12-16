import { DatabaseSync } from "node:sqlite";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import type { SessionSummary } from "./sessions.ts";

function openIndex(dir: string) {
  const db = new DatabaseSync(path.join(dir, "gui-search.sqlite"));
  db.exec("PRAGMA busy_timeout=1000; PRAGMA secure_delete=ON");
  db.exec("CREATE TABLE IF NOT EXISTS indexed(path TEXT PRIMARY KEY, version TEXT)");
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS bodies USING fts5(path UNINDEXED, stamp UNINDEXED, body, tokenize='trigram')");
  return db;
}

function remove(db: DatabaseSync, file: string) {
  db.prepare("DELETE FROM bodies WHERE path=?").run(file);
  db.prepare("DELETE FROM indexed WHERE path=?").run(file);
}

export function forgetSearch(dir: string, file: string) {
  if (!existsSync(path.join(dir, "gui-search.sqlite"))) return;
  const db = openIndex(dir);
  try { remove(db, file); } finally { db.close(); }
}

// Index text on the last persisted Pi branch. Tool payloads, reasoning and non-text blocks stay out.
async function update(db: DatabaseSync, file: string, cancelled: () => boolean) {
  const stat = await fs.lstat(file);
  if (!stat.isFile()) return;
  const version = [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join("/");
  if (db.prepare("SELECT version FROM indexed WHERE path=?").get(file)?.version === version) return;
  const branch = await readBranch(file, cancelled);
  if (!branch) return;
  let { entries, leaf } = branch;
  if (cancelled()) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    remove(db, file);
    const insert = db.prepare("INSERT INTO bodies VALUES(?,?,?)");
    while (leaf && entries.has(leaf)) {
      const row = entries.get(leaf)!;
      entries.delete(leaf);
      if (row.text) insert.run(file, Number(row.stamp) || 0, row.text);
      leaf = row.parent;
    }
    db.prepare("INSERT INTO indexed VALUES(?,?)").run(file, version);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

export async function searchChats(dir: string, sessions: SessionSummary[], query: string, cancelled: () => boolean) {
  if (Array.from(query).length < 3 || query.length > 120 || !sessions.length) return [];
  const db = openIndex(dir);
  try {
    const current = new Set(sessions.map(session => session.path));
    for (const row of db.prepare("SELECT path FROM indexed").all()) {
      if (!current.has(String(row.path))) remove(db, String(row.path));
    }
    for (const session of sessions) {
      if (cancelled()) return [];
      try { await update(db, session.path, cancelled); }
      catch (error: any) {
        if (!["ENOENT","EACCES","EPERM"].includes(error.code)) throw error;
        remove(db, session.path);
      }
    }
    const phrase = '"' + query.replaceAll('"', '""') + '"';
    const hits = db.prepare("SELECT path,stamp,snippet(bodies,2,'','','…',48) AS snippet FROM bodies WHERE bodies MATCH ? ORDER BY stamp DESC LIMIT 20");
    return hits.all(phrase);
  } finally { db.close(); }
}

async function readBranch(file: string, cancelled: () => boolean) {
  const handle = await fs.open(file, "r");
  const entries = new Map<string, {parent?: string; text?: string; stamp?: number; role?: string}>();
  let leaf: string | undefined;
  try {
    for await (const line of handle.readLines()) {
      if (cancelled()) return;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry?.id || entry.type === "session") continue;
      const message = entry.type === "message" && entry.message;
      let text: string | undefined;
      if (message && !message.synthetic && ["user","assistant"].includes(message.role)) {
        const content = message.content;
        text = typeof content === "string" ? content : Array.isArray(content)
          ? content.filter(block => block?.type === "text").map(block => block.text).join("") : "";
      }
      entries.set(entry.id, { parent: entry.parentId, text, stamp: message?.timestamp, role: message?.role });
      leaf = entry.id;
    }
  } finally { await handle.close(); }
  return { entries, leaf };
}

export function chatExcerptsFromBranch(branch: readonly { type: string; message?: any }[]) {
  const messages = [];
  let budget = 180000;
  for (let i = branch.length - 1; i >= 0 && messages.length < 60 && budget > 0; i--) {
    const row = branch[i];
    const message = row.type === "message" && row.message;
    if (!message || message.synthetic || !["user", "assistant"].includes(message.role)) continue;
    const content = typeof message.content === "string" ? message.content : Array.isArray(message.content) ?
      message.content.filter((block: any) => block?.type === "text" && typeof block.text === "string")
        .map((block: any) => block.text).join("") : "";
    if (!content.trim()) continue;
    const text = content.slice(0, Math.min(32000, budget));
    budget -= text.length;
    messages.push({ role: message.role, text, truncated: content.length > text.length });
  }
  return messages;
}

// Read the selected chat on demand. Never add tool output or hidden reasoning.
export async function chatExcerpts(file: string, cancelled: () => boolean) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error("Open this conversation and select an excerpt directly.");
  const branch = await readBranch(file, cancelled);
  if (!branch) return [];
  let { entries, leaf } = branch;
  const messages = [];
  let budget = 180000;
  while (leaf && entries.has(leaf) && messages.length < 60 && budget > 0) {
    const row = entries.get(leaf)!;
    entries.delete(leaf);
    if (row.text?.trim()) {
      const text = row.text.slice(0, Math.min(32000, budget));
      messages.push({ role: row.role, text, truncated: row.text.length > text.length });
      budget -= text.length;
    }
    leaf = row.parent;
  }
  return messages;
}
