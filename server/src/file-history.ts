import { promises as fs, realpathSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { JobReceipt } from "../../shared/session-tools.ts";
import { withFileMutationQueue, type SessionManager } from "@earendil-works/pi-coding-agent";
import { readEditorFile, saveEditorFile } from "./editor.ts";

type FileState = Awaited<ReturnType<typeof readEditorFile>>;
type Capture = { file: string; before: FileState | null };
type Checkpoint = { id: string; file: string; before: string | null; version: string; created: number };

function undoPreview(current: string, restored: string | null) {
  const after = restored ?? "";
  let first = 0;
  while (first < current.length && current[first] === after[first]) first++;
  const start = Math.max(0, first - 100);
  const excerpt = (text: string) => (start ? "…" : "") + text.slice(start, start + 1400) + (text.length > start + 1400 ? "…" : "");
  return {
    current: excerpt(current), restored: restored === null ? null : excerpt(after),
    beforeSize: Buffer.byteLength(current), afterSize: Buffer.byteLength(after),
  };
}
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
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='gui_job_log'").get())
      db.prepare("DELETE FROM gui_job_log WHERE session=?").run(sessionId);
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
  private startingLeaf?: string | null;
  private navigation?: { turn: string; leaf: string; target: string };
  private recording = false;
  private edited = new Set<string>();
  interrupted?: { started: number; step: string; changes: number };

  interruptedJobs = 0;
  recentJobs: JobReceipt[] = [];

  jobsChanged(count: number, jobs: JobReceipt[] = []) {
    try {
      if (count) this.use(db => db.prepare("INSERT OR REPLACE INTO gui_jobs VALUES(?,?,?)").run(this.session, this.root, count));
      else this.use(db => db.prepare("DELETE FROM gui_jobs WHERE session=? AND root=?").run(this.session, this.root));
      // Command text, model prompts and terminal output stay in the live session.
      const finished = jobs.filter(job => job.ended && !this.recentJobs.some(saved => saved.id === job.id));
      if (finished.length) {
        this.recentJobs = [...finished.map(({ id, kind, status, started, ended, exitCode }) =>
          ({ id, kind, status, started, ended, exitCode })), ...this.recentJobs]
          .sort((a, b) => b.ended! - a.ended!).slice(0, 40);
        this.use(db => db.prepare("INSERT OR REPLACE INTO gui_job_log VALUES(?,?,?)")
          .run(this.session, this.root, JSON.stringify(this.recentJobs)));
      }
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

  editedPaths() {
    return [...this.edited].slice(0, 20).map(file => path.relative(this.root, file))
      .filter(file => !path.isAbsolute(file) && !file.startsWith(".."));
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
      const saved = this.use(db => db.prepare("SELECT entries FROM gui_job_log WHERE session=? AND root=?")
        .get(this.session, this.root)?.entries);
      if (typeof saved === "string") {
        const entries = JSON.parse(saved);
        if (Array.isArray(entries)) this.recentJobs = entries.slice(0, 40);
      }
    } catch { this.notice = "Could not read the previous turn status."; }
  }

  track(event: any, persistent: boolean, manager?: SessionManager) {
    if (event.type === "agent_settled") this.release();
    if (event.type === "agent_start" && this.recording) return;
    if (!persistent) return;
    try {
      if (event.type === "agent_start") {
        this.turn = randomUUID();
        this.navigation = undefined;
        this.startingLeaf = manager?.getLeafId();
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
        if (manager && this.startingLeaf !== undefined) {
          // Walk only this turn. A branch switch, missing entry or additional
          // user input makes a combined filesystem/conversation rewind unsafe.
          const leaf = manager.getLeafId();
          if (!leaf) return;
          const last = manager.getEntry(leaf);
          if (last?.type !== "message" || last.message.role !== "assistant") return;
          let cursor: string | null = last.parentId;
          let target: string | undefined;
          const seen = new Set<string>();
          while (cursor !== this.startingLeaf) {
            if (!cursor || seen.has(cursor)) return;
            seen.add(cursor);
            const entry = manager.getEntry(cursor);
            if (!entry) return;
            if (entry.type === "message" && entry.message.role === "user") {
              if (target) return;
              target = entry.id;
            }
            cursor = entry.parentId;
          }
          if (target) this.navigation = { turn: this.turn, target, leaf };
        }
      }
    } catch { this.notice = "Could not persist turn status."; }
  }

  markInterrupted() {
    if (!this.recording) return;
    this.recording = false;
    this.release();
    // Keep the active marker until the user reviews the interrupted turn.
    // Reading only this turn avoids marking still-running jobs as interrupted.
    try {
      this.interrupted = this.use(db => db.prepare(
        "SELECT started,step,changes FROM gui_turns WHERE id=? AND active=1"
      ).get(this.turn)) as typeof this.interrupted;
    } catch { this.notice = "Could not read the interrupted turn."; }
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
  private restoredPendingCleanup = new Set<string>();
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
        CREATE TABLE IF NOT EXISTS gui_job_log (session TEXT, root TEXT, entries TEXT, PRIMARY KEY(session, root));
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
    return this.use(db => {
      if (this.restoredPendingCleanup.size) {
        const remove = db.prepare("DELETE FROM history WHERE id=? AND session=? AND root=?");
        for (const id of this.restoredPendingCleanup) {
          remove.run(id, this.session, this.root);
          this.restoredPendingCleanup.delete(id);
        }
      }
      return db.prepare(`SELECT id, file, before IS NULL AS added, created, (SELECT turn FROM gui_turn_files WHERE checkpoint=history.id) AS turn FROM history
        WHERE session=? AND root=? ORDER BY rowid DESC`).all(this.session, this.root);
    });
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
    if (this.restoredPendingCleanup.has(id)) throw Error("This checkpoint was already restored. Refresh the list.");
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

  async reviewTurn(turn: string, preview = true) {
    if (!this.persistent) throw Error("File history is disabled.");
    if (this.restoredPendingCleanup.size) throw Error("Refresh the checkpoint list before reviewing an undo.");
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
      let excerpt: ReturnType<typeof undoPreview> | undefined;
      try {
        if (incomplete) throw Error("Earlier checkpoints expired or were already restored.");
        if (activeEdits.has(this.editKey(file))) throw Error("A chat is editing this file.");
        const { current } = await this.checkpoint(chain[0].id);
        for (let i=1; i<chain.length; i++) {
          const prior = chain[i-1].before;
          if (prior === null || createHash("sha256").update(prior).digest("hex") !== chain[i].version)
            throw Error("Another edit occurred between checkpoints.");
        }
        if (preview) excerpt = undoPreview(current.content, first.before);
      } catch (e) { reason = (e as Error).message; }
      files.push({ file, remove: first.before === null, reason, ids: chain.map(row => row.id), excerpt });
    }
    return { turn, files, untracked: Number(info.untracked), started: Number(info.started) };
  }

  rewindTarget(turn: string, leaf: string | null) {
    const nav = this.navigation;
    return nav && nav.turn === turn && nav.leaf === leaf ? nav : undefined;
  }

  async undoTurn(turn: string, expected: string[], rewind?: () => Promise<void>) {
    const review = await this.reviewTurn(turn, false);
    const ids = review.files.flatMap(file => file.ids);
    if (review.files.some(file => file.reason) || JSON.stringify(expected) !== JSON.stringify(ids))
      throw Error("The files changed. Review the turn again.");
    const plan: { current: FileState; backup: string; staged?: string; version?: string;
      moved?: boolean; replaced?: boolean }[] = [];
    try {
      for (const {file} of review.files) if (!this.claim(file)) throw Error("Another chat is editing " + file);
      // Collapse each verified chain to a single replacement. Stage everything
      // before touching originals, including checks for writable directories.
      for (const file of review.files) {
        const { current } = await this.checkpoint(file.ids[0]);
        const first = this.use(db => db.prepare("SELECT before FROM history WHERE id=? AND session=? AND root=?")
          .get(file.ids.at(-1)!, this.session, this.root)) as Pick<Checkpoint, "before"> | undefined;
        if (!first) throw Error("Checkpoint expired. Review the turn again.");
        const backup = path.join(path.dirname(current.path), ".omp-undo-" + randomUUID());
        const step: (typeof plan)[number] = { current, backup };
        plan.push(step);
        const { mode, uid, gid } = await fs.lstat(current.path);
        const staged = backup + ".new";
        const handle = await fs.open(staged, "wx", process.platform === "win32" ? mode & 0o777 : 0o600);
        step.staged = staged;
        try {
          if (first.before !== null) {
            step.version = createHash("sha256").update(first.before).digest("hex");
            await handle.writeFile(first.before, "utf8");
            if (process.platform !== "win32") {
              // Restore ordinary permissions on the original owner/group, not
              // those inherited by the replacement inode or masked by umask.
              const stagedStat = await handle.stat();
              if (stagedStat.uid !== uid || stagedStat.gid !== gid) await handle.chown(uid, gid);
              await handle.chmod(mode & 0o777);
            }
          }
        } finally { await handle.close(); }
        // Verify hard link support before moving any originals. An exclusive
        // link is required for both installation and rollback on this volume.
        try {
          await fs.link(staged, backup);
          await fs.unlink(backup);
        } catch {
          throw Error("Turn undo requires a writable folder with hard link support: " + path.dirname(current.path));
        }
      }
      for (const step of plan) {
        const { current, backup, staged, version } = step;
        if ((await inspect(this.root, current.path)).version !== current.version) throw Error("Changed file: " + current.path);
        await fs.rename(current.path, backup);
        step.moved = true;
        if ((await inspect(this.root, backup)).version !== current.version) throw Error("Changed file: " + current.path);
        if (version) {
          // Use exclusive creation so a concurrent external edit cannot be overwritten.
          await fs.link(staged!, current.path);
          step.replaced = true;
          await fs.unlink(staged!);
          step.staged = undefined;
        }
      }
      if (rewind) await rewind();
      for (const { current, backup, version } of plan) {
        const after = await inspect(this.root, current.path).catch(error => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        });
        if (after?.version !== version || (await inspect(this.root, backup)).version !== current.version)
          throw Error("File changed during undo: " + current.path);
      }
      this.use(db => {
        db.exec("BEGIN IMMEDIATE");
        const remove = db.prepare("DELETE FROM history WHERE id=? AND session=? AND root=?");
        for (const id of ids) {
          if (remove.run(id, this.session, this.root).changes !== 1) throw Error("Checkpoint expired.");
        }
        db.exec("COMMIT");
      });
      for (const file of review.files) this.checks.delete(file.file);
      for (const step of plan) {
        await fs.unlink(step.backup).catch(() => { this.notice = "Original file retained at " + step.backup; });
      }
    } catch (error) {
      const manual: string[] = [];
      for (const step of plan.reverse()) {
        if (!step.moved) continue;
        try {
          if (step.staged && step.replaced) {
            await fs.unlink(step.staged);
            step.staged = undefined;
          }
          if (step.replaced) {
            if ((await inspect(this.root, step.current.path)).version !== step.version) throw Error("Changed during undo.");
            await fs.unlink(step.current.path);
          }
          await fs.link(step.backup, step.current.path);
          await fs.unlink(step.backup);
        } catch { manual.push(step.current.path + " ← " + step.backup); }
      }
      throw Error((error as Error).message + (manual.length
        ? " Review these original files manually: " + manual.join(", ") : " No file changes kept."));
    } finally {
      for (const step of plan) if (step.staged) await fs.unlink(step.staged).catch(() => {
        this.notice = "Temporary file retained at " + step.staged;
      });
      this.release();
    }
  }

  async preview(id: string) {
    const { entry, current } = await this.checkpoint(id);
    return { current: current.content, restored: entry.before };
  }

  async restore(id: string) {
    const { entry, root, current } = await this.checkpoint(id);
    const owner = activeEdits.get(this.editKey(entry.file));
    if (owner && owner !== this) throw Error("Another chat is editing this file.");
    const committed = () => {
      this.checks.delete(entry.file);
      try {
        this.use(db => db.prepare("DELETE FROM history WHERE id=? AND session=? AND root=?").run(id, this.session, this.root));
        return true;
      } catch {
        // The disk operation succeeded. A later list request can retry metadata cleanup only.
        this.restoredPendingCleanup.add(id);
        return false;
      }
    };
    if (entry.before === null) {
      // A GUI save or Pi tool must not overtake validation of the file being removed.
      return withFileMutationQueue(current.path, async () => {
        const latest = await this.checkpoint(id);
        if (latest.current.path !== current.path || latest.entry.before !== null)
          throw Error("The file changed on disk. Review the checkpoint before undoing it.");
        const editing = activeEdits.get(this.editKey(latest.entry.file));
        if (editing && editing !== this) throw Error("Another chat is editing this file.");
        await fs.unlink(latest.current.path);
        return committed();
      });
    }
    await saveEditorFile([root], current.path, entry.before, entry.version);
    return committed();
  }
}
