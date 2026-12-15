import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Project } from "../../shared/control.ts";
import type { ProjectPolicy, AccessLimit } from "../../shared/permissions.ts";
import { workspacePath } from "../../shared/workspace.ts";
import { AGENT_DIR } from "./sessions.ts";

// Keep policy outside the repository. Workspace files cannot opt themselves into more access.
const file = path.join(AGENT_DIR, "gui-project-policies.sqlite");

function database<T>(work: (db: DatabaseSync) => T): T {
  mkdirSync(AGENT_DIR, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout=1000;
      CREATE TABLE IF NOT EXISTS policies (
        root TEXT PRIMARY KEY, revision INTEGER NOT NULL, maximum TEXT, budget REAL
      ) WITHOUT ROWID;`);
    if (!db.prepare("PRAGMA table_info(policies)").all().some(column => column.name === "blocked")) {
      db.exec("ALTER TABLE policies ADD COLUMN blocked TEXT NOT NULL DEFAULT '[]'");
    }
    if (!db.prepare("PRAGMA table_info(policies)").all().some(column => column.name === "requireWorktree")) {
      db.exec("ALTER TABLE policies ADD COLUMN requireWorktree INTEGER NOT NULL DEFAULT 0");
    }
    if (!db.prepare("PRAGMA table_info(policies)").all().some(column => column.name === "sandboxShell")) {
      db.exec("ALTER TABLE policies ADD COLUMN sandboxShell INTEGER NOT NULL DEFAULT 0");
    }
    if (!db.prepare("PRAGMA table_info(policies)").all().some(column => column.name === "dailyBudget")) {
      db.exec("ALTER TABLE policies ADD COLUMN dailyBudget REAL");
    }
    db.exec("CREATE TABLE IF NOT EXISTS project_spend (root TEXT PRIMARY KEY, day TEXT, amount REAL, unknown INTEGER) WITHOUT ROWID");
    return work(db);
  } finally { db.close(); }
}

function maximum(value: unknown): AccessLimit | null {
  if (value === "ask" || value === "request" || value === "readOnly" || value === null) return value;
  throw Error("Choose a valid project permission limit.");
}

function budget(value: unknown) {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0.01 || value > 1000000)
    throw Error("Enter a budget between $0.01 and $1,000,000 or leave it empty.");
  return Math.round(value * 100) / 100;
}

function blockedNames(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 128 ||
      input.some(name => typeof name !== "string" || !name || name.length > 256 || /[\s,\0]/u.test(name))) {
    throw Error("Enter up to 128 tool names separated by commas.");
  }
  return [...new Set<string>(input)].sort();
}

export function projectPolicy(project: Pick<Project, "name" | "id" | "path">, editable: boolean): ProjectPolicy {
  const row = existsSync(file) ? database(db => db.prepare(
    "SELECT revision,maximum,budget,dailyBudget,blocked,requireWorktree,sandboxShell FROM policies WHERE root=?"
  ).get(workspacePath(project.path))) : undefined;
  return { id: project.id, name: project.name, path: project.path, editable, revision: Number(row?.revision ?? 0),
    requireWorktree: !!row?.requireWorktree, sandboxShell: !!row?.sandboxShell,
    blockedTools: blockedNames(JSON.parse(String(row?.blocked ?? "[]"))),
    limit: maximum(row?.maximum ?? null), chatBudget: budget(row?.budget ?? null), dailyBudget: budget(row?.dailyBudget ?? null) };
}

export function saveProjectPolicy(current: ProjectPolicy, body: Record<string, unknown>): ProjectPolicy {
  if (!current.editable || body.projectId !== current.id || body.revision !== current.revision)
    throw Error("Project settings changed. Reopen permissions.");
  const root = workspacePath(current.path);
  const limit = maximum(body.limit);
  const chatBudget = budget(body.chatBudget);
  const dailyBudget = budget(body.dailyBudget === undefined ? current.dailyBudget ?? null : body.dailyBudget);
  const blockedTools = blockedNames(body.blockedTools ?? current.blockedTools);
  const blocked = JSON.stringify(blockedTools);
  const requireWorktree = body.requireWorktree ?? current.requireWorktree ?? false;
  if (typeof requireWorktree !== "boolean") throw Error("Invalid subagent worktree policy.");
  const sandboxShell = body.sandboxShell ?? current.sandboxShell ?? false;
  if (typeof sandboxShell !== "boolean") throw Error("Invalid shell sandbox policy.");
  const revision = current.revision + 1;
  const changed = database(db => current.revision === 0
    ? db.prepare("INSERT OR IGNORE INTO policies(root,revision,maximum,budget,dailyBudget,blocked,requireWorktree,sandboxShell) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(root, revision, limit, chatBudget, dailyBudget, blocked, Number(requireWorktree), Number(sandboxShell))
    : db.prepare("UPDATE policies SET revision=?, maximum=?, budget=?, dailyBudget=?, blocked=?, requireWorktree=?, sandboxShell=? WHERE root=? AND revision=?")
      .run(revision, limit, chatBudget, dailyBudget, blocked, Number(requireWorktree), Number(sandboxShell), root, current.revision));
  if (!changed.changes) throw Error("Project settings changed in another window. Reopen the chat.");
  return { ...current, limit, chatBudget, dailyBudget, blockedTools, requireWorktree, sandboxShell, revision };
}

// One UTC-day counter per registered root. A rewind never refunds a provider call.
const unavailable = new Map<string, string>();
export function addProjectSpend(root: string, amount: number, unknown: boolean) {
  const day = new Date().toISOString().slice(0, 10);
  try {
    database(db => db.prepare(`INSERT INTO project_spend(root,day,amount,unknown) VALUES (?,?,?,?)
      ON CONFLICT(root) DO UPDATE SET day=excluded.day,
      amount=excluded.amount + CASE WHEN day=excluded.day THEN amount ELSE 0 END,
      unknown=excluded.unknown OR (day=excluded.day AND unknown)`)
      .run(root, day, amount, Number(unknown)));
  } catch {
    // Don't interrupt Pi's transcript write. Stop further requests at admission.
    unavailable.set(root, day);
  }
}

export function projectBudgetReason(project: ProjectPolicy) {
  if (!project.dailyBudget) return;
  const root = workspacePath(project.path);
  const day = new Date().toISOString().slice(0, 10);
  if (unavailable.get(root) === day) return "Could not record project usage. Check storage before continuing.";
  const row = database(db => db.prepare("SELECT amount,unknown FROM project_spend WHERE root=? AND day=?").get(root, day));
  if (row?.unknown) return "Project usage includes unpriced requests today. Review the daily budget in Permissions.";
  if (Number(row?.amount ?? 0) >= project.dailyBudget - 1e-9)
    return "Daily project budget reached. Adjust it in Permissions or wait until 00:00 UTC.";
}
