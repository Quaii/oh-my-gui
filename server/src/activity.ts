import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { AGENT_DIR } from "./sessions.ts";
import { scheduledSteps, objectiveCriteria, changeCriterion, type BoardObjective } from "../../shared/activity.ts";
import type { ActivityLog, Schedule, ActivityEvent, NotebookEntry, NotebookSnapshot } from "../../shared/activity.ts";
import type { SdkBridge } from "./sdk-bridge.ts";

const file = path.join(AGENT_DIR, "gui-activity.sqlite");
function withDb<T>(run: (db: DatabaseSync) => T) {
  mkdirSync(AGENT_DIR, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout=500;
      CREATE TABLE IF NOT EXISTS notes(root TEXT PRIMARY KEY,revision INTEGER,content TEXT);
      CREATE TABLE IF NOT EXISTS notebook(id TEXT PRIMARY KEY,scope TEXT,kind TEXT,title TEXT,
        content TEXT,status TEXT,revision INTEGER,updated INTEGER);
      CREATE INDEX IF NOT EXISTS notebook_scope ON notebook(scope,kind);
      CREATE INDEX IF NOT EXISTS open_objectives ON notebook(updated DESC) WHERE kind='objective' AND status IN ('active','paused');
      CREATE TABLE IF NOT EXISTS events(session TEXT,kind TEXT,at INTEGER);
      CREATE TABLE IF NOT EXISTS schedule_runs(id TEXT, at INTEGER, child TEXT, outcome TEXT);
      CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY,session TEXT,prompt TEXT,at INTEGER,
        every INTEGER,state TEXT,child TEXT,provider TEXT,model TEXT);`);
    const cols = db.prepare("PRAGMA table_info(schedules)").all();
    if (!cols.some(c => c.name === "steps")) db.exec("ALTER TABLE schedules ADD COLUMN steps TEXT");
    if (!cols.some(c => c.name === "step")) db.exec("ALTER TABLE schedules ADD COLUMN step INTEGER DEFAULT 0");
    if (!cols.some(c => c.name === "revision")) db.exec("ALTER TABLE schedules ADD COLUMN revision INTEGER DEFAULT 1");
    if (!cols.some(c => c.name === "requested")) {
      db.exec("ALTER TABLE schedules ADD COLUMN requested INTEGER DEFAULT 0; UPDATE schedules SET requested=1 WHERE every>0");
    }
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

// Automatic runs require explicit consent for this exact task, model and live parent.
// A copied database, restarted runtime or reopened chat cannot re-arm one.
const armed = new Map<string, { bridge: WeakRef<SdkBridge>; signature: string }>();
const signature = (s: Schedule) => JSON.stringify([s.id, s.session, s.prompt, s.provider, s.model, s.at, s.every, s.revision, s.steps ?? null, s.step ?? 0, s.child ?? null]);
function granted(s: Schedule) {
  const grant = armed.get(s.id);
  if (!grant || grant.signature !== signature(s)) return;
  const bridge = grant.bridge.deref();
  const session = bridge?.session;
  if (!session || session.sessionId !== s.session || session.model?.provider !== s.provider ||
      session.model?.id !== s.model || !session.settingsManager.isProjectTrusted() || bridge?.offline) {
    armed.delete(s.id);
    return;
  }
  return bridge;
}
export function activityLog(): ActivityLog {
  if (!existsSync(file)) return { events: [], schedules: [], objectives: [] };
  return withDb(db => {
    const events = db.prepare("SELECT * FROM events WHERE at>=? ORDER BY rowid DESC LIMIT 250").all(Date.now() - 30 * 86400000) as unknown as ActivityEvent[];
    const rows = db.prepare("SELECT * FROM schedules ORDER BY at LIMIT 50").all() as unknown as Schedule[];
    const objectives = db.prepare(`SELECT id,scope AS session,title,status FROM notebook WHERE kind='objective'
      AND status IN ('active','paused') ORDER BY updated DESC LIMIT 50`).all() as unknown as ActivityLog["objectives"];
    const runs = db.prepare("SELECT * FROM schedule_runs ORDER BY rowid DESC LIMIT 250").all() as unknown as ActivityLog["runs"];
    return { events, objectives, runs, schedules: rows.map(s => ({ ...s, automatic: !!granted(s) })) };
  });
}
export function forgetActivity(session: string) {
  if (!existsSync(file)) return;
  withDb(db => {
    db.prepare("DELETE FROM notebook WHERE kind='objective' AND scope=?").run(session);
    db.prepare("DELETE FROM events WHERE session=?").run(session);
    db.prepare("DELETE FROM schedule_runs WHERE child=? OR id IN (SELECT id FROM schedules WHERE session=?)").run(session,session);
    for (const row of db.prepare("DELETE FROM schedules WHERE session=? RETURNING id").all(session)) armed.delete(String(row.id));
  });
}
// The board can update saved goals without opening a Pi runtime. No task or
// permission can be created through this path.
function taskBoard(body: any) {
  return withDb(db => {
    if (body.action === "objective") {
      const row = db.prepare("SELECT content,status FROM notebook WHERE id=? AND scope=? AND revision=? AND kind='objective'")
        .get(body.id,body.session,body.revision);
      if (!row) throw Error("Objective changed. Refresh and try again.");
      let content = String(row.content);
      let status = String(row.status);
      if (body.line !== undefined) {
        if (typeof body.done !== "boolean" || !objectiveCriteria(content).some(item => item.line === body.line))
          throw Error("Choose a valid checklist item.");
        content = changeCriterion(content,body.line,body.done);
        if (!body.done && status === "done") status = "active";
      } else {
        if (!["active","paused","done"].includes(body.status)) throw Error("Choose a valid status.");
        status = body.status;
      }
      if (status === "done" && objectiveCriteria(content).some(item => !item.done))
        throw Error("Finish the checklist first.");
      if (!db.prepare("UPDATE notebook SET content=?,status=?,updated=?,revision=revision+1 WHERE id=? AND scope=? AND revision=? AND kind='objective'")
        .run(content,status,Date.now(),body.id,body.session,body.revision).changes)
        throw Error("Objective changed. Refresh and try again.");
    }
    const items: BoardObjective[] = [];
    for (const row of db.prepare("SELECT id,scope AS session,title,status,revision,content FROM notebook WHERE kind='objective' ORDER BY updated DESC").iterate()) {
      const { content, ...summary } = row;
      items.push({ ...summary, criteria: objectiveCriteria(String(content)) } as unknown as BoardObjective);
    }
    return { items };
  });
}
export function editActivity(body: any, bridge?: SdkBridge) {
  if (body.action === "board" || body.action === "objective") return taskBoard(body);
  withDb(db => {
    if (body.action === "clear") { db.exec("DELETE FROM events"); return; }
    if (body.action === "add" || body.action === "edit") {
      const session = bridge?.session;
      const model = session?.model;
      if (!session || !model || session.sessionId !== body.session || !session.sessionFile || !existsSync(session.sessionFile) ||
          !session.sessionManager.isPersisted() || !session.settingsManager.isProjectTrusted() || bridge?.workerAccess)
        throw Error("Choose a saved, trusted parent chat with a model.");
      if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.trim().startsWith("/") ||
          body.prompt.length > 8000 || ![0,1,7].includes(body.every) || !Number.isSafeInteger(body.at) ||
          body.at <= Date.now() || body.at > Date.now() + 366 * 86400000) throw Error("Choose a future time within a year and enter a plain text task.");
      if (body.automatic === true && (bridge?.offline || body.provider !== model.provider || body.model !== model.id))
        throw Error("The current model changed. Review it before authorizing a run.");
      const steps: unknown = body.steps ?? [];
      if (!Array.isArray(steps) || steps.length > 5 || steps.some(v => typeof v !== "string" ||
          !v.trim() || v.trim().startsWith("/")) || body.prompt.length + steps.join("").length > 8000)
        throw Error("Use up to six plain text steps totaling at most 8,000 characters.");
      const editing = body.action === "edit";
      if (editing && (!Number.isSafeInteger(body.revision) || typeof body.id !== "string")) throw Error("Reload this task.");
      const row: Schedule = { id: editing ? body.id : randomUUID(), session: session.sessionId, provider: model.provider, model: model.id,
        steps: steps.length ? JSON.stringify(steps.map(v => v.trim())) : null, step: 0,
        requested: body.automatic === true ? 1 : 0, revision: editing ? body.revision + 1 : 1,
        prompt: body.prompt.trim(), every: body.automatic === true ? body.every : 0, at: body.at, state: "scheduled", automatic: body.automatic === true };
      if (editing) {
        const updated = db.prepare(`UPDATE schedules SET prompt=?,steps=?,step=0,child=NULL,at=?,every=?,state='scheduled',provider=?,model=?,requested=?,revision=revision+1
          WHERE id=? AND session=? AND revision=? AND state!='starting'`)
          .run(row.prompt,row.steps ?? null,row.at,row.every,row.provider,row.model,row.requested,row.id,row.session,body.revision);
        if (!updated.changes) throw Error("Task changed or is starting. Reload before editing.");
        armed.delete(row.id);
      } else {
        const added = db.prepare(`INSERT INTO schedules(id,session,prompt,steps,at,every,state,provider,model,requested)
          SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM schedules)<50`)
          .run(row.id,row.session,row.prompt,row.steps ?? null,row.at,row.every,row.state,row.provider,row.model,row.requested);
        if (!added.changes) throw Error("Remove an old task to schedule another.");
      }
      if (row.automatic && bridge) armed.set(row.id, { bridge: new WeakRef(bridge), signature: signature(row) });
      return;
    }
    const row = db.prepare("SELECT * FROM schedules WHERE id=?").get(body.id) as unknown as Schedule;
    if (!row) throw Error("Task no longer exists.");
    const result = body.action === "remove"
      ? db.prepare("DELETE FROM schedules WHERE id=? AND revision=?").run(row.id,body.revision)
      : body.action === "pause"
        ? db.prepare("UPDATE schedules SET state='paused',revision=revision+1 WHERE id=? AND revision=? AND state IN ('scheduled','starting')").run(row.id,body.revision)
        : body.action === "resume"
          ? db.prepare("UPDATE schedules SET state=?,every=0,requested=0,revision=revision+1 WHERE id=? AND revision=? AND state='paused'")
            .run(row.at > Date.now() ? "scheduled" : "review", row.id,body.revision)
          : undefined;
    if (!result?.changes) throw Error("Task changed. Refresh and try again.");
    if (body.action === "remove") db.prepare("DELETE FROM schedule_runs WHERE id=?").run(row.id);
    armed.delete(row.id);
  });
  return activityLog();
}
function recordRun(id: string, outcome: string, child?: string) {
  try {
    withDb(db => {
      db.prepare("INSERT INTO schedule_runs SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM schedules WHERE id=?)")
        .run(id, Date.now(), child ?? null, outcome, id);
      db.exec("DELETE FROM schedule_runs WHERE rowid <= (SELECT rowid FROM schedule_runs ORDER BY rowid DESC LIMIT 1 OFFSET 250)");
    });
  } catch { /* History cannot change the run's submission state. */ }
}
// Check the claimed revision immediately before admitting a child. A user can
// stop the sequence while the worker is opening its SDK session.
export function currentClaim(task: Schedule) {
  return withDb(db => !!db.prepare("SELECT 1 FROM schedules WHERE id=? AND revision=? AND state='starting'")
    .get(task.id, task.revision));
}

let running = false;
export async function dueTasks(start: (owner: SdkBridge, task: Schedule) => Promise<string | undefined>,
  progress: (owner: SdkBridge, task: Schedule) => "waiting" | "done" | "review") {
  if (running || !existsSync(file)) return;
  running = true;
  try {
    const now = Date.now();
    const rows = withDb(db => db.prepare("SELECT * FROM schedules WHERE (state='scheduled' AND at<=?) OR (state='starting' AND steps IS NOT NULL) ORDER BY at")
      .all(now) as unknown as Schedule[]);
    for (const task of rows) {
      const owned = armed.has(task.id);
      const bridge = granted(task);
      const continuing = task.state === "starting";
      // Another process may own this run. Never resume from persisted state alone.
      if (continuing && !owned) continue;
      const status = continuing && bridge ? progress(bridge, task) : "review";
      if (status === "waiting") continue;
      const automatic = bridge && (continuing ? status === "done" : now - task.at < 90000);
      const claimed = withDb(db => db.prepare("UPDATE schedules SET state=?,revision=revision+1 WHERE id=? AND state=? AND at=? AND revision=?")
        .run(automatic ? "starting" : "review", task.id, task.state, task.at, task.revision));
      if (!claimed.changes) continue;
      armed.delete(task.id);
      if (!automatic || !bridge) {
        recordRun(task.id,task.requested ? "review" : "reminder");
        continue;
      }
      const steps = scheduledSteps(task);
      const index = continuing ? (task.step ?? 0) + 1 : 0;
      const complete = index > steps.length;
      const child = complete ? task.child : await start(bridge, {
        ...task, revision: task.revision + 1, prompt: index ? steps[index - 1] : task.prompt
      }).catch(() => undefined);
      if (child && steps.length && !complete) {
        task.revision += 2;
        task.step = index;
        task.child = child;
        const saved = withDb(db => db.prepare("UPDATE schedules SET child=?,step=?,revision=revision+1 WHERE id=? AND state='starting' AND revision=?")
          .run(child,index,task.id,task.revision-1));
        if (saved.changes) {
          recordRun(task.id, "submitted", child);
          armed.set(task.id, { bridge: new WeakRef(bridge), signature: signature(task) });
        }
        continue;
      }
      const next = new Date(task.at);
      if (task.every) next.setDate(next.getDate() + task.every);
      const state = !child ? "review" : task.every ? "scheduled" : "sent";
      if (child) { task.at = next.getTime(); task.child = child; }
      task.revision += 2;
      const saved = withDb(db => db.prepare("UPDATE schedules SET state=?,child=COALESCE(?,child),at=?,revision=revision+1 WHERE id=? AND state='starting' AND revision=?")
        .run(state, child ?? null, task.at, task.id, task.revision - 1));
      if (saved.changes) recordRun(task.id, child ? complete ? "completed" : "submitted" : "review", child);
      if (saved.changes && state === "scheduled") armed.set(task.id, { bridge: new WeakRef(bridge), signature: signature(task) });
    }
  } finally { running = false; }
}

export function projectNotebook(bridge: SdkBridge, body: any): NotebookSnapshot {
  const session = bridge.session;
  if (!session || session.sessionId !== body.sessionId) throw Error("Reopen the active conversation.");
  const policy = bridge.toolPolicy?.project;
  const hooks = session.resourceLoader.getExtensions().extensions.flatMap(extension => {
    const events = [...extension.handlers.keys()].sort();
    return events.length ? [{ source: extension.path, events }] : [];
  });
  const project = policy && session.settingsManager.isProjectTrusted()
    ? { id: policy.id, name: policy.name, editable: policy.editable && !bridge.workerAccess } : undefined;
  const objectivesEnabled = !!session.sessionFile && session.sessionManager.isPersisted() && !bridge.workerAccess;
  const root = project && policy ? policy.path : null;
  if (!root && !objectivesEnabled && body.action === "read") return { hooks, objectivesEnabled, entries: [] };
  return withDb(db => {
    db.exec("BEGIN IMMEDIATE");
    try {
      // Preserve the original single note as an editable memory on first open.
      if (root) {
        const old = db.prepare("DELETE FROM notes WHERE root=? RETURNING content").get(root);
        if (old?.content) db.prepare("INSERT INTO notebook VALUES(?,?,'memory','Project notes',?,'saved',1,?)")
          .run(randomUUID(),root,old.content,Date.now());
      }
      if (body.action !== "read") {
        const { kind, id, revision, title, content, status } = body;
        const objective = kind === "objective";
        const scope = objective ? session.sessionId : root;
        if (!scope || (objective ? !objectivesEnabled : kind !== "memory" || !project?.editable || project.id !== body.projectId))
          throw Error("Reopen the saved chat or trusted project first.");
        const existing = typeof id === "string" && Number.isSafeInteger(revision);
        const changed = Error("This entry changed in another window. Refresh and try again.");
        if (body.action === "delete") {
          if (!existing || !db.prepare("DELETE FROM notebook WHERE scope=? AND kind=? AND id=? AND revision=?")
            .run(scope,kind,id,revision).changes) throw changed;
        } else if (body.action === "save") {
          if (typeof title !== "string" || !title.trim() || title.length > 120 || typeof content !== "string" ||
              content.length > 16000 || (!objective && !content.trim()) ||
              !(objective ? ["active","paused","done"] : ["saved","pinned"]).includes(status))
            throw Error("Check the entry title, status and text.");
          if (objective && status === "done" && objectiveCriteria(content).some(item => !item.done))
            throw Error("Finish the checklist first.");
          if (!id && revision === 0) {
            const added = db.prepare(`INSERT INTO notebook SELECT ?,?,?,?,?,?,1,?
              WHERE (SELECT COUNT(*) FROM notebook WHERE scope=? AND kind=?)<100`)
              .run(randomUUID(),scope,kind,title.trim(),content,status,Date.now(),scope,kind);
            if (!added.changes) throw Error("Remove an old entry first. Each list holds up to 100 entries.");
          } else if (!existing || !db.prepare(`UPDATE notebook SET title=?,content=?,status=?,updated=?,revision=revision+1
              WHERE scope=? AND kind=? AND id=? AND revision=?`)
            .run(title.trim(),content,status,Date.now(),scope,kind,id,revision).changes) throw changed;
        } else throw Error("Unknown notebook action.");
      }
      const entries = db.prepare(`SELECT id,kind,title,content,status,revision,updated FROM notebook
        WHERE (scope=? AND kind='memory') OR (scope=? AND kind='objective')
        ORDER BY status IN ('pinned','active') DESC, status='done', updated DESC`)
        .all(root,objectivesEnabled ? session.sessionId : null) as unknown as NotebookEntry[];
      db.exec("COMMIT");
      return { hooks, project, objectivesEnabled, entries };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}
