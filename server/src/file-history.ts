import { promises as fs, realpathSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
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

export class FileHistory {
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
        );`);
      return work(db);
    } finally { db.close(); }
  }

  list() {
    if (!this.persistent) return [];
    return this.use(db => db.prepare(`SELECT id, file, before IS NULL AS added, created FROM history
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
    } catch (error) { this.notice = "File history skipped. " + (error as Error).message; }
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
          db.prepare("INSERT INTO history VALUES(?,?,?,?,?,?,?)")
            .run(randomUUID(), this.session, this.root, relative, saved.before?.content ?? null, after.version, Date.now());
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

  async preview(id: string) {
    const { entry, current } = await this.checkpoint(id);
    return { current: current.content, restored: entry.before };
  }

  async restore(id: string) {
    const { entry, root, current } = await this.checkpoint(id);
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
