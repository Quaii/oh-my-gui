import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { AGENT_DIR } from "./sessions.ts";
import type { ActivityLog, Schedule, ActivityEvent } from "../../shared/activity.ts";
import type { SdkBridge } from "./sdk-bridge.ts";

const file = path.join(AGENT_DIR, "gui-activity.sqlite");
function withDb<T>(run: (db: DatabaseSync) => T) {
  mkdirSync(AGENT_DIR, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout=500;
      CREATE TABLE IF NOT EXISTS events(session TEXT,kind TEXT,at INTEGER);`);
    return run(db);
  } finally { db.close(); }
}

export function recordActivity(session: string, kind: ActivityEvent["kind"]) {
  try {
    withDb(db => {
      db.prepare("INSERT INTO events VALUES(?,?,?)").run(session, kind, Date.now());
      db.prepare("DELETE FROM events WHERE at<? OR rowid <= (SELECT rowid FROM events ORDER BY rowid DESC LIMIT 1 OFFSET 250)").run(Date.now() - 30 * 86400000);
    });
  } catch { /* Notification storage must never interrupt a Pi turn. */ }
}

// The retired schedule tables are optional archives. Reading them must not create
// tables, upgrade rows, or reactivate any stored work.
function hasLegacyTable(db: DatabaseSync, name: "schedules" | "schedule_runs" | "notes" | "notebook") {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

export function activityLog(): ActivityLog {
  if (!existsSync(file)) return { events: [], schedules: [] };
  return withDb(db => {
    const events = db.prepare("SELECT * FROM events WHERE at>=? ORDER BY rowid DESC LIMIT 250")
      .all(Date.now() - 30 * 86400000) as unknown as ActivityEvent[];
    const rows = hasLegacyTable(db, "schedules")
      ? db.prepare("SELECT * FROM schedules ORDER BY at DESC LIMIT 50").all() as unknown as Schedule[] : [];
    const schedules = rows.map(({ id, session, prompt, steps, at, child }) => ({ id, session, prompt, steps, at, child }));
    const runs = hasLegacyTable(db, "schedule_runs")
      ? db.prepare("SELECT * FROM schedule_runs ORDER BY rowid DESC LIMIT 250").all() as unknown as ActivityLog["runs"] : [];
    return { events, runs, schedules };
  });
}
export function forgetActivity(session: string) {
  if (!existsSync(file)) return;
  withDb(db => {
    if (hasLegacyTable(db, "notebook")) db.prepare("DELETE FROM notebook WHERE kind='objective' AND scope=?").run(session);
    db.prepare("DELETE FROM events WHERE session=?").run(session);
    const schedules = hasLegacyTable(db, "schedules");
    if (hasLegacyTable(db, "schedule_runs")) {
      if (schedules) db.prepare("DELETE FROM schedule_runs WHERE child=? OR id IN (SELECT id FROM schedules WHERE session=?)").run(session, session);
      else db.prepare("DELETE FROM schedule_runs WHERE child=?").run(session);
    }
    if (schedules) db.prepare("DELETE FROM schedules WHERE session=?").run(session);
  });
}
export function clearActivityHistory() {
  if (existsSync(file)) withDb(db => db.exec("DELETE FROM events"));
  return activityLog();
}

export function projectContext(bridge: SdkBridge, cwd: string) {
  const session = bridge.session;
  if (!session || !cwd) throw Error("Reopen the active conversation.");
  const policy = bridge.toolPolicy?.project;
  const hooks = session.resourceLoader.getExtensions().extensions.flatMap(extension => {
    const events = [...extension.handlers.keys()].sort();
    return events.length ? [{ source: extension.path, events }] : [];
  });
  const notes: { title: string; content: string }[] = [];
  if (policy?.editable && !bridge.workerAccess && session.settingsManager.isProjectTrusted() &&
      path.relative(policy.path, cwd) === "" && existsSync(file)) {
    withDb(db => {
      if (hasLegacyTable(db, "notebook")) {
        for (const row of db.prepare("SELECT title,content FROM notebook WHERE scope=? AND kind='memory' ORDER BY updated DESC").all(policy.path)) {
          if (row.content) notes.push({ title: String(row.title), content: String(row.content) });
        }
      }
      const old = hasLegacyTable(db, "notes") && db.prepare("SELECT content FROM notes WHERE root=?").get(policy.path);
      if (old && old.content) notes.push({ title: "Project notes", content: String(old.content) });
    });
  }
  return { hooks, notes };
}
