import { promises as fs, realpathSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readEditorFile, saveEditorFile } from "./editor.ts";

type FileState = Awaited<ReturnType<typeof readEditorFile>>;
type Capture = { file: string; before: FileState | null };
type Checkpoint = { id: string; file: string; before: string | null; version: string; created: number };
const worker = fileURLToPath(new URL("./diagnose.mjs", import.meta.url));

export function forgetFileHistory(agentDir: string, sessionId: string) {
  const file = path.join(agentDir, "gui-file-history.sqlite");
  if (!existsSync(file)) return;
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON");
    db.prepare("DELETE FROM history WHERE session=?").run(sessionId);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='gui_jobs'").get())
      db.prepare("DELETE FROM gui_jobs WHERE session=?").run(sessionId);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='gui_turns'").get())
      db.prepare("DELETE FROM gui_turns WHERE session=?").run(sessionId);
  } finally { db.close(); }
}

async function inspect(root: string, file: string) {
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith(".." + path.sep) || relative === ".." || path.isAbsolute(relative) ||
      relative.split(path.sep).includes(".git")) throw new Error("Outside the project.");
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || path.relative(file, await fs.realpath(file))) {
    throw new Error("Only regular, unlinked workspace files are eligible.");
  }
  return readEditorFile([root], file);
}

async function diagnose(root: string, state: FileState, signal?: AbortSignal): Promise<string[] | null> {
  if (/\.json$/i.test(state.path)) {
    try { JSON.parse(state.content.replace(/^\uFEFF/, "")); return []; }
    catch (error) { return [(error as Error).message.slice(0, 250)]; }
  }
  if (!/\.[cm]?[jt]sx?$/i.test(state.path)) return null;
  try {
    const { stdout } = await promisify(execFile)(process.execPath,
      ["--max-old-space-size=384", worker, state.path, fileURLToPath(import.meta.resolve("typescript"))], {
        timeout: 15000, windowsHide: true, cwd: root, signal, maxBuffer: 64000,
        env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
      });
    return JSON.parse(stdout);
  } catch { return ["Compiler check could not finish."]; }
}

const activeEdits = new Map<string, FileHistory>();
export class FileHistory {
  private turn = "";
  private recording = false;
  private edited = new Set<string>();
  interrupted?: { started: number; step: string; changes: number };

  interruptedJobs = 0;

  jobsChanged(count: number) {
    try {
      if (count) this.use(db => db.prepare("INSERT OR REPLACE INTO gui_jobs VALUES(?,?,?)").run(this.session, this.root, count));
      else this.use(db => db.prepare("DELETE FROM gui_jobs WHERE session=? AND root=?").run(this.session, this.root));
    } catch { this.notice = "Could not persist background job status."; }
  }

  private editKey(file: string) {
    const absolute = path.resolve(this.root, file.replace(/^@/, ""));
    return process.platform === "win32" ? absolute.toLowerCase() : absolute;
  }

  claim(file: string) {
    const key = this.editKey(file);
    const owner = activeEdits.get(key);
    if (owner && owner !== this) return false;
    activeEdits.set(key, this);
    this.edited.add(key);
    return true;
  }

  release() {
    for (const key of this.edited) activeEdits.delete(key);
    this.edited.clear();
    this.pending.clear();
  }

  // A completion marker survives a server crash without storing prompts or tool arguments.
  recover() {
    if (!existsSync(this.database)) return;
    try {
      this.interruptedJobs = this.use(db => Number(db.prepare("SELECT count FROM gui_jobs WHERE session=? AND root=?").get(this.session, this.root)?.count || 0));
      this.interrupted = this.use(db => db.prepare(
        "SELECT started,step,changes FROM gui_turns WHERE session=? AND root=? AND active=1 ORDER BY started DESC LIMIT 1"
      ).get(this.session, this.root)) as typeof this.interrupted;
    } catch { this.notice = "Could not read the previous turn status."; }
  }

  track(event: any, persistent: boolean) {
    if (event.type === "agent_settled") this.release();
    if (event.type === "agent_start" && this.recording) return;
    if (!persistent) return;
    try {
      if (event.type === "agent_start") {
        this.turn = randomUUID();
        this.interrupted = undefined;
        this.use(db => {
          db.prepare("UPDATE gui_turns SET active=0 WHERE session=? AND root=?").run(this.session, this.root);
          db.prepare("INSERT INTO gui_turns VALUES(?,?,?,?,1,'',0,0)").run(this.turn, this.session, this.root, Date.now());
          db.exec("DELETE FROM gui_turns WHERE active=0 AND id NOT IN (SELECT turn FROM gui_turn_files)");
        });
        this.recording = true;
      } else if (this.recording && event.type === "tool_execution_end") {
        const name = String(event.toolName || "Tool").slice(0, 80);
        const shell = ["bash","powershell","run_terminal_command","background_job"].includes(name);
        this.use(db => db.prepare("UPDATE gui_turns SET step=?,untracked=untracked+? WHERE id=?")
          .run(name + (event.isError ? " (failed)" : ""), Number(shell), this.turn));
      } else if (this.recording && event.type === "agent_settled") {
        this.use(db => db.prepare("UPDATE gui_turns SET active=0 WHERE id=?").run(this.turn));
        this.recording = false;
      }
    } catch { this.notice = "Could not persist turn status."; }
  }

  dismiss() {
    if (this.interruptedJobs) {
      this.jobsChanged(0);
      this.interruptedJobs = 0;
    }
    if (!this.interrupted || this.recording) return;
    this.use(db => db.prepare("UPDATE gui_turns SET active=0 WHERE session=? AND root=?").run(this.session, this.root));
    this.interrupted = undefined;
  }
  private database: string;
  private root: string;
  private session: string;
  private persistent: boolean;
  private pending = new Map<string, Capture>();
  readonly checks = new Map<string, { file: string; messages: string[]; version: string }>();
  notice = "";

  constructor(agentDir: string, cwd: string, sessionId: string, persistent: boolean) {
    this.database = path.join(agentDir, "gui-file-history.sqlite");
    this.root = realpathSync(cwd);
    this.session = sessionId;
    this.persistent = persistent;
  }

  private use<T>(work: (db: DatabaseSync) => T) {
    const db = new DatabaseSync(this.database);
    try {
      db.exec(`PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS history (
          id TEXT PRIMARY KEY, session TEXT, root TEXT, file TEXT, before TEXT, version TEXT, created INTEGER
        );
        CREATE TABLE IF NOT EXISTS gui_jobs (session TEXT, root TEXT, count INTEGER, PRIMARY KEY(session, root));
        CREATE TABLE IF NOT EXISTS gui_turns (
          id TEXT PRIMARY KEY, session TEXT, root TEXT, started INTEGER, active INTEGER, step TEXT, changes INTEGER, untracked INTEGER
        );
        CREATE TABLE IF NOT EXISTS gui_turn_files (checkpoint TEXT PRIMARY KEY, turn TEXT);
        CREATE TRIGGER IF NOT EXISTS gui_forget_file AFTER DELETE ON history BEGIN
          DELETE FROM gui_turn_files WHERE checkpoint=old.id;
        END;`);
      return work(db);
    } finally { db.close(); }
  }

  list() {
    if (!this.persistent) return [];
    return this.use(db => db.prepare(`SELECT id, file, before IS NULL AS added, created, (SELECT turn FROM gui_turn_files WHERE checkpoint=history.id) AS turn FROM history
      WHERE session=? AND root=? ORDER BY rowid DESC`).all(this.session, this.root));
  }

  async capture(id: string, requested: string) {
    try {
      const root = await fs.realpath(this.root);
      if (requested.startsWith("~") || /[\u00a0\u202f]/.test(requested)) throw new Error("Unsupported path alias.");
      const file = path.resolve(root, requested.replace(/^@/, ""));
      const before = await inspect(root, file).catch(error => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      this.pending.set(id, { file, before });
    } catch (error) {
      this.notice = "File history skipped. " + (error as Error).message;
      if (this.persistent && this.turn) this.use(db => db.prepare("UPDATE gui_turns SET untracked=untracked+1 WHERE id=?").run(this.turn));
    }
  }

  discard(id: string) { this.pending.delete(id); }

  async finish(id: string, runChecks: boolean, signal?: AbortSignal) {
    const saved = this.pending.get(id);
    this.pending.delete(id);
    if (!saved) return;
    try {
      const root = await fs.realpath(this.root);
      const after = await inspect(root, saved.file);
      const relative = path.relative(root, after.path);
      if (this.persistent && saved.before?.version !== after.version) {
        this.use(db => {
          db.exec("BEGIN IMMEDIATE");
          const checkpoint = randomUUID();
          if (this.turn && this.recording) {
            db.prepare("INSERT INTO gui_turn_files VALUES(?,?)").run(checkpoint, this.turn);
            db.prepare("UPDATE gui_turns SET changes=changes+1 WHERE id=?").run(this.turn);
          }
          db.prepare("INSERT INTO history VALUES(?,?,?,?,?,?,?)")
            .run(checkpoint, this.session, this.root, relative, saved.before?.content ?? null, after.version, Date.now());
          db.prepare(`DELETE FROM history WHERE rowid IN (SELECT rowid FROM history
            WHERE session=? AND root=? ORDER BY rowid DESC LIMIT -1 OFFSET 20)`).run(this.session, this.root);
          db.exec(`DELETE FROM history WHERE rowid IN (SELECT rowid FROM history ORDER BY rowid DESC LIMIT -1 OFFSET 100);
            COMMIT;`);
        });
      }
      if (!runChecks) return;
      const messages = await diagnose(root, after, signal);
      if (!messages) return;
      if ((await inspect(root, after.path)).version !== after.version) throw new Error("File changed during checks.");
      this.checks.delete(relative);
      this.checks.set(relative, { file: relative, messages, version: after.version });
      if (this.checks.size > 20) this.checks.delete(this.checks.keys().next().value!);
      return messages;
    } catch (error) { this.notice = "File history or check unavailable. " + (error as Error).message; }
  }

  private async checkpoint(id: string) {
    if (!this.persistent) throw new Error("File history is disabled.");
    const entry = this.use(db => db.prepare(`SELECT * FROM history AS h WHERE session=? AND root=? AND id=?
      AND NOT EXISTS (SELECT 1 FROM history newer WHERE newer.session=h.session AND newer.root=h.root
        AND newer.file=h.file AND newer.rowid>h.rowid)`)
      .get(this.session, this.root, id)) as Checkpoint | undefined;
    if (!entry) throw new Error("This checkpoint is no longer available. Restore the newest change to this file first.");
    const root = await fs.realpath(this.root);
    const current = await inspect(root, path.resolve(root, entry.file));
    if (current.version !== entry.version) throw new Error("File changed on disk. Restore the latest change first or review the file manually.");
    return { root, entry, current };
  }

  async reviewTurn(turn: string) {
    if (!this.persistent) throw Error("File history is disabled.");
    const { info, rows } = this.use(db => ({
      info: db.prepare("SELECT changes, untracked, started FROM gui_turns WHERE id=? AND session=? AND root=? AND active=0")
        .get(turn, this.session, this.root),
      rows: db.prepare("SELECT h.* FROM history h JOIN gui_turn_files f ON h.id=f.checkpoint WHERE f.turn=? AND h.session=? AND h.root=? ORDER BY h.rowid DESC")
        .all(turn, this.session, this.root) as Checkpoint[],
    }));
    if (!info || !rows.length) throw Error("No completed checkpoints available for this turn.");
    const incomplete = rows.length !== info.changes;
    const files = [];
    for (const file of new Set(rows.map(row => row.file))) {
      const chain = rows.filter(row => row.file === file);
      const first = chain.at(-1)!;
      let reason = "";
      try {
        if (incomplete) throw Error("Earlier checkpoints expired or were already restored.");
        if (activeEdits.has(this.editKey(file))) throw Error("A chat is editing this file.");
        await this.checkpoint(chain[0].id);
        for (let i=1; i<chain.length; i++) {
          const prior = chain[i-1].before;
          if (prior === null || createHash("sha256").update(prior).digest("hex") !== chain[i].version)
            throw Error("Another edit occurred between checkpoints.");
        }
      } catch (e) { reason = (e as Error).message; }
      files.push({ file, remove: first.before === null, reason, ids: chain.map(row => row.id) });
    }
    return { turn, files, untracked: Number(info.untracked), started: Number(info.started) };
  }

  async undoTurn(turn: string, expected: string[]) {
    const review = await this.reviewTurn(turn);
    const ids = review.files.flatMap(file => file.ids);
    if (review.files.some(file => file.reason) || JSON.stringify(expected) !== JSON.stringify(ids))
      throw Error("The files changed. Review the turn again.");
    let restored = 0;
    try {
      for (const {file} of review.files) if (!this.claim(file)) throw Error("Another chat is editing " + file);
      for (const id of ids) {
        await this.restore(id);
        restored++;
      }
    } catch (error) {
      throw Error("Stopped after " + restored + " of " + ids.length + " changes. " + (error as Error).message);
    } finally { this.release(); }
  }

  async preview(id: string) {
    const { entry, current } = await this.checkpoint(id);
    return { current: current.content, restored: entry.before };
  }

  async restore(id: string) {
    const { entry, root, current } = await this.checkpoint(id);
    const owner = activeEdits.get(this.editKey(entry.file));
    if (owner && owner !== this) throw Error("Another chat is editing this file.");
    if (entry.before === null) {
      // Only remove a file newly created by the original write, with its exact recorded content.
      await fs.unlink(current.path);
    } else {
      await saveEditorFile([root], current.path, entry.before, entry.version);
    }
    this.use(db => db.prepare("DELETE FROM history WHERE id=?").run(id));
    this.checks.delete(entry.file);
  }
}
