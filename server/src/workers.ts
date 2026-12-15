import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { realpath, lstat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { reviewWorkspace, reviewWorkerTree, verifyLinkedCheckout } from "./workspace-review.ts";
import { workspaceAlias } from "./freebuff-tools.ts";
import { bundledPackages } from "../../shared/presets.ts";
import { fileURLToPath } from "node:url";
import { archivedWorker } from "./worker-archive.ts";
import { DatabaseSync } from "node:sqlite";
import type { WorkerChat, WorkerOverview, WorkerRequest } from "../../shared/workers.ts";
import { projectForSession, workspacePath } from "../../shared/workspace.ts";
import { readControl } from "./control.ts";
import { AGENT_DIR } from "./sessions.ts";
import type { SdkBridge } from "./sdk-bridge.ts";

export interface WorkerAccess {
  projectCwd?: string;
  mode: "readOnly" | "request" | "ask";
  tools: string[];
}

interface Link {
  retired?: number;
  parentCwd?: string;
  branch?: string;
  base?: string;
  child: string;
  file: string;
  name: string;
  parent: string;
  parentFile: string;
  parentName: string;
  cwd: string;
  mode: WorkerAccess["mode"];
  tools: string;
  model: string;
  created: number;
}

// The SDK owns the transcripts. Keep only the relationship and its permission
// ceiling here. Never infer delegation from a shared folder or a normal fork.
const ledger = path.join(AGENT_DIR, "gui-workers.sqlite");
function withLinks<T>(work: (db: DatabaseSync) => T): T {
  mkdirSync(AGENT_DIR, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(ledger);
  try {
    db.exec(`PRAGMA busy_timeout=1500;
      CREATE TABLE IF NOT EXISTS workers (
        child TEXT PRIMARY KEY, file TEXT, name TEXT, parent TEXT, parentFile TEXT,
        parentName TEXT, cwd TEXT, mode TEXT, tools TEXT, model TEXT, created INTEGER
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS by_parent ON workers(parent, created);
      CREATE INDEX IF NOT EXISTS by_worker_file ON workers(file);
      CREATE TABLE IF NOT EXISTS worker_worktrees (
        child TEXT PRIMARY KEY, parentCwd TEXT, branch TEXT, base TEXT
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS retired_worktrees (
        branch TEXT PRIMARY KEY
      ) WITHOUT ROWID;`);
    return work(db);
  } finally { db.close(); }
}

export async function savedWorkerAccess(id: string, cwd: string): Promise<WorkerAccess | undefined> {
  if (!existsSync(ledger)) return;
  const row = withLinks(db => db.prepare(`SELECT mode, tools, parentCwd, cwd, branch,
    EXISTS(SELECT 1 FROM retired_worktrees t WHERE t.branch=w.branch) AS retired
    FROM workers LEFT JOIN worker_worktrees w USING(child) WHERE child=?`).get(id));
  if (!row) return;
  if (row.retired || (row.parentCwd && !existsSync(String(row.cwd))))
    throw Error("The subagent worktree was removed. View its saved reply in the parent chat.");
  if (workspacePath(String(row.cwd)) !== workspacePath(cwd))
    throw Error("Reopen the subagent in its original working directory.");
  if (row.parentCwd) await verifyLinkedCheckout(String(row.parentCwd), cwd, String(row.branch));
  return { mode: row.mode === "ask" || row.mode === "request" ? row.mode : "readOnly",
    projectCwd: row.parentCwd ? String(row.parentCwd) : undefined,
    tools: JSON.parse(String(row.tools)) };
}

// Pi replaces the session ID before re-binding a fork, clone, or new branch.
// Preserve the original ceiling and parent project even outside the checkout.
export function inheritWorkerLink(previous: string, id: string, file: string | undefined, cwd: string) {
  if (!file || !existsSync(ledger)) return;
  withLinks(db => {
    const source = db.prepare("SELECT child,cwd FROM workers WHERE file=?").get(previous);
    if (!source || id === source.child) return;
    if (typeof source.cwd !== "string" || workspacePath(source.cwd) !== workspacePath(cwd))
      throw Error("The new subagent chat must stay in the original working directory.");
    db.exec("BEGIN IMMEDIATE");
    db.prepare(`INSERT INTO workers (child,file,name,parent,parentFile,parentName,cwd,mode,tools,model,created)
      SELECT ?,?,name,parent,parentFile,parentName,cwd,mode,tools,model,? FROM workers WHERE child=?`)
      .run(id, file, Date.now(), source.child);
    db.prepare(`INSERT INTO worker_worktrees (child,parentCwd,branch,base)
      SELECT ?,parentCwd,branch,base FROM worker_worktrees WHERE child=?`).run(id, source.child);
    db.exec("COMMIT");
  });
}

export function forgetWorker(file: string) {
  if (!existsSync(ledger)) return;
  withLinks(db => {
    db.prepare("DELETE FROM worker_worktrees WHERE child IN (SELECT child FROM workers WHERE file=?)").run(file);
    db.prepare("DELETE FROM workers WHERE file=?").run(file);
    // Keep the access restrictions of surviving children after deleting their parent.
    db.prepare("UPDATE workers SET parent='', parentFile='', parentName='' WHERE parentFile=?").run(file);
  });
}

interface LiveChat {
  bridge: SdkBridge;
  waiting?: string;
  running: boolean;
  failed: boolean;
  closing: boolean;
}
interface WorkerHost {
  chats(): LiveChat[];
  launch(parent: SdkBridge, access: WorkerAccess, childCwd: string): Promise<SdkBridge>;
  reserve(cwd: string, child: string, remove: boolean): Promise<() => void>;
}

function describe(link: Link, parent: boolean, live: LiveChat[]): WorkerChat {
  const id = parent ? link.parent : link.child;
  const chat = live.find(c => c.bridge.session?.sessionId === id);
  const session = chat?.bridge.session;
  const last = session && !parent && !chat?.running ? session.messages.at(-1) : undefined;
  const reply = last?.role === "assistant" ? last : undefined;
  const failed = chat?.failed || reply?.stopReason === "error" || reply?.stopReason === "aborted";
  const result = !failed && reply?.stopReason === "stop" ? session?.getLastAssistantText()?.trim() : undefined;
  return {
    id, key: chat?.bridge.key, cwd: parent ? link.parentCwd ?? link.cwd : link.cwd, created: link.created,
    worktree: !parent && link.branch && link.base ? { branch: link.branch, base: link.base,
      removed: !!link.retired || !existsSync(link.cwd) } : undefined,
    path: session?.sessionFile ?? (parent ? link.parentFile : link.file),
    name: session?.sessionName || (parent ? link.parentName : link.name),
    model: session?.model ? session.model.provider + "/" + session.model.id : parent ? undefined : link.model,
    scope: parent ? undefined : link.mode === "readOnly" ? "readOnly" : "project",
    status: !chat ? "offline" : chat.waiting ? "waiting" : chat.running ? "running" : failed ? "failed" : "idle",
    waiting: chat?.waiting,
    result: result && result.length > 12000 ? result.slice(0, 12000) + "…" : result,
    failure: failed && !chat?.running ? (reply?.errorMessage || "Turn stopped or interrupted.").slice(0, 500) : undefined,
  };
}

// FileHistory protects individual built-in edits. Reserve the entire checkout
// for writable subagent turns, since shell and extension effects span files.
// Independent main chats can still run concurrently. Scope is this Pi host.
const runs = new Set<{ owner: SdkBridge; path: string; worker: boolean }>();
export function reserveAgentRun(owner: SdkBridge) {
  if (owner.toolPolicy?.mode === "readOnly") return () => {};
  const root = workspacePath(realpathSync(owner.cwd));
  const run = { owner, path: root, worker: !!owner.workerAccess };
  for (const active of runs) {
    if (active.owner === owner || !(active.worker || run.worker)) continue;
    if (active.path === root || active.path.startsWith(root + "/") || root.startsWith(active.path + "/"))
      throw Error("Another chat is using these working files. Wait for it to finish or use a separate Git worktree for edits.");
  }
  runs.add(run);
  return () => { runs.delete(run); };
}

// Constrain SDK file edits to the checkout. Command tools and third-party
// extensions still require separate permission checks and share OS access.
export async function workerEditAllowed(cwd: string, name: string, source: string | undefined, input: Record<string, unknown>) {
  const operation = source === "builtin:" + name ? name : workspaceAlias(name, source);
  if (operation !== "write" && operation !== "edit") return true;
  const file = input.path;
  if (typeof file !== "string" || !file || (process.platform === "win32" && /^[a-z]:(?![\\/])/i.test(file)) || /^[@~]|^[/\\]{2}|[\x00-\x1f\u00a0\u2000-\u200a\u202f\u205f\u3000]/.test(file)) return false;
  const requested = path.resolve(cwd, file);
  const relative = path.relative(cwd, requested);
  if (!relative || path.isAbsolute(relative) || file.split(/[\\/]/).includes("..")) return false;
  const parts = relative.split(path.sep);
  if (parts.some(part => part === ".." || /^\.git$/i.test(part) ||
      (process.platform === "win32" && /:|[. ]$/.test(part)))) return false;
  let current = cwd;
  try {
    for (const part of parts) {
      current = path.join(current, part);
      const entry = await lstat(current);
      if (entry.isSymbolicLink() || (current === requested && (!entry.isFile() || entry.nlink > 1))) return false;
    }
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

const starting = new Set<string>();
const inspection = new Set(["read", "ls", "find", "grep"]);
const questions = fileURLToPath(import.meta.resolve(bundledPackages.questions));
const excluded = new Set(["subagent", "subagents", "delegate_task", "background_job"]);

// Check provenance at launch and again after any extension reload or tool search.
export function eligibleWorkerTool(name: string, source: string | undefined, readOnly: boolean, blocked: string[] = []) {
  const alias = workspaceAlias(name, source);
  if (!source || excluded.has(name) || blocked.includes(name) || (alias && blocked.includes(alias))) return false;
  if (!readOnly) return true;
  if (name === "ask_user") return source === "<sdk:ask_user>";
  if (name === "ask_user_question") return source === questions || source === "<inline:workspace>";
  if (name === "web_guidance" || name === "recall_output") return source === "<inline:workspace>";
  return alias ? inspection.has(alias) : inspection.has(name) && source === "builtin:" + name;
}

export async function workerAction(body: WorkerRequest, host: WorkerHost): Promise<WorkerOverview> {
  const { key, sessionId, action } = body;
  if (!sessionId || typeof sessionId !== "string" || !["start", "status", "stop", "archive", "review", "integrate", "cleanup"].includes(action)) {
    throw Error("Invalid subagent request.");
  }
  const projects = (await readControl()).projects;
  const current = () => {
    const chat = host.chats().find(c => c.bridge.key === key);
    if (!chat || chat.closing || chat.bridge.session?.sessionId !== sessionId) {
      throw Error("The chat changed. Reopen subagents.");
    }
    return chat.bridge;
  };
  const parent = current();
  const session = parent.session!;
  const cwd = session.sessionManager.getCwd();
  const parentFile = session.sessionFile;
  const project = projectForSession({ cwd }, projects);
  const overview = (): WorkerOverview => {
    const live = host.chats();
    const links = existsSync(ledger) ? withLinks(db => db.prepare(
      `SELECT *, EXISTS(SELECT 1 FROM retired_worktrees t WHERE t.branch=w.branch) AS retired
        FROM workers LEFT JOIN worker_worktrees w USING(child) WHERE child=? OR parent=? ORDER BY created DESC`
    ).all(sessionId, sessionId)) as unknown as Link[] : [];
    const own = links.find(row => row.child === sessionId);
    const children = links.filter(row => row.parent === sessionId).map(row => describe(row, false, live));
    const reason = own || parent.workerAccess ? "Subagents cannot launch other subagents."
      : !project || !session.settingsManager.isProjectTrusted() ? "Open a trusted project to start a subagent."
      : !parent.toolPolicy ? "Subagents require Pi extension controls."
      : !parentFile || !session.sessionManager.isPersisted() || !existsSync(parentFile) ? "Send a message in a saved chat first."
      : starting.has(sessionId) ? "Starting a subagent…"
      : children.filter(c => c.status === "running" || c.status === "waiting").length >= 4 ? "Four subagents are already active."
      : undefined;
    const worktreeAllowed = !!project && workspacePath(project.path) === workspacePath(cwd) &&
      !!parent.toolPolicy && !parent.toolPolicy.planning && parent.toolPolicy.mode !== "readOnly";
    return { worktreeAllowed, requireWorktree: parent.toolPolicy?.project?.requireWorktree, parent: own?.parent ? describe(own, true, live) : undefined, children, canStart: !reason, reason };
  };
  const state = overview();
  if (action === "status") return state;
  if (action === "review" || action === "integrate" || action === "cleanup") {
    const child = state.children.find(row => row.id === body.id);
    if (!child?.worktree || child.worktree.removed || !project || workspacePath(cwd) !== workspacePath(project.path) ||
        workspacePath(cwd) !== workspacePath(parent.cwd)) throw Error("Open this subagent’s registered parent project.");
    const { branch, base } = child.worktree;
    const guard = () => {
      if (parent.session !== session || !session.settingsManager.isProjectTrusted() || parent.workerAccess ||
          !parentFile || !existsSync(parentFile) || !parent.toolPolicy ||
          (action !== "review" && (parent.toolPolicy.planning || parent.toolPolicy.mode === "readOnly")))
        throw Error("Check the parent chat, project trust and permissions before continuing.");
    };
    guard();
    const release = action === "review" ? undefined : await host.reserve(cwd, child.cwd, action === "cleanup");
    try {
      const currentProject = projectForSession({cwd}, (await readControl()).projects);
      if (currentProject?.id !== project.id || currentProject.path !== project.path)
        throw Error("The project changed. Refresh the review.");
      const review = await reviewWorkerTree(cwd, child.cwd, child.id, branch, base, action, body.snapshot, guard);
      if (action === "review") return { ...overview(), review };
      if (action === "cleanup") withLinks(db => db.prepare("INSERT OR IGNORE INTO retired_worktrees VALUES (?)").run(branch));
      return { ...overview(), completed: action === "cleanup" ? "cleanup" : review.outcome === "stage" ? "stage" : "fastForward" };
    } finally { release?.(); }
  }
  if (action === "archive") {
    const child = state.children.find(c => c.id === body.id);
    if (!child?.path) throw Error("The linked chat is no longer available.");
    const archive = await archivedWorker(child.id, child.path, child.cwd);
    current();
    return { ...overview(), archive };
  }
  if (action === "stop") {
    const child = state.children.find(c => c.id === body.id);
    const live = child?.key && host.chats().find(c => c.bridge.key === child.key);
    if (!child || !live || live.closing || live.bridge.session?.sessionId !== child.id) throw Error("Subagent is no longer active.");
    await live.bridge.abortWorker(child.id);
    current();
    return overview();
  }

  if (!state.canStart || !project || !parentFile) throw Error(state.reason || "No project chat.");
  const text = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!text || text.length > 32000 || text.startsWith("/")) throw Error("Enter a task of up to 32,000 characters, without a slash command.");
  if (body.scope !== undefined && body.scope !== "project" && body.scope !== "readOnly") throw Error("Unknown subagent scope.");
  const name = (typeof body.name === "string" && body.name.trim() || text).replace(/\s+/g, " ").slice(0, 80);
  const provider = body.provider || session.model?.provider;
  const modelId = body.modelId || session.model?.id;
  if (!provider || !modelId || !!body.provider !== !!body.modelId ||
      !session.modelRuntime.getAvailableSnapshot().some(m => m.provider === provider && m.id === modelId)) {
    throw Error("Choose an available subagent model.");
  }
  const policy = parent.toolPolicy!;
  const mode = body.scope !== "project" ? "readOnly" : policy.mode === "request" ? "request" : "ask";
  if (mode !== "readOnly" && policy.project?.requireWorktree && body.worktree !== true)
    throw Error("This project requires a separate Git worktree for subagent edits.");
  const revision = policy.project?.revision;
  parent.checkBudget();
  const tools = session.getAllTools();
  const access: WorkerAccess = { mode, tools: session.getActiveToolNames().filter(tool =>
    eligibleWorkerTool(tool, tools.find(t => t.name === tool)?.sourceInfo.path, mode === "readOnly", policy.project?.blockedTools)) };
  const validate = () => {
    const live = current();
    const policyNow = live.toolPolicy;
    if (live.session !== session || !session.settingsManager.isProjectTrusted() || !policyNow ||
        policyNow.project?.revision !== revision ||
        access.tools.some(tool => !session.getActiveToolNames().includes(tool)) ||
        (mode !== "readOnly" && (policyNow.planning || policyNow.mode === "readOnly" ||
          (policyNow.mode === "request" && mode === "ask")))) {
      throw Error("Check the parent chat’s permissions or choose read-only access.");
    }
  };
  validate();
  if (mode !== "readOnly" && !body.worktree) {
    const root = workspacePath(await realpath(cwd));
    validate();
    if (starting.has(sessionId)) throw Error("Another subagent is starting.");
    if (host.chats().some(chat => {
      if (!chat.running || chat.bridge.toolPolicy?.mode === "readOnly") return false;
      const folder = workspacePath(chat.bridge.cwd);
      return folder === root || folder.startsWith(root + "/") || root.startsWith(folder + "/");
    })) throw Error("A chat is working in this folder. Use a separate Git worktree or wait for it to finish.");
  }
  starting.add(sessionId);
  let worker: SdkBridge | undefined;
  let workspace: { branch: string; destination: string; start: string } | undefined;
  let admitted = false;
  try {
    const [root, actual] = await Promise.all([realpath(project.path), realpath(cwd)]);
    if (!projectForSession({ cwd: actual }, [{ path: root }]) || workspacePath(cwd) !== workspacePath(parent.cwd)) {
      throw Error("The chat is outside its registered project.");
    }
    validate();
    if (body.worktree === true) {
      if (!state.worktreeAllowed || parent.toolPolicy?.planning || parent.toolPolicy?.mode === "readOnly")
        throw Error("Start with write permissions from a registered project at the Git root.");
      const result = await reviewWorkspace(cwd, { create: true, branchName: "agent/" + randomUUID().slice(0, 12) });
      if (!("destination" in result) || !result.destination || !result.start || !result.branch) throw Error("Git could not create the worktree.");
      workspace = { destination: result.destination, branch: result.branch, start: result.start };
      access.projectCwd = cwd;
      validate();
    }
    const childCwd = workspace?.destination ?? cwd;
    worker = await host.launch(parent, access, childCwd);
    const child = worker.session;
    if (!child?.sessionFile || workspacePath(child.sessionManager.getCwd()) !== workspacePath(childCwd) || !child.settingsManager.isProjectTrusted() || worker.toolPolicy?.mode !== mode) {
      throw Error("Could not establish the trusted subagent session and tool policy.");
    }
    const id = child.sessionId;
    if (!child.modelRuntime.getAvailableSnapshot().some(m => m.provider === provider && m.id === modelId)) {
      await child.modelRuntime.refresh({ providers: [provider], allowNetwork: !worker.offline, signal: AbortSignal.timeout(15000) });
    }
    await worker.send({ type: "set_model", provider, modelId, expectedSession: id });
    await worker.send({ type: "set_session_name", name, expectedSession: id });
    const registered = projectForSession({ cwd }, (await readControl()).projects);
    if (registered?.id !== project.id || registered.path !== project.path || !existsSync(parentFile)) {
      throw Error("The project or parent chat changed. Reopen subagents.");
    }
    validate();
    withLinks(db => {
      db.exec("BEGIN IMMEDIATE");
      db.prepare("INSERT INTO workers VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, child.sessionFile!, name, sessionId, parentFile, session.sessionName || "Parent chat", childCwd,
          mode, JSON.stringify(access.tools), provider + "/" + modelId, Date.now());
      if (workspace) db.prepare("INSERT INTO worker_worktrees VALUES (?,?,?,?)")
        .run(id, cwd, workspace.branch, workspace.start);
      db.exec("COMMIT");
    });
    await worker.send({ type: "prompt", message: text, expectedSession: id });
    admitted = true;
    starting.delete(sessionId);
    const updated = overview();
    return { ...updated, started: updated.children.find(c => c.id === id) };
  } catch (error) {
    // A hook, extension or user may already have written into this checkout.
    // Never force-remove it on a failed launch.
    if (workspace && !admitted) throw Error((error as Error).message +
      " A new worktree remains at " + workspace.destination + " (" + workspace.branch + "). Review it in Git review.");
    throw error;
  } finally {
    starting.delete(sessionId);
    if (!admitted && worker) {
      const file = worker.session?.sessionFile;
      await worker.stop();
      if (file && !existsSync(file)) forgetWorker(file);
    }
  }
}
