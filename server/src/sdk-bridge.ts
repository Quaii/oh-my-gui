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
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  createAgentSessionRuntime,
  createAgentSessionServices,
  createAgentSessionFromServices,
  SettingsManager,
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

export type RpcRecord = Record<string, any>;

export interface SdkBridgeOptions {
  cwd: string;
  /** Pi CLI-style launch flags, parsed by parseSdkLaunchArgs. */
  args?: string[];
}

export interface SdkLaunchOptions {
  noSession?: boolean;
  model?: string;
  provider?: string;
  thinking?: string;
  name?: string;
  tools?: string[];
  excludeTools?: string[];
  noTools?: boolean;
  noBuiltinTools?: boolean;
  noExtensions?: boolean;
  noSkills?: boolean;
  noPromptTemplates?: boolean;
  noThemes?: boolean;
  noContextFiles?: boolean;
  noMcp?: boolean;
  /** true = --approve, false = --no-approve, undefined = stored/default trust. */
  approve?: boolean;
  systemPrompt?: string;
  appendSystemPrompt?: string[];
  sessionDir?: string;
  offline?: boolean;
}

const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const VALUE_FLAGS = new Map<string, string>([
  ["--model", "model"], ["--provider", "provider"], ["--thinking", "thinking"],
  ["--name", "name"], ["-n", "name"], ["--tools", "tools"], ["-t", "tools"],
  ["--exclude-tools", "excludeTools"], ["-xt", "excludeTools"],
  ["--system-prompt", "systemPrompt"], ["--session-dir", "sessionDir"],
]);
const BOOL_FLAGS = new Map<string, string>([
  ["--no-session", "noSession"], ["--no-tools", "noTools"], ["-nt", "noTools"],
  ["--no-builtin-tools", "noBuiltinTools"], ["-nbt", "noBuiltinTools"],
  ["--no-extensions", "noExtensions"], ["-ne", "noExtensions"],
  ["--no-skills", "noSkills"], ["-ns", "noSkills"],
  ["--no-prompt-templates", "noPromptTemplates"], ["-np", "noPromptTemplates"],
  ["--no-themes", "noThemes"], ["--no-context-files", "noContextFiles"], ["-nc", "noContextFiles"],
  ["--no-mcp", "noMcp"], ["--offline", "offline"],
]);

/** Parse the Pi launch flags the GUI bridge supports. Unknown flags fail explicitly. */
export function parseSdkLaunchArgs(args: string[]): SdkLaunchOptions {
  const options: SdkLaunchOptions = {};
  const append: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = arg.indexOf("=");
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const inlineValue = eq === -1 ? undefined : arg.slice(eq + 1);
    if (flag === "--approve" || flag === "-a") { options.approve = true; continue; }
    if (flag === "--no-approve" || flag === "-na") { options.approve = false; continue; }
    if (flag === "--append-system-prompt") {
      const value = inlineValue ?? args[++i];
      if (value === undefined) throw new Error("--append-system-prompt requires a value");
      append.push(value);
      continue;
    }
    const valueKey = VALUE_FLAGS.get(flag);
    if (valueKey) {
      const value = inlineValue ?? args[++i];
      if (value === undefined) throw new Error(`${flag} requires a value`);
      if (valueKey === "tools" || valueKey === "excludeTools") {
        (options[valueKey] ??= []).push(...value.split(",").map(part => part.trim()).filter(Boolean));
      } else {
        (options as any)[valueKey] = value;
      }
      continue;
    }
    const boolKey = BOOL_FLAGS.get(flag);
    if (boolKey) { (options as any)[boolKey] = true; continue; }
    throw new Error(`The SDK bridge does not support the launch flag ${flag}. Remove it from Launch flags.`);
  }
  if (append.length) options.appendSystemPrompt = append;
  if (options.thinking && !THINKING_LEVELS.has(options.thinking)) throw new Error(`Unknown thinking level: ${options.thinking}`);
  return options;
}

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
    this.protocolReady = this.#init().catch(error => {
      this.#note("error", "Pi startup failed: " + (error instanceof Error ? error.message : String(error)));
      this.emit("event", { type: "bridge_error", message: String(error instanceof Error ? error.message : error) });
      this.emit("exit", { code: 1, signal: null });
    });
    return this;
  }

  async #init() {
    const o = this.#options;
    const agentDir = getAgentDir();
    this.#trustStore = new ProjectTrustStore(agentDir);
    const startupSettings = SettingsManager.create(this.cwd, agentDir, { projectTrusted: false });
    const sessionDir = o.sessionDir ?? process.env.PI_CODING_AGENT_SESSION_DIR ?? startupSettings.getSessionDir();
    const sessionManager = o.noSession
      ? SessionManager.inMemory(this.cwd)
      : SessionManager.create(this.cwd, sessionDir);
    if (o.name) sessionManager.appendSessionInfo(o.name);

    const createRuntime = async ({ cwd, agentDir: runtimeAgentDir, sessionManager: manager, sessionStartEvent }: any) => {
      const hasTrustResources = hasTrustRequiringProjectResources(cwd);
      const cached = this.#trustByCwd.get(cwd);
      const stored = this.#trustStore!.get(cwd);
      const shouldResolve = this.#trustOverride === undefined && cached === undefined && stored === undefined && hasTrustResources;
      const projectTrusted = shouldResolve ? false : (cached ?? stored ?? this.#trustOverride ?? !hasTrustResources);
      const settingsManager = SettingsManager.create(cwd, runtimeAgentDir, { projectTrusted });
      const services = await createAgentSessionServices({
        cwd,
        agentDir: runtimeAgentDir,
        settingsManager,
        modelRuntimeSignal: AbortSignal.timeout(15_000),
        resourceLoaderReloadOptions: shouldResolve ? {
          resolveProjectTrust: async () => {
            const trusted = await this.#askTrust(cwd, settingsManager);
            this.#trustByCwd.set(cwd, trusted);
            this.#trustStore!.set(cwd, trusted);
            return trusted;
          },
        } : undefined,
        resourceLoaderOptions: {
          // SDK sessions do not load the CLI built-ins automatically.
          extensionFactories: [
            { name: "codemode", factory: createCodemodeExtension(), replaceable: true, builtin: true },
            { name: "tool-search", factory: createToolSearchExtension(), replaceable: true, builtin: true },
            { name: "mcp", factory: createMcpExtension(), replaceable: true, builtin: true },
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
        sessionManager: manager,
        sessionStartEvent,
        model,
        thinkingLevel: thinking as any,
        scopedModels,
        tools: o.tools,
        excludeTools: o.excludeTools,
        noTools: o.noTools ? "all" : o.noBuiltinTools ? "builtin" : undefined,
      });
      if (created.modelFallbackMessage && created.session.model) diagnostics.push({ type: "warning", message: created.modelFallbackMessage });
      return { ...created, services, diagnostics };
    };

    this.#runtime = await createAgentSessionRuntime(createRuntime, { cwd: this.cwd, agentDir, sessionManager });
    this.#runtime.setRebindSession(async () => { await this.#rebind(); });
    await this.#rebind();
    if (!o.offline && !process.env.PI_OFFLINE) {
      void this.#runtime.services.modelRuntime.refresh({ signal: AbortSignal.timeout(15_000) }).catch(() => {});
    }
    this.ready = { type: "ready", state: this.#state() };
    this.sessionId = this.#session?.sessionId ?? null;
    this.emit("ready", this.ready);
  }

  async #rebind() {
    const session = this.#runtime!.session;
    this.#unsubscribe?.();
    this.#session = session;
    // Subscribe before binding so session_start extension events reach the client.
    this.#unsubscribe = session.subscribe((event: any) => {
      this.lastActivity = Date.now();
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
    const confirmed = await this.#dialog(
      { method: "confirm", title: "Trust this project?", message: `${cwd} contains project resources (extensions, skills or settings) that can run code. Trust them for this session?`, timeout: 300_000 },
      false,
      (r: any) => ("cancelled" in r && r.cancelled ? false : "confirmed" in r ? !!r.confirmed : false),
    );
    return confirmed;
  }

  /** Dialog machinery adapted from pi RPC mode: timeout/signal aware, response by id. */
  #dialog(request: RpcRecord, defaultValue: any, parseResponse: (response: any) => any, opts?: { signal?: AbortSignal; timeout?: number }): Promise<any> {
    if (opts?.signal?.aborted) return Promise.resolve(defaultValue);
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      let timeoutId: NodeJS.Timeout | undefined;
      const cleanup = () => {
        if (timeoutId) clearTimeout(timeoutId);
        opts?.signal?.removeEventListener("abort", onAbort);
        this.#pendingUi.delete(id);
      };
      const onAbort = () => { cleanup(); resolve(defaultValue); };
      opts?.signal?.addEventListener("abort", onAbort, { once: true });
      const timeout = opts?.timeout ?? (request as any).timeout;
      if (timeout) timeoutId = setTimeout(() => { cleanup(); resolve(defaultValue); }, timeout);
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
        this.#dialog({ method: "select", title, options, timeout: opts?.timeout }, undefined,
          (r: any) => ("cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined), opts),
      confirm: (title: string, message: string, opts: any) =>
        this.#dialog({ method: "confirm", title, message, timeout: opts?.timeout }, false,
          (r: any) => ("cancelled" in r && r.cancelled ? false : "confirmed" in r ? r.confirmed : false), opts),
      input: (title: string, placeholder: string, opts: any) =>
        this.#dialog({ method: "input", title, placeholder, timeout: opts?.timeout }, undefined,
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
      custom: async () => undefined,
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

  #state() {
    const session = this.#session;
    if (!session) return {};
    return {
      model: session.model,
      thinkingLevel: session.thinkingLevel,
      isStreaming: session.isStreaming,
      isCompacting: session.isCompacting,
      steeringMode: session.steeringMode,
      followUpMode: session.followUpMode,
      sessionFile: session.sessionFile,
      sessionId: session.sessionId,
      sessionName: session.sessionName,
      autoCompactionEnabled: session.autoCompactionEnabled,
      messageCount: session.messages.length,
      pendingMessageCount: session.pendingMessageCount,
      // SDK extras the GUI displays (not part of the RPC state shape).
      systemPrompt: session.systemPrompt,
      activeToolNames: session.getActiveToolNames(),
    };
  }

  /** Send a command and wait for its result, mirroring the RPC command surface. */
  async send<T = any>(cmd: RpcRecord, timeoutMs = 120_000): Promise<T> {
    if (this.#disposed) throw new Error("pi session is not running");
    await this.protocolReady;
    if (this.#disposed || !this.#session) throw new Error("pi session is not running");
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
    switch (cmd.type) {
      case "prompt": {
        // Respond after preflight admission, not after the run finishes (RPC parity).
        return await new Promise((resolve, reject) => {
          let preflight = false;
          void session.prompt(cmd.message, {
            images: cmd.images,
            streamingBehavior: cmd.streamingBehavior,
            source: "rpc",
            preflightResult: (disposition: any) => { preflight = true; resolve({ disposition }); },
          }).catch((error: any) => {
            if (!preflight) reject(new Error(error?.message ?? String(error)));
          });
        });
      }
      case "steer":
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
        return this.#state();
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
        return session.getSessionStats();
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
      case "get_providers": {
        // Live session registry: includes extension-registered providers.
        const modelRuntime = session.modelRuntime;
        const providers = modelRuntime.getProviders().map(provider => {
          const status = modelRuntime.getProviderAuthStatus(provider.id);
          return { id: provider.id, name: provider.name ?? provider.id, authenticated: !!status?.configured, source: status?.source, label: status?.label };
        }).sort((a, b) => a.id.localeCompare(b.id));
        return { providers };
      }
      case "refresh_models": {
        await session.modelRuntime.refresh({ signal: AbortSignal.timeout(15_000) });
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
        for (const skill of session.resourceLoader.getSkills().skills) {
          commands.push({ name: `skill:${skill.name}`, description: skill.description, source: "skill", sourceInfo: skill.sourceInfo });
        }
        return { commands };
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
