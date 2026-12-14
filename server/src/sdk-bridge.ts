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
import { calculateCost } from "@earendil-works/pi-ai";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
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
} from "@earendil-works/pi-coding-agent";
import { toolModes, type ToolMode, type ToolPolicy } from "../../shared/permissions.ts";
import { branchTasks } from "./tasks.ts";
import { BackgroundJobs } from "./background.ts";
import { FileHistory } from "./file-history.ts";
import type { Feature } from "../../shared/presets.ts";
import { createModelRuntime, providerStatuses } from "./providers.ts";
import { customSessionDir } from "./sessions.ts";
import { readControl } from "./control.ts";
import { stopDelegate, approvalList, forgetApprovals, packagePaths, workspaceTools } from "./presets.ts";
import { freebuffQuestionTools, type DesktopDialog } from "./questions.ts";
import { freebuffWorkspaceTools } from "./freebuff-tools.ts";

export type RpcRecord = Record<string, any>;

export interface SdkBridgeOptions {
  cwd: string;
  structuredQuestions?: boolean;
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
    jobs: BackgroundJobs; context: { removed: number; reduced: number };
  }>();
  #live: any = null;
  #liveTools = new Map<string, any>();
  #statsCache?: {
    revision: string; count: number; leaf: string | null; model: string;
    stats: ReturnType<AgentSession["getSessionStats"]> & {
      pricing: { estimated: number; unpriced: number; requests: number };
    };
  };
  #branchCache?: { revision: string; tasks: ReturnType<typeof branchTasks>; usage: ReturnType<AgentSession["getContextUsage"]> };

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

  get stderrTail(): string {
    return this.#diagnostics.slice(-8000);
  }

  get session(): AgentSession | null {
    return this.#session;
  }

  start(opts: SdkBridgeOptions) {
    if (this.#runtime || this.#disposed) throw new Error("already started");
    this.#options = parseSdkLaunchArgs(opts.args ?? []);
    this.#trustOverride = this.#options.approve;
    this.protocolReady = this.#init(opts.structuredQuestions === true).catch(error => {
      this.#note("error", "Pi startup failed: " + (error instanceof Error ? error.message : String(error)));
      this.emit("event", { type: "bridge_error", message: String(error instanceof Error ? error.message : error) });
      this.emit("exit", { code: 1, signal: null });
    });
    return this;
  }

  async #init(structuredQuestions: boolean) {
    const o = this.#options;
    const agentDir = getAgentDir();
    this.#trustStore = new ProjectTrustStore(agentDir);
    const sessionDir = o.sessionDir ?? customSessionDir();
    const sessionManager = o.noSession
      ? SessionManager.inMemory(this.cwd)
      : SessionManager.create(this.cwd, sessionDir);
    if (o.name) sessionManager.appendSessionInfo(o.name);

    const createRuntime = async ({ cwd, agentDir: runtimeAgentDir, sessionManager: manager, sessionStartEvent }: any) => {
      const hasTrustResources = hasTrustRequiringProjectResources(cwd);
      // Pi returns null for an undecided project. Launch flags apply to this run only.
      const decision = this.#trustOverride ?? this.#trustByCwd.get(cwd) ?? this.#trustStore!.get(cwd);
      const shouldResolve = decision === null && hasTrustResources;
      const projectTrusted = decision ?? !hasTrustResources;
      const settingsManager = SettingsManager.create(cwd, runtimeAgentDir, { projectTrusted });
      const features = o.noExtensions ? [] : (await readControl()).features ?? [];
      const policy: ToolPolicy = { mode: features.includes("approvals") ? "ask" : "default", planning: false };
      const history = new FileHistory(runtimeAgentDir, cwd, manager.getSessionId(), manager.isPersisted() && features.includes("history"));
      if (manager.isPersisted()) history.recover();
      const context = { removed: 0, reduced: 0 };
      const { additionalExtensionPaths, desktopQuestions } = packagePaths(features, settingsManager, o, structuredQuestions);
      const desktopDialog: DesktopDialog = (payload, signal) =>
        this.#dialog(payload, { cancelled: true }, response => response, { signal });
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
            { name: "codemode", factory: createCodemodeExtension(), replaceable: true, builtin: true },
            { name: "tool-search", factory: createToolSearchExtension(), replaceable: true, builtin: true },
            { name: "mcp", factory: createMcpExtension(), replaceable: true, builtin: true },
            ...(o.noExtensions ? [] : [{
              name: "workspace",
              factory: workspaceTools(features, policy, history, context, settingsManager, additionalExtensionPaths,
                desktopQuestions, desktopDialog, () => {
                  const active = this.#session;
                  const controls = active && this.#controls.get(active);
                  if (!active || !controls || controls.policy !== policy || !active.settingsManager.isProjectTrusted())
                    throw Error("Background jobs require the active trusted chat.");
                  return { session: active, jobs: controls.jobs };
                }),
            }]),
          ],
          noExtensions: o.noExtensions,
          disabledBuiltinExtensions: o.noMcp ? ["mcp"] : undefined,
          noSkills: o.noSkills,
          noPromptTemplates: o.noPromptTemplates,
          noThemes: o.noThemes,
          noContextFiles: o.noContextFiles,
          systemPrompt: o.systemPrompt,
          appendSystemPrompt: o.appendSystemPrompt,
        },
      });
      const { modelRuntime, resourceLoader } = services;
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
      const created = await createAgentSessionFromServices({
        services,
        customTools: o.noTools || o.noExtensions ? [] : [
          ...(structuredQuestions ? freebuffQuestionTools(resourceLoader.getExtensions().extensions, desktopDialog) : []),
          ...(o.noBuiltinTools ? [] : freebuffWorkspaceTools(resourceLoader.getExtensions().extensions, settingsManager)),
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
      const jobs = new BackgroundJobs(() => {
        if (this.#session === created.session && !this.#disposed) {
          if (manager.isPersisted()) history.jobsChanged(jobs.running);
          this.emit("event", { type: "background_jobs", sessionId: created.session.sessionId, count: jobs.running });
        }
      });
      this.#controls.set(created.session, { features, policy: o.noExtensions ? null : policy, history, jobs, context });
      if (features.includes("checkpoints")) this.#addCheckpoints(created.session);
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
        if (!this.#disposed) this.emit("event", { type: "models_changed" });
      }).catch(() => {});
    }
    this.ready = { type: "ready", state: this.#state() };
    this.sessionId = this.#session?.sessionId ?? null;
    this.emit("ready", this.ready);
  }

  #addCheckpoints(session: AgentSession) {
    // Keep Pi's boundary hooks. An aborted signal alone can still reach the next provider call.
    const finish = session.agent.finishTurn;
    let rounds = 0;
    session.subscribe(event => {
      if (event.type === "agent_start") rounds = 0;
    });
    session.agent.finishTurn = async (turn, signal) => {
      const decision = (await finish?.(turn, signal)) || undefined;
      if (signal?.aborted) return { action: "end" };
      if (decision?.action === "end" || !turn.toolResults.length || ++rounds % 12 !== 0) return decision;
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
    this.#statsCache = this.#branchCache = undefined;
    this.#live = null;
    this.#liveTools.clear();
    // Subscribe before binding so session_start extension events reach the client.
    this.#unsubscribe = session.subscribe((event: any) => {
      this.lastActivity = Date.now();
      if (event.type === "agent_start" || event.type === "agent_settled" || event.type === "tool_execution_end") {
        this.#controls.get(session)?.history.track(event, session.sessionManager.isPersisted());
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

  setToolMode(mode: unknown, sessionId: unknown) {
    const session = this.#session;
    if (!session || session.sessionId !== sessionId) throw new Error("Session changed. Reopen permissions.");
    const policy = this.#controls.get(session)?.policy;
    if (!policy) throw new Error("Tool controls require extensions.");
    if (typeof mode !== "string" || !Object.hasOwn(toolModes, mode)) throw new Error("Unknown tool mode.");
    if (session.isStreaming || session.isCompacting || session.pendingMessageCount || policy.planning) {
      throw new Error("Wait for Pi to finish and exit plan mode before changing permissions.");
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
    switch (cmd.action) {
      case "status": break;
      case "dismissInterrupted":
        history.dismiss();
        if (jobs.running) history.jobsChanged(jobs.running);
        return {};
      case "stopDelegate":
        if (!policy) throw Error("No active delegate.");
        stopDelegate(policy, String(cmd.id));
        return {};
      case "approvals":
        if (!policy) return [];
        if (cmd.revoke && typeof cmd.revoke === "string") {
          const list = approvalList(policy, cmd.revoke);
          this.emit("event", { type: "tool_policy_changed", sessionId: session.sessionId, toolPolicy: { ...policy } });
          return list;
        }
        return approvalList(policy);
      case "reviewTurn":
        return history.reviewTurn(String(cmd.turn));
      case "undoTurn":
        if (!policy || policy.mode === "readOnly" || policy.planning || !session.isIdle || jobs.running ||
            cmd.confirm !== true || !Array.isArray(cmd.ids)) throw Error("Wait for an idle, writable chat and confirm the preview.");
        this.#restoring = true;
        try { await history.undoTurn(String(cmd.turn), cmd.ids); } finally { this.#restoring = false; }
        break;
      case "start":
        if (!policy || !kinds.includes(cmd.kind)) throw new Error("Job unavailable.");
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
        try { await history.restore(cmd.id); } finally { this.#restoring = false; }
        break;
      default: throw new Error("Unknown session control.");
    }
    return {
      features, model, context, kinds, jobs: jobs.list(), directory: session.sessionManager.getCwd(),
      persistent: session.sessionManager.isPersisted(), changes: history.list(), checks: [...history.checks.values()].reverse(),
      notice: history.notice,
    };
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
    let { estimated, unpriced, requests } = previous?.pricing ?? { estimated: 0, unpriced: 0, requests: 0 };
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
      const amount = typeof usage.cost === "number" ? usage.cost : usage.cost?.total;
      if (Number.isFinite(amount) && usage.cost?.totalFromProvider === true) {
        total += amount;
        continue;
      }
      // Pi computes cost from rates when the provider did not send a bill.
      let value = Number.isFinite(amount) ? amount : 0;
      if (!value) rates ??= new Map(session.modelRuntime.getAvailableSnapshot().map(item =>
        [item.provider + "/" + item.id, item] as const));
      const rate = rates?.get(row.provider + "/" + (row.model || row.modelId));
      if (!value && rate?.cost) {
        try { value = calculateCost(rate, { ...usage, cost: {} }).total; } catch { value = 0; }
      }
      if (Number.isFinite(value) && value > 0) {
        estimated++;
        total += value;
      } else unpriced++;
    }
    const result = { ...stats, cost: total, pricing: { estimated, unpriced, requests } };
    this.#statsCache = { revision, count, leaf, model, stats: result };
    return result;
  }

  #state(includePrompt = false) {
    const session = this.#session;
    if (!session) return {};
    const revision = this.#revision(session);
    if (this.#branchCache?.revision !== revision) {
      this.#branchCache = { revision, tasks: branchTasks(session.sessionManager.getBranch()), usage: session.getContextUsage() };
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
    if (this.#restoring && !cmd.type?.startsWith("get_")) throw new Error("A file restore is in progress.");
    const checkQueue = () => {
      if (cmd.queuedDraft && (this.toolPolicy?.proposal || this.#pendingUi.size))
        throw Error("Resolve the pending request before resuming the queue.");
    };
    switch (cmd.type) {
      case "session_controls":
        return this.#sessionControls(session, cmd);
      case "prompt": {
        checkQueue();
        const slash = /^\/([^\s/]+)/.exec(String(cmd.message || ""))?.[1];
        if (slash) {
          const catalog = await this.#handle({ type: "get_commands" });
          if (cmd.planReviewId !== undefined && (!this.toolPolicy?.planning ||
              (this.toolPolicy.proposal?.id ?? null) !== cmd.planReviewId ||
              !catalog.commands.some((command: any) => command.name === "plan")))
            throw Error("The plan changed. Review the current proposal.");
          if (!catalog.commands.some((command: any) => command.name === slash)) {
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
        // Respond after preflight admission, not after the run finishes (RPC parity).
        checkQueue();
        return await new Promise((resolve, reject) => {
          let preflight = false;
          void session.prompt(cmd.message, {
            images: cmd.images,
            streamingBehavior: cmd.streamingBehavior,
            source: "rpc",
            preflightResult: (disposition: any) => { preflight = true; resolve({ disposition }); },
          }).then(() => { if (!preflight) resolve({ disposition: "handled" }); }).catch((error: any) => {
            if (!preflight) reject(new Error(error?.message ?? String(error)));
            else if (session === this.#session) this.#note("error", "Turn interrupted. " + (error?.message ?? String(error)));
          });
        });
      }
      case "steer":
        checkQueue();
        return { disposition: await session.steer(cmd.message, cmd.images, { source: "rpc" }) };
      case "follow_up":
        return { disposition: await session.followUp(cmd.message, cmd.images, { source: "rpc" }) };
      case "abort":
        await session.abort();
        return {};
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
      case "get_commands": {
        const commands: any[] = [];
        for (const command of session.extensionRunner.getRegisteredCommands()) {
          commands.push({ name: command.invocationName, description: command.description, source: "extension", sourceInfo: command.sourceInfo });
        }
        for (const template of session.promptTemplates) {
          commands.push({ name: template.name, description: template.description, source: "prompt", sourceInfo: template.sourceInfo });
        }
        if (session.settingsManager.getSettings().enableSkillCommands !== false) for (const skill of session.resourceLoader.getSkills().skills) {
          commands.push({ name: `skill:${skill.name}`, description: skill.description, source: "skill", sourceInfo: skill.sourceInfo });
        }
        return { commands };
      }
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
