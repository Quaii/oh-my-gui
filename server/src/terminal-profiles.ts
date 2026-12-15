import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { TerminalProfile } from "../../shared/terminal.ts";
import { AGENT_DIR } from "./sessions.ts";
import { proof } from "./terminal-wire.ts";

const store = path.join(AGENT_DIR, "gui-terminal-profiles.sqlite");
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const fileId = (s: string) => digest(process.platform === "win32" ? path.resolve(s).toLowerCase() : path.resolve(s));

// The database never supplies a path, executable, arguments, input or output. A
// restored tab goes through the normal permission and shell resolution path.
function usingProfiles<T>(fn: (db: DatabaseSync) => T) {
  mkdirSync(AGENT_DIR, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(store);
  try {
    if (process.platform !== "win32") chmodSync(store, 0o600);
    db.exec(`PRAGMA busy_timeout=350;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY, file TEXT, owner TEXT, shell TEXT,
        cols INTEGER, rows INTEGER, started INTEGER
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS links (
        id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
        token TEXT NOT NULL
      ) WITHOUT ROWID;`);
    return fn(db);
  } finally { db.close(); }
}

export function forgetTerminalProfiles(file: string) {
  if (!existsSync(store)) return;
  try { usingProfiles(db => db.prepare("DELETE FROM profiles WHERE file=?").run(fileId(file))); }
  catch { /* Deleting a conversation must still succeed if its profile store is unavailable. */ }
}

export class TerminalProfiles {
  private file: string;
  private owner: string;
  available = true;
  pending: TerminalProfile[] = [];

  static forChat(session: AgentSession) {
    if (!session.sessionFile || !session.sessionManager.isPersisted()) return;
    return new TerminalProfiles(session.sessionFile, session.sessionId, session.sessionManager.getCwd());
  }

  private constructor(file: string, sessionId: string, cwd: string) {
    this.file = fileId(file);
    this.owner = digest(JSON.stringify([this.file, sessionId, fileId(cwd)]));
    if (!existsSync(store)) return;
    try {
      const saved = usingProfiles(db => db.prepare(
        "SELECT id, shell, cols, rows, started FROM profiles WHERE owner=? ORDER BY started DESC LIMIT 4"
      ).all(this.owner));
      for (const { id, shell, cols, rows, started } of saved.reverse()) {
        if (typeof id !== "string" || (shell !== "bash" && shell !== "powershell") ||
            typeof cols !== "number" || typeof rows !== "number" || typeof started !== "number") continue;
        this.pending.push({ id, shell, cols, rows, started });
      }
    } catch { this.available = false; }
  }

  // Credentials never leave the local host or appear in list/restore responses.
  token(id: string) {
    const row = usingProfiles(db => db.prepare(
      "SELECT token FROM links JOIN profiles USING(id) WHERE owner=? AND id=?"
    ).get(this.owner, id));
    if (typeof row?.token === "string" && /^[a-f0-9]{64}$/.test(row.token)) return row.token;
  }

  // Bind the reconnect capability to the current session, project directory
  // and selected shell. Moving a row into a different chat cannot transfer it.
  endpointKey(token: string, shell: TerminalProfile["shell"]) {
    return proof(token, this.owner + ":" + shell);
  }

  save(tab: TerminalProfile, token: string, replaced?: string) {
    try {
      usingProfiles(db => {
        db.exec("BEGIN IMMEDIATE");
        if (replaced) db.prepare("DELETE FROM profiles WHERE id=? AND owner=?").run(replaced, this.owner);
        db.prepare("INSERT INTO profiles VALUES (?,?,?,?,?,?,?)")
          .run(tab.id, this.file, this.owner, tab.shell, tab.cols, tab.rows, tab.started);
        db.prepare("INSERT INTO links VALUES (?,?)").run(tab.id, token);
        db.exec("DELETE FROM profiles WHERE id IN (SELECT id FROM profiles ORDER BY started DESC LIMIT -1 OFFSET 512)");
        db.exec("COMMIT");
      });
      if (replaced) this.pending = this.pending.filter(profile => profile.id !== replaced);
    } catch { this.available = false; }
  }

  remove(id: string) {
    try {
      usingProfiles(db => db.prepare("DELETE FROM profiles WHERE id=? AND owner=?").run(id, this.owner));
      this.pending = this.pending.filter(profile => profile.id !== id);
    } catch { this.available = false; }
  }
}
