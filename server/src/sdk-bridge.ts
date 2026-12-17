/**
 * In-process Pi SDK bridge.
 *
 * Command handlers, the extension UI context and the dialog machinery are
 * adapted from Pi's RPC mode (MIT, earendil-works/pi,
 * packages/coding-agent/src/modes/rpc/rpc-mode.ts); runtime construction
 * follows pi's main.js RPC path. Recorded in ASSET-CREDITS.md.
 *
 * The external contract matches the former subprocess bridge so the server
 * and the web interface keep working unchanged: start/send/write/stop,
 * "record"/"event"/"ui_request"/"ready"/"exit" events, and command-shaped
 * responses. Pi runs inside this server process instead of a child process.
 */
import { mcpAction } from "./mcp-actions.ts";
import { chatCost } from "./chat-cost.ts";
import { EventEmitter } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import {
  createAgentSessionRuntime,
  createAgentSessionServices,
  createAgentSessionFromServices,
  SettingsManager,
  sessionEntryToContextMessages,
  SessionManager,
  ProjectTrustStore,
  hasTrustRequiringProjectResources,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  resolveModelScopeWithDiagnostics,
  getAgentDir,
  type AgentSession,
  type AgentSessionRuntime,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { limitMode, toolModes, type ToolMode, type ToolPolicy } from "../../shared/permissions.ts";
import { taskReader } from "./tasks.ts";
import { BackgroundJobs } from "./background.ts";
import { reserveAgentRun, workerEditAllowed, eligibleWorkerTool, inheritWorkerLink, savedWorkerAccess, type WorkerAccess } from "./workers.ts";
import { FileHistory } from "./file-history.ts";
import { recordLimits } from "./plan-usage.ts";
import type { Feature } from "../../shared/presets.ts";
import { createModelRuntime, providerStatuses } from "./providers.ts";
import { customSessionDir } from "./sessions.ts";
import { readControl } from "./control.ts";
import { trackProjectSpend } from "./project-spend.ts";
import { projectBudgetReason, projectPolicy, saveProjectPolicy } from "./project-policy.ts";
import { projectForSession, workspacePath } from "../../shared/workspace.ts";
import { stopDelegate, approvalHistory, approvalList, forgetApprovals, packagePaths, workspaceTools } from "./presets.ts";
import { freebuffQuestionTools, type DesktopDialog } from "./questions.ts";
import { freebuffWorkspaceTools } from "./freebuff-tools.ts";

export type RpcRecord = Record<string, any>;

export interface SdkBridgeOptions {
  cwd: string;
  structuredQuestions?: boolean;
  /** Internal, single-use classifier with no project trust, tools or extensions. */
  classifier?: boolean;
  newProjectChat?: boolean;
  worker?: { access: WorkerAccess; parent: SdkBridge };
  /** Pi CLI-style launch flags, parsed by parseSdkLaunchArgs. */
  args?: string[];
}

export { parseSdkLaunchArgs, type SdkLaunchOptions } from "../../shared/launch-args.ts";
import { parseSdkLaunchArgs, THINKING_LEVELS, type SdkLaunchOptions } from "../../shared/launch-args.ts";

/** Strip live partial objects from streamed events, like pi's toJsonEvent. */
function toJsonEvent(event: any): any {
  if (event?.type !== "message_update") return event;
  const inner = event.assistantMessageEvent;
  if (inner?.type === "toolcall_start") {
    const toolCall = inner.partial?.content?.[inner.contentIndex];
    const { partial: _partial, ...rest } = inner;
    return { type: "message_update", usage: event.message?.usage, assistantMessageEvent: { ...rest, id: toolCall?.id, toolName: toolCall?.name } };
  }
  if (inner && "partial" in inner) {
    const { partial: _partial, ...rest } = inner;
    return { type: "message_update", usage: event.message?.usage, assistantMessageEvent: rest };
  }
  return { type: "message_update", usage: event.message?.usage, assistantMessageEvent: inner };
}

interface PendingUi {
  resolve: (response: any) => void;
  reject: (error: Error) => void;
}

import { localCommands } from "../../shared/composer-commands.ts";

// Keep Pi's canonical names as preference keys and reserve existing commands.
function sessionCommands(session: AgentSession) {
  const commands: any[] = [];
  for (const command of session.extensionRunner.getRegisteredCommands()) {
    commands.push({ name: command.invocationName, description: command.description, source: "extension", sourceInfo: command.sourceInfo });
  }
  for (const template of session.promptTemplates) {
    commands.push({ name: template.name, description: template.description, source: "prompt", sourceInfo: template.sourceInfo });
  }
  const reserved = new Set([...Object.keys(localCommands), "plan", ...commands.map(c => c.name)]);
  if (session.settingsManager.getSettings().enableSkillCommands !== false) for (const skill of session.resourceLoader.getSkills().skills) {
    const shortName = !reserved.has(skill.name) && /^[a-zA-Z0-9_-]+$/.test(skill.name) ? skill.name : undefined;
    commands.push({ shortName, name: `skill:${skill.name}`, description: skill.description, source: "skill", sourceInfo: skill.sourceInfo });
  }
  return commands;
}

// Use the live Pi catalog for both alias expansion and admission. Only inspect
// the separator here; leave argument parsing and expansion to the SDK.
function resolveSlash(message: string, session: AgentSession) {
  const match = /^\/([^\s/]+)(?=\s|$)/.exec(message);
  if (!match) return { message, registered: false };
  const name = match[1];
  const separator = message[match[0].length];
  for (const command of sessionCommands(session)) {
    if (command.shortName === name) {
      const args = message.slice(match[0].length).trimStart();
      return { message: "/" + command.name + (args ? " " + args : ""), registered: true };
    }
    // Extensions and native skills require a literal space. Templates accept any whitespace.
    if (command.name === name && (!separator || separator === " " || command.source === "prompt"))
      return { message, registered: true };
  }
  return { message, registered: false };
}

export class SdkBridge extends EventEmitter {
  readonly key: string;
  readonly cwd: string;
  ready: RpcRecord | null = null;
  sessionId: string | null = null;
  protocolVersion = 1;
  protocolReady: Promise<void> = Promise.resolve();
  lastActivity = Date.now();

  #options: SdkLaunchOptions = {};
  #runtime: AgentSessionRuntime | null = null;
  #session: AgentSession | null = null;
  #controls = new WeakMap<AgentSession, {
    policy: ToolPolicy | null; features: Feature[]; history: FileHistory;
    worker?: WorkerAccess;
    jobs: BackgroundJobs; context: { removed: number; reduced: number };
  }>();
  #live: any = null;
  #liveTools = new Map<string, any>();
  #statsCache?: {
    revision: string; count: number; leaf: string | null; model: string;
    stats: ReturnType<AgentSession["getSessionStats"]> & {
      pricing: { estimated: number; unpriced: number; requests: number; unknownSpend: number };
    };
  };
  #readTasks = taskReader();
  #branchCache?: { revision: string; tasks: ReturnType<ReturnType<typeof taskReader>>; usage: ReturnType<AgentSession["getContextUsage"]> };

  #revision(session: AgentSession) {
    const manager = session.sessionManager;
    return JSON.stringify([session.sessionId, manager.getEntryCount(), manager.getLeafId(),
      session.model?.provider, session.model?.id, session.thinkingLevel]);
  }

  // Capture the active branch and in-flight work synchronously at one event boundary.
  // Pi keeps its own smaller projection for inference after compaction.
  snapshot() {
    const session = this.#session;
    if (!session || this.#disposed) throw Error("Chat is no longer available.");
    const messages = session.sessionManager.getBranch().flatMap(entry => sessionEntryToContextMessages(entry));
    return { state: this.#state(), messages, totalMessages: messages.length,
      live: this.#live, tools: Object.fromEntries(this.#liveTools) };
  }

  #restoring = false;
  #unsubscribe: (() => void) | null = null;
  #pendingUi = new Map<string, PendingUi>();
  #disposed = false;
  #diagnostics = "";
  #trustByCwd = new Map<string, boolean>();
  #trustStore: ProjectTrustStore | null = null;
  #trustOverride: boolean | undefined;

  constructor(key: string, cwd: string) {
    super();
    this.key = key;
    this.cwd = cwd;
    this.setMaxListeners(0);
  }

  get offline(): boolean { return !!(this.#options.offline || process.env.PI_OFFLINE); }

  get busy(): boolean {
    const session = this.#session;
    return this.#restoring || this.#pendingUi.size > 0 ||
      !!(session && this.#controls.get(session)?.jobs.running);
  }

  get alive(): boolean {
    return !this.#disposed;
  }

  get trackedFiles(): string[] {
    return this.#session ? this.#controls.get(this.#session)?.history.editedPaths() ?? [] : [];
  }

  get stderrTail(): string {
    return this.#diagnostics.slice(-8000);
  }

  get session(): AgentSession | null {
    return this.#session;
  }

  start(opts: SdkBridgeOptions) {
    if (this.#runtime || this.#disposed) throw new Error("already started");
    this.#options = parseSdkLaunchArgs(opts.args ?? []);
    if (opts.worker) {
      // Retain launch restrictions without carrying over the parent's name,
      // provider selection, credentials, approvals or conversation history.
      const { name, provider, model, approve, ...options } = opts.worker.parent.#options;
      this.#options = options;
    }
    this.#trustOverride = this.#options.approve;
    this.protocolReady = this.#init(opts.structuredQuestions === true, opts.newProjectChat === true, opts.worker?.access, opts.classifier).catch(error => {
      this.#note("error", "Pi startup failed: " + (error instanceof Error ? error.message : String(error)));
      this.emit("event", { type: "bridge_error", message: String(error instanceof Error ? error.message : error) });
      this.emit("exit", { code: 1, signal: null });
    });
    return this;
  }

  async #init(structuredQuestions: boolean, newProjectChat: boolean, launch?: WorkerAccess, classifier = false) {
    const o = this.#options;
    const agentDir = getAgentDir();
    this.#trustStore = new ProjectTrustStore(agentDir);
    const sessionDir = o.sessionDir ?? customSessionDir();
    const sessionManager = o.noSession
      ? SessionManager.inMemory(this.cwd)
      : SessionManager.create(this.cwd, sessionDir);
    if (o.name) sessionManager.appendSessionInfo(o.name);

    const createRuntime = async ({ cwd, agentDir: runtimeAgentDir, sessionManager: manager, sessionStartEvent }: any) => {
      const initialWorker = launch && manager === sessionManager;
      if (!initialWorker && sessionStartEvent?.previousSessionFile &&
          (sessionStartEvent.reason === "fork" || sessionStartEvent.reason === "new")) {
        inheritWorkerLink(sessionStartEvent.previousSessionFile, manager.getSessionId(), manager.getSessionFile(), cwd);
      }
      const worker = initialWorker ? launch : await savedWorkerAccess(manager.getSessionId(), cwd);
      if (worker && o.noExtensions) throw Error("Subagents require the workspace tool policy. Remove --no-extensions to open this chat.");
      // A child starts in the trusted parent folder or an explicitly requested checkout.
      // Do not persist a trust decision or override a subsequent revocation.
      if (initialWorker && this.#trustStore!.get(cwd) !== false) this.#trustByCwd.set(cwd, true);
      const hasTrustResources = hasTrustRequiringProjectResources(cwd);
      // Pi returns null for an undecided project. Launch flags apply to this run only.
      const decision = this.#trustOverride ?? this.#trustByCwd.get(cwd) ?? this.#trustStore!.get(cwd);
      const shouldResolve = decision === null && hasTrustResources;
      const projectTrusted = decision ?? !hasTrustResources;
      const settingsManager = SettingsManager.create(cwd, runtimeAgentDir, { projectTrusted });
      const control = await readControl();
      const project = projectForSession({ cwd: worker?.projectCwd ?? cwd }, control.projects);
      if (worker && (!project || (worker.projectCwd && path.relative(project.path, worker.projectCwd))))
        throw Error("Register the original project again before resuming this subagent.");
      const projectSettings = project && projectPolicy(project, !worker);
      const routingOnly = classifier && o.noSession && o.noTools && o.noExtensions && o.approve === false && !worker;
      if (o.noExtensions && !routingOnly && (projectSettings?.limit || projectSettings?.dailyBudget || projectSettings?.sandboxShell || projectSettings?.chatBudget || projectSettings?.blockedTools.length)) {
        throw Error("This project requires workspace controls. Remove --no-extensions to open the chat.");
      }
      const configured = o.noExtensions ? [] : control?.features ?? [];
      const features = worker
        ? configured.filter(feature => !["delegation", "parallel", "background"].includes(feature))
        : configured;
      const workerLimit = worker && !worker.projectCwd && projectSettings?.requireWorktree ? "readOnly" : worker?.mode;
      const policy: ToolPolicy = {
        project: projectSettings, workerLimit, planning: false,
        mode: limitMode(workerLimit ?? (features.includes("approvals") ? "ask" : "default"), projectSettings?.limit),
      };
      const history = new FileHistory(runtimeAgentDir, cwd, manager.getSessionId(), manager.isPersisted() && features.includes("history"));
      if (manager.isPersisted()) history.recover();
      const context = { removed: 0, reduced: 0 };
      const { additionalExtensionPaths, desktopQuestions } = packagePaths(features, settingsManager, o, structuredQuestions);
      const desktopDialog: DesktopDialog = (payload, signal) =>
        this.#dialog(payload, { cancelled: true }, response => response, { signal });
      const activeJobs = () => {
        const active = this.#session;
        const controls = active && this.#controls.get(active);
        if (!active || !controls || controls.policy !== policy || !active.settingsManager.isProjectTrusted())
          throw Error("Background jobs require the active trusted chat.");
        return { session: active, jobs: controls.jobs, policy };
      };
      const services = await createAgentSessionServices({
        cwd,
        agentDir: runtimeAgentDir,
        settingsManager,
        modelRuntime: await createModelRuntime(runtimeAgentDir),
        resourceLoaderReloadOptions: shouldResolve ? {
          resolveProjectTrust: async () => {
            const trusted = await this.#askTrust(cwd, settingsManager);
            this.#trustByCwd.set(cwd, trusted);
            return trusted;
          },
        } : undefined,
        resourceLoaderOptions: {
          additionalExtensionPaths,
          // SDK sessions do not load the CLI built-ins automatically.
          extensionFactories: [
            ...(worker ? [{
              name: "worker-access",
              hidden: true,
              factory: (pi: ExtensionAPI) => {
                // Tool search or an extension reload can activate more tools later.
                pi.on("tool_call", async event => {
                  const source = pi.getAllTools().find(tool => tool.name === event.toolName)?.sourceInfo.path;
                  const isolated = policy.project?.sandboxShell && event.toolName === "sandbox_shell" && source === "<inline:workspace>";
                  if (!settingsManager.isProjectTrusted() || !worker.tools.includes(isolated ? "bash" : event.toolName) ||
                      !eligibleWorkerTool(event.toolName, source, policy.mode === "readOnly", policy.project?.blockedTools))
                    return { block: true, terminate: true, reason: "Outside this subagent's permitted tools." };
                  if (!await workerEditAllowed(cwd, event.toolName, source, event.input))
                    return { block: true, reason: "Subagents can only edit ordinary files inside their working folder. Use a project-relative path." };
                });
              },
            }] : []),
            { name: "response-limits", builtin: true, factory: pi => {
              pi.on("after_provider_response", (event, ctx) => {
                recordLimits(ctx.model?.provider, event.headers);
              });
            } },
            { name: "codemode", factory: createCodemodeExtension(), replaceable: true, builtin: true },
            { name: "tool-search", factory: createToolSearchExtension(), replaceable: true, builtin: true },
            { name: "mcp", factory: createMcpExtension(), replaceable: true, builtin: true },
            ...(o.noExtensions ? [] : [{
              name: "workspace",
              factory: workspaceTools(features, policy, history, context, settingsManager, additionalExtensionPaths,
                desktopQuestions, desktopDialog, activeJobs, () => this.checkBudget()),
            }]),
          ],
          noExtensions: o.noExtensions,
          disabledBuiltinExtensions: o.noMcp ? ["mcp"] : undefined,
          noSkills: o.noSkills,
          // Use the global application preference only. A project's settings
          // must never re-enable skills the user explicitly excluded.
          skillsOverride: result => {
            const global = settingsManager.getGlobalSettings() as { ohMyGui?: { disabledSkills?: unknown } };
            const names = global.ohMyGui?.disabledSkills;
            if (!Array.isArray(names) || !names.length) return result;
            const disabled = new Set(names);
            return { ...result, skills: result.skills.filter(skill => !disabled.has(skill.name)) };
          },
          noPromptTemplates: o.noPromptTemplates,
          noThemes: o.noThemes,
          noContextFiles: o.noContextFiles,
          systemPrompt: o.systemPrompt,
          appendSystemPrompt: o.appendSystemPrompt,
        },
      });
      const { modelRuntime, resourceLoader } = services;
      if (!o.noExtensions) {
        const paths = new Set(resourceLoader.getExtensions().extensions.map(extension => extension.path));
        if (!paths.has("<inline:workspace>") || (worker && !paths.has("<inline:worker-access>"))) {
          throw Error("Permission controls could not be loaded. Check Pi extension settings before continuing.");
        }
      }
      const diagnostics: any[] = [...services.diagnostics];
      for (const { path, error } of resourceLoader.getExtensions().errors) diagnostics.push({ type: "error", message: `Failed to load extension "${path}": ${error}` });
      for (const { path, warning } of resourceLoader.getExtensions().warnings ?? []) diagnostics.push({ type: "warning", message: `Extension package "${path}": ${warning}` });

      const available = modelRuntime.getAvailableSnapshot();
      let model: any;
      let thinking = o.thinking;
      if (o.model) {
        let spec = o.model;
        const colon = spec.lastIndexOf(":");
        if (colon > 0 && THINKING_LEVELS.has(spec.slice(colon + 1))) {
          thinking ??= spec.slice(colon + 1);
          spec = spec.slice(0, colon);
        }
        const slash = spec.indexOf("/");
        const provider = slash === -1 ? o.provider : spec.slice(0, slash);
        const id = slash === -1 ? spec : spec.slice(slash + 1);
        model = available.find((m: any) => m.id === id && (!provider || m.provider === provider));
        if (!model) throw new Error(`Model not found: ${o.model}`);
      }
      const patterns = settingsManager.getEnabledModels();
      let scopedModels: any[] = [];
      if (patterns && patterns.length) {
        const resolved = await resolveModelScopeWithDiagnostics(patterns, modelRuntime, { signal: AbortSignal.timeout(15_000) });
        scopedModels = resolved.scopedModels;
        diagnostics.push(...resolved.diagnostics);
      }
      // Project defaults seed the first runtime only. Restores, forks, extension reloads
      // and chats launched with explicit model flags keep Pi's normal selection.
      if (newProjectChat && manager === sessionManager && !sessionStartEvent && !o.model && !o.provider) {
        const target = projectForSession({ cwd }, control?.projects ?? [])?.chatModel;
        if (target) {
          const matches = (entry: { provider: string; id: string }) =>
            entry.provider === target.provider && entry.id === target.modelId;
          if (!patterns?.length || scopedModels.some(scope => matches(scope.model))) model = available.find(matches);
          if (!model) diagnostics.push({ type: "warning", message:
            "Project model " + target.provider + "/" + target.modelId + " is unavailable. Check Pi’s selected model before sending." });
        }
        newProjectChat = false;
      }
      const created = await createAgentSessionFromServices({
        services,
        customTools: o.noTools || o.noExtensions ? [] : [
          ...(structuredQuestions ? freebuffQuestionTools(resourceLoader.getExtensions().extensions, desktopDialog) : []),
          ...(o.noBuiltinTools ? [] : freebuffWorkspaceTools(resourceLoader.getExtensions().extensions,
            settingsManager, policy, features.includes("background") ? activeJobs : undefined)),
        ],
        sessionManager: manager,
        sessionStartEvent,
        model,
        thinkingLevel: thinking as any,
        scopedModels,
        tools: o.tools,
        excludeTools: o.excludeTools,
        noTools: o.noTools ? "all" : o.noBuiltinTools ? "builtin" : undefined,
      });
      if (project && o.noExtensions && !routingOnly) {
        const latest = projectPolicy(project, false);
        if (latest.limit || latest.sandboxShell || latest.dailyBudget || latest.chatBudget || latest.blockedTools.length) {
          created.session.dispose();
          throw Error("Project restrictions changed during startup. Reopen with workspace controls enabled.");
        }
      }
      const jobs = new BackgroundJobs(() => {
        if (this.#session === created.session && !this.#disposed) {
          if (manager.isPersisted()) history.jobsChanged(jobs.running, jobs.list());
          this.emit("event", { type: "background_jobs", sessionId: created.session.sessionId, count: jobs.running });
        }
      });
      this.#controls.set(created.session, { features, worker, policy: o.noExtensions ? null : policy, history, jobs, context });
      if (!routingOnly && !o.noExtensions) trackProjectSpend(created.session, policy);
      if (features.includes("checkpoints") || (!routingOnly && !o.noExtensions)) this.#addCheckpoints(created.session, features.includes("checkpoints"));
      if (created.modelFallbackMessage && created.session.model) diagnostics.push({ type: "warning", message: created.modelFallbackMessage });
      return { ...created, services, diagnostics };
    };

    const runtime = await createAgentSessionRuntime(createRuntime, { cwd: this.cwd, agentDir, sessionManager });
    if (this.#disposed) {
      await runtime.dispose();
      return;
    }
    this.#runtime = runtime;
    this.#runtime.setRebindSession(async () => { await this.#rebind(); });
    await this.#rebind();
    if (this.#disposed) return;
    if (!this.offline) {
      void this.#runtime.services.modelRuntime.refresh({ signal: AbortSignal.timeout(15_000) }).then(() => {
        this.#statsCache = undefined;
        if (!this.#disposed) this.emit("event", { type: "models_changed" });
      }).catch(() => {});
    }
    this.ready = { type: "ready", state: this.#state() };
    this.sessionId = this.#session?.sessionId ?? null;
    this.emit("ready", this.ready);
  }

  #budgetReason(session: AgentSession) {
    const project = this.#controls.get(session)?.policy?.project;
    if (project?.dailyBudget) {
      const reason = projectBudgetReason(project);
      if (reason) return reason;
    }
    const budget = project?.chatBudget;
    if (!budget) return;
    const { cost, pricing } = this.#sessionStats(session);
    if (cost >= budget - 1e-9) return "Chat budget reached. Adjust the project budget in Permissions to continue.";
    if (pricing.unknownSpend) return "Some usage in this chat has no price. Check the model rates or remove the budget in Project limits to continue.";
  }

  checkBudget() {
    if (!this.#session || this.#disposed) throw Error("Chat is no longer available.");
    const reason = this.#budgetReason(this.#session);
    if (reason) throw Error(reason);
  }

  #addCheckpoints(session: AgentSession, periodic: boolean) {
    // Pi can consume steering messages or retry without a new HTTP command.
    // Keep Pi's tagged agent stream intact so summary auth resolves only once.
    const stream = session.modelRuntime.streamSimple.bind(session.modelRuntime);
    session.modelRuntime.streamSimple = (...args) => {
      const reason = this.#budgetReason(session);
      if (reason) throw Error(reason);
      return stream(...args);
    };
    // Keep Pi's boundary hooks. An aborted signal alone can still reach the next provider call.
    const finish = session.agent.finishTurn;
    let rounds = 0;
    session.subscribe(event => {
      if (event.type === "agent_start") rounds = 0;
    });
    session.agent.finishTurn = async (turn, signal) => {
      const decision = (await finish?.(turn, signal)) || undefined;
      if (signal?.aborted) return { action: "end" };
      if (decision?.action === "end") return decision;
      const reason = this.#budgetReason(session);
      if (reason) {
        this.#note("warning", reason);
        return { action: "end" };
      }
      if (!periodic || !turn.toolResults.length || ++rounds % 12 !== 0) return decision;
      const proceed = await this.#dialog({
        method: "confirm", title: "Continue this run?",
        message: "Pi has completed " + rounds + " rounds of tool use. Allow up to 12 more rounds? Additional model calls may incur charges.",
      }, false, response => !response.cancelled && response.confirmed === true, { signal });
      return proceed && !signal?.aborted ? decision : { action: "end" };
    };
  }

  async #rebind() {
    const session = this.#runtime!.session;
    if (this.#session && this.#session !== session) {
      this.#controls.get(this.#session)?.jobs.stop();
      this.#controls.get(this.#session)?.history.release();
    }
    this.#unsubscribe?.();
    this.#session = session;
    const activePolicy = this.#controls.get(session)?.policy;
    if (activePolicy?.project) {
      // A project may have been restricted while a new SDK session was initializing.
      activePolicy.project = projectPolicy(activePolicy.project, activePolicy.project.editable);
      activePolicy.mode = limitMode(activePolicy.mode, activePolicy.project.limit);
    }
    this.#statsCache = this.#branchCache = undefined;
    this.#readTasks = taskReader();
    this.#live = null;
    this.#liveTools.clear();
    // Subscribe before binding so session_start extension events reach the client.
    this.#unsubscribe = session.subscribe((event: any) => {
      this.lastActivity = Date.now();
      if (event.type === "agent_start" || event.type === "agent_settled" || event.type === "tool_execution_end") {
        this.#controls.get(session)?.history.track(event, session.sessionManager.isPersisted(), session.sessionManager);
      }
      if ((event.type === "message_update" || event.type === "message_start") && event.message.role === "assistant") {
        this.#live = event.message;
      } else if (event.type === "message_end" && event.message.role === "assistant") {
        this.#live = null;
      } else if (event.type === "tool_execution_start" || event.type === "tool_execution_update") {
        const id = event.toolCallId;
        this.#liveTools.set(id, { id, name: event.toolName, args: event.args,
          startedAt: this.#liveTools.get(id)?.startedAt ?? Date.now(),
          partial: event.type === "tool_execution_update" ? event.partialResult : undefined });
      } else if (event.type === "tool_execution_end") {
        this.#liveTools.delete(event.toolCallId);
      } else if (event.type === "agent_settled") {
        this.#live = null;
        this.#liveTools.clear();
        this.#branchCache = undefined;
      }
      // Automatic compaction changes Pi's working context without navigating the UI.
      // Append only the new summary to the human timeline.
      if (event.type === "compaction_end" && !event.aborted && event.result && event.reason !== "manual") {
        const leaf = session.sessionManager.getLeafId();
        const entry = leaf && session.sessionManager.getEntry(leaf);
        if (entry && entry.type === "compaction") {
          for (const message of sessionEntryToContextMessages(entry)) this.emit("event", { type: "message_end", message });
        }
      }
      const record = toJsonEvent(event);
      this.emit("record", record);
      this.emit("event", record);
    });
    await session.bindExtensions({
      uiContext: this.#uiContext(),
      mode: "rpc",
      commandContextActions: {
        waitForIdle: () => session.waitForIdle(),
        newSession: async (options: any) => this.#runtime!.newSession(options),
        fork: async (entryId: string, options: any) => {
          const result = await this.#runtime!.fork(entryId, options);
          return { cancelled: result.cancelled };
        },
        navigateTree: async (targetId: string, options: any) => {
          const result = await session.navigateTree(targetId, options);
          return { cancelled: result.cancelled };
        },
        switchSession: async (sessionPath: string, options: any) => this.#runtime!.switchSession(sessionPath, options),
        reload: async () => session.reload(),
      },
      shutdownHandler: () => { void this.stop(); },
      onError: (err: any) => this.emit("event", { type: "extension_error", extensionPath: err.extensionPath, event: err.event, error: err.error }),
    });
    const worker = this.#controls.get(session)?.worker;
    if (worker) {
      const tools = session.getAllTools();
      const policy = this.#controls.get(session)?.policy;
      session.setActiveToolsByName(session.getActiveToolNames().filter(name => worker.tools.includes(name) &&
        eligibleWorkerTool(name, tools.find(t => t.name === name)?.sourceInfo.path, policy?.mode === "readOnly", policy?.project?.blockedTools)));
    }
    this.#reportDiagnostics();
  }

  #reportDiagnostics() {
    for (const diagnostic of this.#runtime?.takeUnreportedDiagnostics() ?? []) {
      this.#note(diagnostic.type === "error" ? "error" : "warning", diagnostic.message);
    }
  }

  #note(level: string, message: string) {
    this.#diagnostics = (this.#diagnostics + `\n[${level}] ${message}`).slice(-64000);
    this.emit("event", { type: "notice", level, message });
  }

  async #askTrust(cwd: string, settingsManager: SettingsManager): Promise<boolean> {
    const fallback = settingsManager.getDefaultProjectTrust();
    if (fallback === "always") return true;
    if (fallback === "never") return false;
    const choices = [
      { label: "Do not trust for this session", trusted: false, remember: false },
      { label: "Trust for this session", trusted: true, remember: false },
      { label: "Always trust this project", trusted: true, remember: true },
      { label: "Never trust this project", trusted: false, remember: true },
    ];
    const choice = await this.#dialog(
      {
        method: "select", blockedKind: "permission", projectTrust: true, title: "Trust this project?",
        message: `${cwd} contains project resources (extensions, skills or settings) that can run code.`,
        options: choices.map(option => option.label), timeout: 300_000,
      },
      undefined,
      response => response.cancelled ? undefined : choices.find(option => option.label === response.value),
    );
    if (choice?.remember) this.#trustStore!.set(cwd, choice.trusted);
    return choice?.trusted ?? false;
  }

  /** Dialog machinery adapted from pi RPC mode: timeout/signal aware, response by id. */
  #dialog(request: RpcRecord, defaultValue: any, parseResponse: (response: any) => any, opts?: { signal?: AbortSignal; timeout?: number }): Promise<any> {
    if (this.#disposed || opts?.signal?.aborted) return Promise.resolve(defaultValue);
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      let timeoutId: NodeJS.Timeout | undefined;
      const cleanup = () => {
        if (timeoutId) clearTimeout(timeoutId);
        opts?.signal?.removeEventListener("abort", onAbort);
        this.#pendingUi.delete(id);
      };
      const onAbort = () => {
        cleanup();
        this.emit("ui_request", { type: "extension_ui_request", method: "cancel", targetId: id });
        resolve(defaultValue);
      };
      opts?.signal?.addEventListener("abort", onAbort, { once: true });
      const timeout = opts?.timeout ?? (request as any).timeout;
      if (timeout) timeoutId = setTimeout(onAbort, timeout);
      this.#pendingUi.set(id, {
        resolve: (response: any) => { cleanup(); resolve(parseResponse(response)); },
        reject,
      });
      const record = { type: "extension_ui_request", id, ...request };
      this.emit("record", record);
      this.emit("ui_request", record);
    });
  }

  #uiContext(): any {
    const fire = (request: RpcRecord) => {
      const record = { type: "extension_ui_request", id: randomUUID(), ...request };
      this.emit("record", record);
      this.emit("ui_request", record);
    };
    return {
      select: (title: string, options: string[], opts: any) =>
        this.#dialog({ method: "select", title, options, timeout: opts?.timeout, blockedKind: opts?.blockedKind }, undefined,
          (r: any) => ("cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined), opts),
      confirm: (title: string, message: string, opts: any) =>
        this.#dialog({ method: "confirm", title, message, timeout: opts?.timeout, blockedKind: opts?.blockedKind }, false,
          (r: any) => ("cancelled" in r && r.cancelled ? false : "confirmed" in r ? r.confirmed : false), opts),
      input: (title: string, placeholder: string, opts: any) =>
        this.#dialog({ method: "input", title, placeholder, timeout: opts?.timeout, blockedKind: opts?.blockedKind }, undefined,
          (r: any) => ("cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined), opts),
      notify: (message: string, type?: string) => fire({ method: "notify", message, notifyType: type }),
      onTerminalInput: () => () => {},
      setStatus: (key: string, text: string) => fire({ method: "setStatus", statusKey: key, statusText: text }),
      setWorkingMessage: () => {},
      setWorkingVisible: () => {},
      setWorkingIndicator: () => {},
      setHiddenThinkingLabel: () => {},
      setWidget: (key: string, content: any, options: any) => {
        if (content === undefined || Array.isArray(content)) fire({ method: "setWidget", widgetKey: key, widgetLines: content, widgetPlacement: options?.placement });
      },
      setFooter: () => {},
      setHeader: () => {},
      setTitle: (title: string) => fire({ method: "setTitle", title }),
      custom: async () => {
        fire({ method: "notify", notifyType: "warning", message: "This extension requires an interactive Pi terminal view." });
        return undefined;
      },
      pasteToEditor(text: string) { this.setEditorText(text); },
      setEditorText: (text: string) => fire({ method: "set_editor_text", text }),
      getEditorText: () => "",
      editor: (title: string, prefill?: string) =>
        this.#dialog({ method: "editor", title, prefill }, undefined,
          (r: any) => ("cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined)),
      addAutocompleteProvider: () => {},
      setEditorComponent: () => {},
      getEditorComponent: () => undefined,
      get theme() { return undefined; },
      getAllThemes: () => [],
      getTheme: () => undefined,
      setTheme: () => ({ success: false, error: "Theme switching is not supported in the GUI bridge" }),
      getToolsExpanded: () => false,
      setToolsExpanded: () => {},
    };
  }

  get toolPolicy() {
    const policy = this.#session && this.#controls.get(this.#session)?.policy;
    return policy ? { ...policy } : null;
  }

  get workerAccess() {
    return this.#session && this.#controls.get(this.#session)?.worker;
  }

  async abortWorker(id: string) {
    const session = this.#session;
    if (!session || session.sessionId !== id || !this.workerAccess) throw Error("Subagent session changed.");
    session.abortBash();
    const stopping = session.abort();
    for (const [targetId, pending] of this.#pendingUi) {
      pending.resolve({ cancelled: true });
      this.emit("ui_request", { type: "extension_ui_request", method: "cancel", targetId });
    }
    await stopping;
  }

  async setProjectPolicy(body: RpcRecord, bridges: SdkBridge[]) {
    const { projects } = await readControl();
    const session = this.#session;
    const current = session && this.#controls.get(session)?.policy?.project;
    if (!session || session.sessionId !== body.sessionId || !current?.editable || this.workerAccess)
      throw Error("Open a registered project chat to edit permissions.");
    const root = workspacePath(current.path);
    const registered = projectForSession({ cwd: session.sessionManager.getCwd() }, projects);
    if (registered?.id !== current.id || workspacePath(registered.path) !== root)
      throw Error("The project changed. Reopen this chat.");
    const affected: { bridge: SdkBridge; session: AgentSession; policy: ToolPolicy }[] = [];
    for (const bridge of bridges) {
      const active = bridge.#session;
      if (!active || !bridge.alive) continue;
      const policy = bridge.#controls.get(active)?.policy;
      const folder = projectForSession({ cwd: bridge.workerAccess?.projectCwd ?? active.sessionManager.getCwd() }, projects);
      if (workspacePath(policy?.project?.path ?? "") !== root && (!folder || workspacePath(folder.path) !== root)) continue;
      if (!policy || !active.isIdle || active.isRetrying || active.isBashRunning || active.pendingMessageCount ||
          bridge.busy || policy.planning || bridge.#disposed) {
        throw Error("Finish project work and exit plan mode before changing project permissions. Close chats with extensions disabled.");
      }
      affected.push({ bridge, session: active, policy });
    }
    if (!affected.some(item => item.bridge === this)) throw Error("This project chat changed.");
    const saved = saveProjectPolicy(current, body);
    for (const item of affected) {
      const { bridge, session: active, policy } = item;
      forgetApprovals(policy);
      policy.project = { ...saved, editable: !bridge.workerAccess };
      // Removing a cap never raises access in already open chats.
      const worker = bridge.workerAccess;
      policy.workerLimit = worker && !worker.projectCwd && saved.requireWorktree ? "readOnly" : worker?.mode;
      policy.mode = limitMode(limitMode(policy.mode, saved.limit), policy.workerLimit);
      bridge.emit("event", { type: "tool_policy_changed", sessionId: active.sessionId, toolPolicy: { ...policy } });
    }
    return this.toolPolicy;
  }

  setToolMode(mode: unknown, sessionId: unknown) {
    const session = this.#session;
    if (!session || session.sessionId !== sessionId) throw new Error("Session changed. Reopen permissions.");
    const policy = this.#controls.get(session)?.policy;
    if (!policy) throw new Error("Tool controls require extensions.");
    if (typeof mode !== "string" || !Object.hasOwn(toolModes, mode)) throw new Error("Unknown tool mode.");
    if (!session.isIdle || session.isRetrying || session.isBashRunning || this.busy || session.pendingMessageCount || policy.planning) {
      throw new Error("Wait for Pi to finish and exit plan mode before changing permissions.");
    }
    if (limitMode(mode as ToolMode, policy.project?.limit) !== mode)
      throw Error("This mode exceeds the project's permission limit.");
    const worker = this.workerAccess;
    if (worker && mode !== "readOnly" && (policy.workerLimit === "readOnly" || worker.mode === "readOnly" || mode === "default" ||
        (worker.mode === "request" && mode === "ask"))) {
      throw Error("That exceeds the permissions granted to this subagent.");
    }
    if (policy.mode !== mode) forgetApprovals(policy);
    policy.mode = mode as ToolMode;
    return { ...policy };
  }

  async #sessionControls(session: AgentSession, cmd: RpcRecord) {
    const state = this.#controls.get(session);
    if (!state || session.sessionId !== cmd.sessionId) throw new Error("Session changed. Reopen session controls.");
    const { policy, history, features, jobs, context } = state;
    const model = session.model ? session.model.provider + "/" + session.model.id : null;
    const kinds = policy && features.includes("background") ? jobs.available(session, policy) : [];
    let restoreReceipt: { restoredOnDisk: string[]; rewound: boolean } | undefined;
    switch (cmd.action) {
      case "status": break;
      case "dismissInterrupted":
        if (!session.isIdle || session.isRetrying || (history.interrupted?.started ?? null) !== cmd.started ||
            history.interruptedJobs !== cmd.jobs) throw Error("The interruption changed. Review the current chat.");
        history.dismiss();
        if (jobs.running) history.jobsChanged(jobs.running);
        this.emit("event", { type: "interruption_reviewed", sessionId: session.sessionId });
        return {};
      case "stopDelegate":
        if (!policy) throw Error("No active delegate.");
        stopDelegate(policy, String(cmd.id));
        return {};
      case "approvalHistory":
        return policy ? approvalHistory(policy) : [];
      case "approvals":
        if (!policy) return [];
        if (cmd.revoke && typeof cmd.revoke === "string") {
          const list = approvalList(policy, cmd.revoke);
          this.emit("event", { type: "tool_policy_changed", sessionId: session.sessionId, toolPolicy: { ...policy } });
          return list;
        }
        return approvalList(policy);
      case "reviewTurn": {
        const review = await history.reviewTurn(String(cmd.turn));
        const rewind = history.rewindTarget(review.turn, session.sessionManager.getLeafId());
        return { ...review, rewindLeaf: rewind?.leaf };
      }
      case "undoTurn": {
        if (!policy || policy.mode === "readOnly" || policy.planning || !session.isIdle || jobs.running ||
            session.isRetrying || session.isBashRunning || session.pendingMessageCount || this.#pendingUi.size ||
            cmd.confirm !== true || !Array.isArray(cmd.ids)) throw Error("Wait for an idle, writable chat and confirm the preview.");
        const manager = session.sessionManager;
        const nav = cmd.rewindLeaf ? history.rewindTarget(String(cmd.turn), manager.getLeafId()) : undefined;
        if (cmd.rewindLeaf && (!nav || nav.leaf !== cmd.rewindLeaf)) throw Error("The conversation changed. Review the turn again.");
        this.#restoring = true;
        let navigating = false;
        try {
          await history.undoTurn(String(cmd.turn), cmd.ids, nav ? async () => {
            if (manager.getLeafId() !== nav.leaf) throw Error("The conversation changed.");
            navigating = true;
            const result = await session.navigateTree(nav.target, { summarize: false });
            if (result.cancelled) throw Error("Pi cancelled the rewind.");
          } : undefined);
        } catch (error) {
          if (nav && navigating && manager.getLeafId() !== nav.leaf) {
            await session.navigateTree(nav.leaf, { summarize: false }).catch(() => undefined);
            if (manager.getLeafId() !== nav.leaf)
              throw Error((error as Error).message + " Check the conversation branch. Pi could not restore it.");
          }
          throw error;
        } finally {
          if (navigating) this.#statsCache = this.#branchCache = undefined;
          this.#restoring = false;
        }
        restoreReceipt = { restoredOnDisk: cmd.ids, rewound: !!nav };
        break;
      }
      case "start":
        if (!policy || !kinds.includes(cmd.kind)) throw new Error("Job unavailable.");
        if (cmd.kind === "model") this.checkBudget();
        jobs.start(session, policy, cmd.kind, cmd.input, cmd.model);
        break;
      case "openShell":
        if (!policy || !kinds.includes("bash")) throw Error("Shell unavailable.");
        jobs.start(session, policy, "bash", "Interactive shell", undefined, "shell");
        break;
      case "shellInput":
        if (!kinds.includes("bash")) throw Error("Shell unavailable.");
        jobs.input(cmd.id, cmd.line);
        break;
      case "cancel":
        jobs.cancel(cmd.id);
        break;
      case "preview":
        return history.preview(String(cmd.id));
      case "restore":
        if (!policy || policy.mode === "readOnly" || policy.planning || !session.isIdle || jobs.running) {
          throw new Error("Exit read-only mode and wait for Pi and all background jobs to finish.");
        }
        if (cmd.confirm !== true || typeof cmd.id !== "string") throw new Error("Confirm the file change first.");
        this.#restoring = true;
        try {
          const cleaned = await history.restore(cmd.id);
          restoreReceipt = { restoredOnDisk: [cmd.id], rewound: false };
          if (!cleaned) return restoreReceipt;
        } finally { this.#restoring = false; }
        break;
      default: throw new Error("Unknown session control.");
    }
    try {
      return {
        features, model, context, kinds, jobs: jobs.list(), directory: session.sessionManager.getCwd(),
        recentJobs: history.recentJobs,
        persistent: session.sessionManager.isPersisted(), changes: history.list(), checks: [...history.checks.values()].reverse(),
        notice: history.notice,
      };
    } catch (error) {
      if (restoreReceipt !== undefined) return restoreReceipt;
      throw error;
    }
  }

  #sessionStats(session: AgentSession) {
    const revision = this.#revision(session);
    const cache = this.#statsCache;
    if (cache?.revision === revision) return cache.stats;
    const manager = session.sessionManager;
    const count = manager.getEntryCount();
    const leaf = manager.getLeafId();
    const model = JSON.stringify([session.model?.provider, session.model?.id]);
    // Pi accounts for all entries, including alternate branches. Only extend the
    // previous totals if the entire append is a direct chain from its last leaf.
    const delta: any[] = [];
    let cursor = leaf;
    if (cache && cache.model === model && cache.stats.sessionId === session.sessionId) {
      while (cursor && delta.length < count - cache.count && cursor !== cache.leaf) {
        const entry = manager.getEntry(cursor);
        if (!entry || entry.type === "compaction" || entry.type === "branch_summary") break;
        delta.push(entry);
        cursor = entry.parentId;
      }
    }
    const previous = cache && delta.length > 0 && delta.length === count - cache.count &&
      cursor === cache.leaf ? cache.stats : undefined;
    const stats = previous ? { ...previous, tokens: { ...previous.tokens },
      sessionFile: session.sessionFile, contextUsage: session.getContextUsage() } : session.getSessionStats();
    let { estimated, unpriced, requests, unknownSpend } = previous?.pricing ?? { estimated: 0, unpriced: 0, requests: 0, unknownSpend: 0 };
    let total = previous?.cost ?? 0;
    let rates: Map<string, any> | undefined;
    for (const entry of (previous ? delta.reverse() : manager.getEntries()) as any[]) {
      if (previous && entry.type === "message") {
        stats.totalMessages++;
        const message = entry.message;
        if (message.role === "user") stats.userMessages++;
        if (message.role === "toolResult") stats.toolResults++;
        if (message.role === "assistant") {
          stats.assistantMessages++;
          if (Array.isArray(message.content)) stats.toolCalls += message.content.filter((part: any) => part.type === "toolCall").length;
        }
      }
      const row = entry.type === "message" ? entry.message : entry;
      const usage = row?.usage;
      if (!usage) continue;
      if (previous && (entry.type === "usage" || (entry.type === "message" && ["assistant", "toolResult"].includes(row.role)))) {
        for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
          stats.tokens[key] += usage[key] ?? 0;
          stats.tokens.total += usage[key] ?? 0;
        }
      }
      requests++;
      let priced = chatCost(usage);
      if (priced.unpriced && priced.tokens) {
        rates ??= new Map(session.modelRuntime.getAvailableSnapshot().map(item =>
          [item.provider + "\0" + item.id, item] as const));
        priced = chatCost(usage, rates.get((row.provider || entry.provider) + "\0" + (row.model || row.modelId || entry.modelId)));
      }
      total += priced.amount;
      if (priced.estimated) estimated++;
      if (priced.unpriced) {
        unpriced++;
        if (priced.tokens || (row.role === "assistant" && !["error", "aborted"].includes(row.stopReason))) unknownSpend++;
      }
    }
    const result = { ...stats, cost: total, pricing: { estimated, unpriced, requests, unknownSpend } };
    this.#statsCache = { revision, count, leaf, model, stats: result };
    return result;
  }

  #state(includePrompt = false) {
    const session = this.#session;
    if (!session) return {};
    const revision = this.#revision(session);
    if (this.#branchCache?.revision !== revision) {
      this.#branchCache = { revision, tasks: this.#readTasks(session.sessionManager), usage: session.getContextUsage() };
    }
    return {
      model: session.model,
      thinkingLevel: session.thinkingLevel,
      isStreaming: session.isStreaming,
      isSettled: session.isIdle && !session.isRetrying,
      isRetrying: session.isRetrying,
      isCompacting: session.isCompacting,
      steeringMode: session.steeringMode,
      followUpMode: session.followUpMode,
      sessionFile: session.sessionFile,
      sessionId: session.sessionId,
      persistent: session.sessionManager.isPersisted(),
      leafId: session.sessionManager.getLeafId(),
      sessionName: session.sessionName,
      autoCompactionEnabled: session.autoCompactionEnabled,
      messageCount: session.messages.length,
      pendingMessageCount: session.pendingMessageCount,
      pendingInteraction: this.#pendingUi.size > 0,
      // SDK extras the GUI displays (not part of the RPC state shape).
      ...(includePrompt ? { systemPrompt: session.systemPrompt } : {}),
      projectTrusted: session.settingsManager.isProjectTrusted(),
      trustOverride: this.#trustOverride,
      activeToolNames: session.getActiveToolNames(),
      toolPolicy: this.toolPolicy,
      isolatedCheckout: !!this.workerAccess?.projectCwd,
      tasks: this.#branchCache.tasks,
      interruptedTurn: this.#controls.get(session)?.history.interrupted,
      interruptedJobs: this.#controls.get(session)?.history.interruptedJobs ?? 0,
      backgroundJobs: this.#controls.get(session)?.jobs.running ?? 0,
      sessionFeatures: this.#controls.get(session)?.features ?? [],
      contextUsage: this.#branchCache.usage,
    };
  }

  /** Send a command and wait for its result, mirroring the RPC command surface. */
  async send<T = any>(cmd: RpcRecord, timeoutMs = 120_000): Promise<T> {
    if (this.#disposed) throw new Error("pi session is not running");
    await this.protocolReady;
    if (this.#disposed || !this.#session) throw new Error("pi session is not running");
    if (cmd.expectedSession && cmd.expectedSession !== this.#session.sessionId) {
      throw Error("This action belongs to a different chat.");
    }
    if (cmd.expectedLeaf !== undefined && cmd.expectedLeaf !== this.#session.sessionManager.getLeafId()) {
      throw Error("The conversation changed. Review the current branch before sending.");
    }
    // A timeout cannot cancel an SDK mutation. Await its actual admission/result.
    if (!cmd.type?.startsWith("get_")) timeoutMs = 0;
    const work = this.#handle(cmd);
    if (!timeoutMs) return work as Promise<T>;
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout: ${cmd.type}`)), timeoutMs);
    });
    try {
      return await Promise.race([work, timeout]) as T;
    } finally {
      clearTimeout(timer!);
    }
  }

  async #handle(cmd: RpcRecord): Promise<any> {
    const session = this.#session!;
    const runtime = this.#runtime!;
    this.lastActivity = Date.now();
    if (["prompt", "steer", "follow_up", "compact"].includes(cmd.type)) {
      const exitPlan = cmd.type === "prompt" && cmd.message === "/plan" && this.toolPolicy?.planning;
      if (!exitPlan) this.checkBudget();
    }
    if (this.#restoring && !cmd.type?.startsWith("get_")) throw new Error("A file restore is in progress.");
    const checkQueue = () => {
      const history = this.#controls.get(session)?.history;
      if (cmd.queuedDraft && (history?.interrupted || history?.interruptedJobs))
        throw Error("Review the interrupted work in this chat before resuming the queue.");
      if (cmd.queuedDraft && (this.toolPolicy?.proposal || this.#pendingUi.size))
        throw Error("Resolve the pending request before resuming the queue.");
    };
    switch (cmd.type) {
      case "session_controls":
        return this.#sessionControls(session, cmd);
      case "prompt": {
        checkQueue();
        let prompt = cmd.message;
        const slash = /^\/([^\s/]+)/.exec(String(cmd.message || ""))?.[1];
        if (slash) {
          const resolved = resolveSlash(prompt, session);
          prompt = resolved.message;
          if (cmd.planReviewId !== undefined && (!this.toolPolicy?.planning ||
              (this.toolPolicy.proposal?.id ?? null) !== cmd.planReviewId ||
              slash !== "plan" || !resolved.registered))
            throw Error("The plan changed. Review the current proposal.");
          if (!resolved.registered) {
            const confirmed = await this.#dialog({
              method: "confirm", title: "Send as plain text?",
              message: `/${slash.slice(0, 80)} is not registered in this chat. Sending it as text may start a billable model request.`,
            }, false, response => !response.cancelled && response.confirmed === true);
            if (!confirmed) throw Error("Message kept for editing. No model request was sent.");
          }
          if (session !== this.#session || (cmd.expectedSession && session.sessionId !== cmd.expectedSession)) {
            throw Error("Chat changed. Check the original conversation.");
          }
        }
        // Apply an explicit composer effort in the same admission as the prompt,
        // after routing/model selection and before the SDK captures the turn options.
        // Pi's regular setter still owns persistence and extension events.
        checkQueue();
        if (cmd.thinkingLevel !== undefined) {
          if (slash || cmd.queuedDraft || cmd.streamingBehavior ||
              !session.getAvailableThinkingLevels().includes(cmd.thinkingLevel)) {
            throw Error("The selected thinking level isn’t available. Review the draft and select it again.");
          }
          if (!session.isIdle || session.isRetrying) throw Error("Pi is busy. Review the draft before sending.");
          session.setThinkingLevel(cmd.thinkingLevel);
        }
        // Respond after preflight admission, not after the run finishes (RPC parity).
        return await new Promise((resolve, reject) => {
          let preflight = false;
          const release = reserveAgentRun(this);
          void session.prompt(prompt, {
            images: cmd.images,
            streamingBehavior: cmd.streamingBehavior,
            source: "rpc",
            preflightResult: (disposition: any) => { preflight = true; resolve({ disposition }); },
          }).then(() => { if (!preflight) resolve({ disposition: "handled" }); }).catch((error: any) => {
            if (!preflight) reject(new Error(error?.message ?? String(error)));
            else if (session === this.#session) {
              const history = this.#controls.get(session)?.history;
              if (session.isIdle && !session.isRetrying) {
                history?.markInterrupted();
                this.#live = null;
                this.#liveTools.clear();
                this.#statsCache = this.#branchCache = undefined;
              }
              this.emit("event", { type: "turn_interrupted", sessionId: session.sessionId,
                settled: session.isIdle && !session.isRetrying, interruptedTurn: history?.interrupted });
              this.#note("error", "Turn interrupted. " + (error?.message ?? String(error)));
            }
          }).finally(release);
        });
      }
      case "steer":
        checkQueue();
        return { disposition: await session.steer(resolveSlash(cmd.message, session).message, cmd.images, { source: "rpc" }) };
      case "follow_up":
        return { disposition: await session.followUp(resolveSlash(cmd.message, session).message, cmd.images, { source: "rpc" }) };
      case "abort":
        await session.abort();
        return {};
      case "get_pending_input":
      case "discard_pending_input": {
        if (cmd.expectedSession !== session.sessionId || !session.isIdle || session.isRetrying || !session.pendingMessageCount)
          throw Error("The pending input changed or is no longer available.");
        const steering = [...session.getSteeringMessages()];
        const followUp = [...session.getFollowUpMessages()];
        const version = createHash("sha256").update(JSON.stringify([steering, followUp])).digest("hex");
        if (cmd.type === "get_pending_input") return { version, steering, followUp };
        if (cmd.version !== version) throw Error("The pending input changed or is no longer available.");
        session.clearQueue();
        return {};
      }
      case "clear_queue":
        return session.clearQueue();
      case "new_session": {
        const result = await runtime.newSession(cmd.parentSession ? { parentSession: cmd.parentSession } : undefined);
        this.sessionId = session.sessionId ?? null;
        return result;
      }
      case "get_state":
        return this.#state(!cmd.light);
      case "set_model": {
        const model = session.modelRuntime.getAvailableSnapshot().find((m: any) => m.provider === cmd.provider && m.id === cmd.modelId);
        if (!model) throw new Error(`Model not found: ${cmd.provider}/${cmd.modelId}`);
        await session.setModel(model);
        return model;
      }
      case "cycle_model":
        return (await session.cycleModel()) ?? null;
      case "get_available_models":
        return { models: session.modelRuntime.getAvailableSnapshot() };
      case "set_thinking_level":
        session.setThinkingLevel(cmd.level);
        return {};
      case "cycle_thinking_level": {
        const level = session.cycleThinkingLevel();
        return level ? { level } : null;
      }
      case "get_available_thinking_levels":
        return { levels: session.getAvailableThinkingLevels() };
      case "set_steering_mode":
        session.setSteeringMode(cmd.mode);
        return {};
      case "set_follow_up_mode":
        session.setFollowUpMode(cmd.mode);
        return {};
      case "compact":
        return await session.compact(cmd.customInstructions);
      case "set_auto_compaction":
        session.setAutoCompactionEnabled(cmd.enabled);
        return {};
      case "set_auto_retry":
        session.setAutoRetryEnabled(cmd.enabled);
        return {};
      case "abort_retry":
        session.abortRetry();
        return {};
      case "bash": {
        if (this.toolPolicy?.project?.sandboxShell) throw Error("Direct host commands are disabled in isolated projects.");
        if (this.toolPolicy?.project?.blockedTools.includes("bash")) throw Error("Bash is disabled in Project limits.");
        if (this.toolPolicy?.mode === "readOnly" || this.toolPolicy?.planning)
          throw Error("Shell commands are disabled in read-only and plan modes.");
        const release = reserveAgentRun(this);
        try {
          const eventResult = await session.extensionRunner.emitUserBash({
            type: "user_bash",
            command: cmd.command,
            excludeFromContext: cmd.excludeFromContext ?? false,
            cwd: session.sessionManager.getCwd(),
          });
          if (eventResult?.result) {
            session.recordBashResult(cmd.command, eventResult.result, { excludeFromContext: cmd.excludeFromContext });
            return eventResult.result;
          }
          return await session.executeBash(cmd.command, undefined, {
            excludeFromContext: cmd.excludeFromContext,
            id: cmd.id,
            operations: eventResult?.operations,
          });
        } finally { release(); }
      }
      case "abort_bash":
        session.abortBash();
        return {};
      case "get_session_stats":
        return this.#sessionStats(session);
      case "export_html":
        return { path: await session.exportToHtml(cmd.outputPath) };
      case "switch_session": {
        const result = await runtime.switchSession(cmd.sessionPath);
        this.sessionId = this.#session?.sessionId ?? null;
        return result;
      }
      case "fork": {
        const result = await runtime.fork(cmd.entryId);
        this.sessionId = this.#session?.sessionId ?? null;
        return { text: result.selectedText, cancelled: result.cancelled };
      }
      case "clone": {
        const leafId = session.sessionManager.getLeafId();
        if (!leafId) throw new Error("Cannot clone session: no current entry selected");
        const result = await runtime.fork(leafId, { position: "at" });
        this.sessionId = this.#session?.sessionId ?? null;
        return { cancelled: result.cancelled };
      }
      case "get_fork_messages":
        return { messages: session.getUserMessagesForForking() };
      case "get_entries": {
        const manager = session.sessionManager;
        let entries = manager.getEntries();
        // Linear histories only need IDs for restore. Branched histories also
        // need the alternate messages for the version picker.
        if (cmd.transcriptIndex) {
          const parents = new Set();
          const branched = entries.some(entry => {
            if (entry.type !== "message" || entry.message.role !== "user") return false;
            if (parents.has(entry.parentId)) return true;
            parents.add(entry.parentId);
            return false;
          });
          if (!branched) return {
            leafId: manager.getLeafId(),
            entries: entries.flatMap(entry => entry.type === "message"
              ? [{ type: entry.type, id: entry.id, parentId: entry.parentId,
                  message: { role: entry.message.role, timestamp: entry.message.timestamp } }]
              : []),
          };
        }
        if (cmd.since !== undefined) {
          const index = entries.findIndex((entry: any) => entry.id === cmd.since);
          if (index === -1) throw new Error(`Entry not found: ${cmd.since}`);
          entries = entries.slice(index + 1);
        }
        return { entries, leafId: manager.getLeafId() };
      }
      case "get_tree":
        return { tree: session.sessionManager.getTree(), leafId: session.sessionManager.getLeafId() };
      case "get_last_assistant_text":
        return { text: session.getLastAssistantText() };
      case "set_session_name": {
        const name = String(cmd.name ?? "").trim();
        if (!name) throw new Error("Session name cannot be empty");
        session.setSessionName(name);
        return {};
      }
      case "get_messages":
        return { messages: session.messages };
      case "mcp_action": {
        if (this.workerAccess || cmd.expectedSession !== session.sessionId)
          throw Error("Open a regular chat before managing MCP connections.");
        const result = await mcpAction(session, cmd.action, cmd.server);
        if (session !== this.#session) throw Error("The chat changed. Refresh MCP status.");
        return result;
      }
      case "get_mcp_status": {
        const runner = session.extensionRunner;
        const command = runner.getCommand("mcp");
        // Only query Pi's own status handler. Never dispatch a prompt or execute
        // a similarly named third-party command when the built-in is disabled.
        if (command?.sourceInfo.path !== "builtin:mcp") throw Error("Built-in MCP status unavailable.");
        const ctx = runner.createCommandContext();
        let report = "";
        await command.handler("", { ...ctx, mode: "rpc", ui: { ...ctx.ui, notify: text => { report = text; } } });
        if (!report || session !== this.#session) throw Error("Session changed or MCP status unavailable.");
        const servers: Record<string, { status: string; detail: string }> = Object.create(null);
        for (const line of report.split("\n")) {
          const match = /^([A-Za-z0-9_-]+): (.+?) \(([^()]+)\)$/.exec(line);
          if (!match) continue;
          servers[match[1]] = { status: match[2].split(",")[0], detail: match[2] + " · " + match[3] };
        }
        if (!Object.keys(servers).length && !report.startsWith("No MCP servers")) throw Error("Could not read MCP status.");
        return { servers };
      }
      case "get_providers":
        return { providers: providerStatuses(session.modelRuntime) };
      case "refresh_models": {
        await session.modelRuntime.refresh({ signal: AbortSignal.timeout(15_000) });
        this.#statsCache = this.#branchCache = undefined;
        return {};
      }
      case "navigate_tree": {
        // SDK tree navigation (same capability the pi TUI /tree uses); stays in this session file.
        const entryId = String(cmd.entryId ?? "");
        if (!entryId) throw new Error("navigate_tree requires entryId");
        if (cmd.summarize) this.checkBudget();
        return await session.navigateTree(entryId, {
          summarize: !!cmd.summarize,
          customInstructions: typeof cmd.customInstructions === "string" && cmd.customInstructions ? cmd.customInstructions : undefined,
          label: typeof cmd.label === "string" && cmd.label ? cmd.label : undefined,
        });
      }
      case "set_label": {
        const entryId = String(cmd.entryId ?? "");
        if (!entryId) throw new Error("set_label requires entryId");
        const label = typeof cmd.label === "string" && cmd.label.trim() ? cmd.label.trim() : undefined;
        session.sessionManager.appendLabelChange(entryId, label);
        return {};
      }
      case "get_commands": return { commands: sessionCommands(session) };
      case "get_session_preferences": {
        const settings = session.settingsManager;
        const global = settings.getGlobalSettings();
        const project = settings.isProjectTrusted() ? settings.getProjectSettings() : {};
        const effective = settings.getSettings();
        // Keep extension payloads and private provider data out of this view.
        const keys = ["defaultModel", "defaultProvider", "defaultThinkingLevel", "steeringMode",
          "followUpMode", "compaction.enabled", "retry.enabled", "enableSkillCommands"];
        const value = (obj: any, key: string) => key.split(".").reduce((v, part) => v?.[part], obj);
        const live: Record<string, unknown> = {
          defaultModel: session.model?.id, defaultProvider: session.model?.provider,
          defaultThinkingLevel: session.thinkingLevel, steeringMode: session.steeringMode,
          followUpMode: session.followUpMode, "compaction.enabled": session.autoCompactionEnabled,
        };
        return keys.map(key => ({ key, global: value(global, key), project: value(project, key),
          current: live[key] ?? value(effective, key) }));
      }
      case "get_context_catalog": {
        // Authoritative loaded context from the live session's resource loader.
        const loader = session.resourceLoader;
        const prompts = loader.getPrompts();
        return {
          skills: loader.getSkills().skills.map(skill => ({
            name: skill.name, description: skill.description, filePath: skill.filePath,
            source: skill.sourceInfo.origin === "package" ? "package" : skill.sourceInfo.scope,
            packageSource: skill.sourceInfo.origin === "package" && skill.sourceInfo.source?.startsWith("npm:")
              ? skill.sourceInfo.source : undefined,
          })),
          agentsFiles: loader.getAgentsFiles().agentsFiles.map(file => ({ path: file.path, name: path.basename(file.path), bytes: Buffer.byteLength(file.content) })),
          systemPromptSource: loader.getSystemPromptSource()?.path ?? null,
          appendSystemPromptSources: loader.getAppendSystemPromptSources().map(source => source.path),
          promptTemplates: prompts.prompts.map(template => ({ name: template.name, description: template.description, argumentHint: template.argumentHint, filePath: template.filePath, scope: template.sourceInfo.scope, origin: template.sourceInfo.origin, source: template.sourceInfo.source })),
          diagnostics: prompts.diagnostics,
        };
      }
      default:
        throw Object.assign(new Error(`Unknown command: ${cmd.type}`), { code: "unknown_command" });
    }
  }

  /** Fire-and-forget write (extension_ui_response). */
  write(rec: RpcRecord) {
    if (rec?.type !== "extension_ui_response") return;
    const pending = this.#pendingUi.get(String(rec.id));
    if (pending) {
      this.#pendingUi.delete(String(rec.id));
      pending.resolve(rec);
    }
  }

  async stop(_graceMs = 4000) {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#session) {
      this.#controls.get(this.#session)?.jobs.stop();
      this.#controls.get(this.#session)?.history.release();
    }
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    for (const [, pending] of this.#pendingUi) pending.resolve({ cancelled: true });
    this.#pendingUi.clear();
    try {
      await this.#runtime?.dispose();
    } catch (error) {
      this.#note("warning", "Pi dispose failed: " + (error instanceof Error ? error.message : String(error)));
    }
    this.#runtime = null;
    this.#session = null;
    this.emit("exit", { code: 0, signal: null });
  }
}
