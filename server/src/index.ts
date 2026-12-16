import { storageUsage, backupAction, backupRunning, listBackups, runScheduledBackup } from "./backups.ts";
import { forgetTerminalProfiles } from "./terminal-profiles.ts";
import { projectContext, activityLog, clearActivityHistory, forgetActivity, recordActivity } from "./activity.ts";
import type { WorkerRequest } from "../../shared/workers.ts";
import { verifyLinkedCheckout, reviewWorkspace } from "./workspace-review.ts";
import { captureWorkspaceSearchRoot, matchesWorkspaceSearchRoot, searchWorkspaceFiles, workspaceFileQuery,
  type WorkspaceSearchRoot } from "./workspace-file-search.ts";
import { deliveryStatuses, reserveDelivery, settleDelivery, type Receipt } from "./delivery-receipts.ts";
import {desktopTrayData} from "./desktop-tray.ts";
import { createInterface } from 'node:readline';
import { appRelease, desktopUpdates } from './desktop-updates.ts';
import { projectFolders, pickDesktopFolder, receiveDesktopFolder, folderChooserOpen } from './folder-picker.ts';
import {desktopAccess} from "./desktop.ts";
import { wakeWhileWorking, AgentNotificationEvents, notificationPreferences, desktopNotificationStatus, receiveDesktopNotification, sendAgentNotification } from "./desktop-notifications.ts";
import { setupModels, desktopSetupStatus, completeDesktopSetup, desktopSetupInstallStatus, startDesktopSetupInstall } from './desktop-setup.ts';
import { json, readBody, serveStatic, desktopWindowRequest } from "./desktop-http.ts";
import { speechInstalled, transcribeOffline } from "./offline-speech.ts";
import { checkSpeechServer, transcribeLocal } from "./dictation.ts";
import os from "node:os";
import {listEditorFiles,mentionFiles,previewEditorImage,readEditorFile,saveEditorFile,branchReportedFileRoots} from "./editor.ts";
import {projectSuggestions}from"./suggestions.ts";
import{projectForSession}from"../../shared/workspace.ts";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { PI_BINARY, piArgs, piDisplay } from "./pi.ts";
import { SdkBridge, type SdkBridgeOptions } from "./sdk-bridge.ts";
import { TerminalManager } from "./terminal.ts";
import { workerAction, forgetWorker } from "./workers.ts";
import { beginLogin, continueLogin, requireNoLogin } from "./provider-login.ts";
import { AccountConflict, changeAccount, withProviderAccounts } from "./provider-accounts.ts";
import { checkProvider, clearExtensionProviders, createModelRuntime, listProviders, setProviderKey, removeProviderKey, type ProviderStatus } from "./providers.ts";
import { VERSION as PI_SDK_VERSION, SettingsManager, ProjectTrustStore, hasTrustRequiringProjectResources } from "@earendil-works/pi-coding-agent";
import { chatExcerpts, chatExcerptsFromBranch, searchChats } from "./chat-search.ts";
import { listSessions, deleteSession, AGENT_DIR, SESSIONS_DIR, customSessionDir } from "./sessions.ts";
import { readConfig, writeConfig } from "./config.ts";
import { readSettings, setSetting, resetSetting, setSkillDisabled } from "./settings.ts";
import { readMcp, writeMcp, probeServer } from "./mcp.ts";
import { discoverMcp, importMcp } from "./mcp-discovery.ts";
import { installSkill, listManageableSkills, openSkillFolder, removeSkill } from "./skills.ts";
import { listBuiltinTools } from "./tools.ts";
import { runSlash } from "./slash.ts";
import { openSessionFile, readChatSnapshot } from "./snapshot.ts";
import { packagePreviews } from "./marketplace.ts";
import { ControlConflict, controlResponse, featuresRevision, readControl, routingRevision, updateControl, validateControl } from "./control.ts";
import { discoverProviderModels, readModelConfig, removeProvider, saveProvider } from "./model-config.ts";
import { usagePricing } from "./usage-pricing.ts";
import { providerFavicon } from "./provider-favicon.ts";
import { isProviderWebsiteHost, providerWebsiteHost } from "../../shared/provider-website.ts";
import { updatePi } from "./desktop-pi.ts";
import { checkPiRelease, runtimeInfo, runtimeUsage, rpcCatalog } from "./runtime.ts";
import { invalidatePlanUsage, planUsage } from "./plan-usage.ts";
import { classifyRequest } from "./classifier.ts";
import { createRole, contextFiles, contextFile, ContextFileConflict, projectActivity } from "./workspace-features.ts";
import { canManageProjectPackages, listPackages, packageAction, searchPackages, packageConfig } from "./packages.ts";
import { ConfigConflict } from "./versioned-file.ts";
import { checkMountedFolder, createProject } from "./projects.ts";
import {overviewWork} from "./overview.ts";
import {workspacePath} from "../../shared/workspace.ts";
import { UiReplay } from './ui-replay.ts';
import { validateGuiLaunchArgs } from '../../shared/launch-args.ts';
import { nativeDescriptor, nativeJobs, nativeJobOutput, runNativeOperation, cancelNativeOperation, nativeTerminal, stopNativeOperations } from './native-operations.ts';
import { HostRpcAdapter, GUI_HOST_TOOLS, GUI_HOST_SCHEMES } from './host-adapters.ts';
import { loopbackApiRequest } from './request-origin.ts';

const PORT = Number(process.env.PORT || 4317);
const HOST = process.env.HOST || "127.0.0.1";
if (!['localhost', '127.0.0.1', '::1'].includes(HOST)) throw Error('Pi API must bind to a loopback address.');

interface Slot {
  terminal?: TerminalManager;
  bridge: SdkBridge;
  cwd: string;
  subscribers: Set<http.ServerResponse>;
  state: any;
  startedAt: number;
  routingAbort?: AbortController;
  lastRouting?: any;
  replay: UiReplay;
  notificationEvents?: AgentNotificationEvents;
  initializing?: Promise<void>;
  openingFile?: string;
  fileSearchRoot?: Promise<WorkspaceSearchRoot | undefined>;
  startupError?: Error;
  detachedAt?: number;
  deleting?: boolean;
  mutating?: number;
  changingBranch?: boolean;
  authenticating?: number;
  packagesPending?: boolean;
  reloadingPackages?: boolean;
  admitting?: boolean;
  deliveries?: Map<string, Receipt>;
  queueFailure?: { sessionId: string; id: string };
  commands?: number;
  exports?: Map<string, string>;
  host?: HostRpcAdapter;
  hostEnabled?: boolean;
  login?: { providerId: string; hasAuthLink: boolean };
}
const slots = new Map<string, Slot>();
const fileSearches = new Map<string, { active: number }>();
let fileSearchScans = 0;
// Retain the last outcome across idle bridge eviction. Temporary chats have no file.
const outcomes = new Map<string, { at: number; failed: boolean }>();
let trayRecent: ReturnType<typeof listSessions> | undefined;
let visibleDesktopChat: string | null | undefined;
let trayRecentAt=0, lastTrayState="";
let trayTimer: ReturnType<typeof setInterval> | undefined;
async function refreshNativeTray(){
  if(!trayRecent || Date.now()-trayRecentAt>15000){trayRecent=listSessions();trayRecentAt=Date.now();}
  const sessions = await trayRecent.catch(error => { trayRecent = undefined; throw error; });
  const data = desktopTrayData(sessions, new Map([...slots].map(([key, slot]) =>
    [key, { cwd: slot.cwd, state: activityState(slot) }])));
  const serialized=JSON.stringify(data);
  if(serialized!==lastTrayState){lastTrayState=serialized;process.stdout.write('OMP_DESKTOP_TRAY '+serialized+'\n');}
  return data;
}
const startingBridges = new Map<string, Promise<Slot>>();

function log(...args: any[]) {
  console.log("[omp-fe]", ...args);
}

// A snapshot can exceed the normal slow-reader limit on its own. Only count
// additional writes against that limit until this socket drains.
const snapshotBytes = new WeakMap<http.ServerResponse, number>();
function writeEvent(res: http.ServerResponse, line: string, snapshot = false) {
  if (res.destroyed || res.writableEnded) return;
  // A single snapshot may be larger than the socket watermark. Bound queued
  // writes behind it. EventSource reconnects with a fresh snapshot and dialogs.
  if (res.writableNeedDrain && res.writableLength - (snapshotBytes.get(res) ?? 0) > 4 * 1024 * 1024) {
    res.destroy();
    return;
  }
  try {
    if (!res.write(line) && snapshot && !snapshotBytes.has(res)) {
      snapshotBytes.set(res, res.writableLength);
      res.once("drain", () => snapshotBytes.delete(res));
    }
  } catch { res.destroy(); }
}

function broadcast(slot: Slot, rec: any) {
  if (!slot.subscribers.size) return;
  const line = `data: ${JSON.stringify(rec)}\n\n`;
  for (const res of slot.subscribers) writeEvent(res, line, rec.type === "snapshot");
}

// Terminal sessions keep a bridge resident, but never block chat turns or queued prompts.
function hasTerminal(slot: Slot) {
  const session = slot.bridge.session;
  if (!session) slot.terminal?.dispose();
  else slot.terminal?.reconcile(session, slot.bridge.toolPolicy);
  return !!slot.terminal?.running;
}

function busy(slot: Slot) {
  return slotBusy(slot, false);
}

function slotBusy(slot: Slot, excludeLogin: boolean) {
  if (integrating.size && integrationActive(slot.cwd)) return true;
  const session = slot.bridge.session;
  return !!((slot.authenticating ?? 0) > Number(excludeLogin) || slot.reloadingPackages || slot.mutating || slot.deleting || slot.initializing || slot.routingAbort || slot.login || slot.replay.dialogs.size ||
    slot.bridge.busy || (session && (!session.isIdle || session.isRetrying || session.isBashRunning ||
    session.pendingMessageCount > 0)));
}

function refreshCatalog(slot: Slot, provider?: string) {
  const session = slot.bridge.session;
  if (!session) return;
  const refresh = async (allowNetwork: boolean) => {
    if (slot.bridge.session !== session) return;
    await session.modelRuntime.refresh({ allowNetwork, providers: provider ? [provider] : undefined,
      signal: AbortSignal.timeout(15_000) });
    if (slot.bridge.session === session) broadcast(slot, { type: "models_changed" });
  };
  void refresh(false).then(() => slot.bridge.offline ? undefined : refresh(true)).catch(() => {
    if (slot.bridge.session === session) broadcast(slot, { type: "models_changed" });
  });
}

// Let Pi re-read package settings and register extension providers in each affected session.
// Never tear down tools in the middle of a turn, an approval or a background job.
function queuePackageReload(key: string, slot: Slot) {
  if (slot.packagesPending) return;
  slot.packagesPending = true;
  async function reload() {
    if (slots.get(key) !== slot || slot.startupError || slot.deleting) return;
    if (busy(slot) || slot.changingBranch || slot.commands || slot.state?.backgroundJobs) {
      setTimeout(reload, 1000).unref();
      return;
    }
    const session = slot.bridge.session;
    slot.packagesPending = false;
    if (!session) return;
    slot.reloadingPackages = true;
    try {
      clearExtensionProviders(session.modelRuntime);
      await session.reload();
      hasTerminal(slot);
      refreshCatalog(slot);
    } catch {
      broadcast(slot, { type: "packages_reload_failed" });
    } finally {
      slot.reloadingPackages = false;
    }
  }
  void reload();
}

function waitingFor(slot: Slot) {
  // A submitted plan needs review after Pi settles. It isn't a running turn
  // and must not prevent the user from sending /plan approve or /plan revise.
  return slot.replay.waitingKind ??
    (slot.bridge.session?.isIdle && slot.bridge.toolPolicy?.proposal ? "permission" : undefined);
}

function activityState(slot: Slot) {
  const session = slot.bridge.session;
  const waitingKind = waitingFor(slot);
  return { ...slot.state, waitingForInput: !!waitingKind, waitingKind,
    sessionFile: session?.sessionFile ?? slot.state?.sessionFile,
    sessionName: session?.sessionName ?? slot.state?.sessionName, isSettled: !busy(slot),
    isStreaming: !!session?.isStreaming, backgroundJobs: slot.state?.backgroundJobs ?? 0 };
}

function hasActiveWork() {
  return backupRunning() || startingBridges.size > 0 || [...slots.values()].some(slot => busy(slot) || hasTerminal(slot)) ||
    nativeJobs().some(job => job.status === "running");
}

function untouched(slot: Slot) {
  const session = slot.bridge.session;
  return !!session && !session.messages.length &&
    !session.sessionManager.getEntries().some(entry =>
      !["model_change", "thinking_level_change"].includes(entry.type));
}

const idleFile = path.join(AGENT_DIR, "gui-idle-minutes");
const idleOptions = [2, 5, 10, 30, 60];
let idleMinutes = 10;
const idleReady = fs.readFile(idleFile, "utf8").then(text => {
  if (idleOptions.includes(Number(text))) idleMinutes = Number(text);
}).catch(() => { /* Keep the established ten-minute default. */ });
const retained = new Map<string, number>();
async function releaseInactive() {
  const now = Date.now();
  const timeout = idleMinutes * 60_000;
  for (const [key, until] of retained) if (until <= now) retained.delete(key);
  for (const [key, slot] of slots) {
    const session = slot.bridge.session;
    if (!slot.detachedAt || waitingFor(slot) || slot.changingBranch || slot.packagesPending || retained.has(key) || hasTerminal(slot) || busy(slot) || slot.subscribers.size || slot.commands) continue;
    const age = now - Math.max(slot.detachedAt, slot.bridge.lastActivity);
    if (age < 60_000) continue;
    if (!slot.startupError && !untouched(slot)) {
      if (age < timeout || !session?.sessionFile || !session.sessionManager.isPersisted()) continue;
      const file = session.sessionFile;
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.size || slots.get(key) !== slot || slot.subscribers.size || slot.commands ||
          retained.has(key) || hasTerminal(slot) || busy(slot) || waitingFor(slot) || slot.changingBranch || slot.packagesPending || slot.bridge.session?.sessionFile !== file ||
          !slot.detachedAt || now - Math.max(slot.detachedAt, slot.bridge.lastActivity) < timeout) continue;
    }
    slots.delete(key);
    await slot.bridge.stop();
  }
}

/** Apply a routing target through Pi's native model selection and report it. */
async function routeToTarget(slot: Slot, target: { provider: string; modelId: string; thinking?: string }, condition: string, name: string, extra: Record<string, any> = {}) {
  await slot.bridge.send({ type: "set_model", provider: target.provider, modelId: target.modelId });
  if (target.thinking && target.thinking !== "inherit") await slot.bridge.send({ type: "set_thinking_level", level: target.thinking });
  slot.lastRouting = { name, condition, provider: target.provider, modelId: target.modelId, at: Date.now(), ...extra };
  broadcast(slot, { type: "routing_decision", ...slot.lastRouting });
  broadcast(slot, { type: "extension_ui_request", method: "setStatus", statusKey: "routing", statusText: `${condition} → ${target.modelId}` });
}

async function routePrompt(slot: Slot, message: string, signal: AbortSignal) {
  const { routing } = await readControl();
  if (!routing.enabled) return;
  const state = await slot.bridge.send({ type: "get_state" });
  signal.throwIfAborted();
  if (state.isStreaming || (routing.classifyEachMessage === false && state.messageCount > 0)) {
    broadcast(slot, { type: "extension_ui_request", method: "setStatus", statusKey: "routing", statusText: "Keeping the current model" });
    return;
  }
  broadcast(slot, { type: "extension_ui_request", method: "setStatus", statusKey: "routing", statusText: "Classifying request…" });
  try {
    const decision = await classifyRequest(routing, message, slot.cwd, signal, slot.bridge);
    signal.throwIfAborted();
    await routeToTarget(slot, decision.target, decision.branch.label, routing.name, {
      classifier: routing.classifier, durationMs: decision.durationMs, usage: decision.usage,
    });
  } catch (error) {
    // Stop cancels the entire prompt, including any fallback model request.
    signal.throwIfAborted();
    slot.bridge.checkBudget();
    if (!routing.fallback?.provider || !routing.fallback.modelId) throw error;
    await routeToTarget(slot, routing.fallback, "Fallback", routing.name, {
      classifier: routing.classifier, classifierError: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Event-driven routing switches (afterEdit/retryOn); best effort, never blocks the run. */
async function maybeAutoRoute(slot: Slot, field: "afterEdit" | "retryOn") {
  if (slot.routingAbort || slot.bridge.workerAccess) return;
  try {
    const config = await readControl();
    const target = config.routing.enabled ? (config.routing as any)[field] : null;
    if (!target?.provider || !target?.modelId) return;
    await routeToTarget(slot, target, field === "afterEdit" ? "After edit" : "Retry", config.routing.name, { classifier: config.routing.classifier });
  } catch { /* model switching must not break the running turn */ }
}

async function ensureBridge(key: string, cwd: string, sessionPath?: string, args?: string[], projectChat = false): Promise<Slot> {
  const pending = startingBridges.get(key);
  if (pending) return pending;
  const starting = startBridge(key, cwd, sessionPath, args, projectChat).finally(() => {
    if (startingBridges.get(key) === starting) startingBridges.delete(key);
  });
  startingBridges.set(key, starting);
  return starting;
}

const integrating = new Set<string>();
function integrationActive(cwd: string) {
  return projectForSession({cwd}, [...integrating].map(path => ({path}))) !== undefined;
}

async function startBridge(key: string, cwd: string, sessionPath?: string, args?: string[], projectChat = false,
  worker?: SdkBridgeOptions["worker"]): Promise<Slot> {
  if (integrationActive(cwd)) throw Error("Wait for subagent integration to finish.");
  const existing = slots.get(key);
  if (existing?.deleting) throw Error("Chat is being removed.");
  if (existing?.bridge.alive && !existing.startupError) return existing;
  if (existing?.startupError) await existing.bridge.stop();
  if (sessionPath) {
    const fileKey = workspacePath(path.resolve(sessionPath));
    const owner = [...slots.values()].find(candidate => {
      const file = candidate.openingFile ?? candidate.bridge.session?.sessionFile;
      return candidate.bridge.alive && !candidate.startupError && workspacePath(candidate.cwd) === workspacePath(cwd) &&
        !!file && workspacePath(path.resolve(file)) === fileKey;
    });
    if (owner?.deleting) throw Error("Chat is being removed.");
    if (owner) return owner;
  }
  if (sessionPath && args?.includes('--no-session')) throw Error('Saved chats require session persistence. Remove --no-session from Launch flags before opening a saved chat.');

  const flags = [...validateGuiLaunchArgs(args ?? [])];
  if (integrationActive(cwd)) throw Error("Wait for subagent integration to finish.");
  const bridge = new SdkBridge(key, cwd);
  const slot: Slot = { bridge, cwd, openingFile: sessionPath, subscribers: new Set(), state: null, startedAt: Date.now(), replay: new UiReplay() };
  // Capture before the bridge uses lexical project trust. A folder or symlink
  // replaced during this bridge's life must not inherit palette search access.
  // Search can fail closed without delaying other actions on a slow mount.
  slot.fileSearchRoot = captureWorkspaceSearchRoot(cwd).catch(() => undefined);
  slot.notificationEvents = new AgentNotificationEvents();
  slots.set(key, slot);
  slot.host = new HostRpcAdapter(record => bridge.write(record));
  slot.host.tool('ui_notice', async record => {
    const text = record.arguments?.message;
    if (!slot.hostEnabled) throw Error('GUI host integration is disabled');
    if (typeof text !== 'string' || !text.trim() || text.length > 10000) throw Error('A notice needs 1–10000 characters');
    broadcast(slot, slot.replay.accept({ type: 'notice', message: text }));
    return { content: [{ type: 'text', text: `Queued a notice for ${slot.subscribers.size} connected GUI view(s).` }] };
  });
  slot.host.uri('omp-ui', async record => {
    if (!slot.hostEnabled) throw Error('GUI host integration is disabled');
    if (record.operation !== 'read' || record.url !== 'omp-ui://runtime') throw Error('Only read access to omp-ui://runtime is supported');
    return { content: JSON.stringify({ state: slot.state, bridgeStartedAt: slot.startedAt }), mimeType: 'application/json' };
  });

  bridge.on("event", (rec: any) => {
    if (['host_tool_call', 'host_tool_cancel', 'host_uri_request', 'host_uri_cancel'].includes(rec.type)) { void slot.host!.accept(rec); return; }
    if(rec.type === "agent_start") slot.state={...slot.state,isStreaming:true,isSettled:false};
    // Keep the failure attached to this session until a new turn starts. A retry
    // producing a successful assistant message supersedes the earlier failure.
    const activeId = bridge.session?.sessionId;
    if (activeId && (rec.type === "agent_start" || (rec.type === "message_end" && rec.message?.role === "assistant"))) {
      slot.queueFailure = ["error", "aborted"].includes(rec.message?.stopReason)
        ? { sessionId: activeId, id: crypto.randomUUID() } : undefined;
    }
    if (activeId && ((rec.type === "agent_settled" && rec.aborted) || (rec.type === "turn_interrupted" && rec.sessionId === activeId))) {
      slot.queueFailure = { sessionId: activeId, id: crypto.randomUUID() };
    }
    if (rec.type === "background_jobs") slot.state = { ...slot.state, backgroundJobs: rec.count };
    if (rec.type === "agent_settled") slot.state = {
      ...slot.state, isStreaming: false, isSettled: true, isCompacting: false, isRetrying: false,
      pendingMessageCount: bridge.session?.pendingMessageCount ?? 0,
    };
    if (rec.type === "tool_execution_end" && !rec.isError && ["edit", "write"].includes(rec.toolName)) void maybeAutoRoute(slot, "afterEdit");
    if (rec.type === "auto_retry_start") void maybeAutoRoute(slot, "retryOn");
    const notification = slot.notificationEvents?.accept(rec);
    const file = bridge.session?.sessionFile;
    if (file && rec.type === "agent_start") outcomes.delete(file);
    if (file && (notification === "turn-complete" || notification === "turn-failed" || rec.type === "turn_interrupted")) {
      outcomes.delete(file);
      outcomes.set(file, { at: Date.now(), failed: notification === "turn-failed" || rec.type === "turn_interrupted" });
      if (outcomes.size > 256) outcomes.delete(outcomes.keys().next().value!);
    }
    if (notification && activeId && file && bridge.session?.sessionManager.isPersisted()) {
      recordActivity(activeId, notification === "turn-complete" && bridge.toolPolicy?.proposal ? "permission" : notification);
    }
    if (notification && process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD) {
      const kind = notification === "turn-complete" && bridge.toolPolicy?.proposal ? "permission" : notification;
      sendAgentNotification(kind, slot.subscribers.size === 0 || (visibleDesktopChat !== undefined && visibleDesktopChat !== key));
    }
    broadcast(slot, slot.replay.accept(rec));
  });
  bridge.on("ui_request", (rec: any) => {
    if (slot.login && rec.method === 'open_url') {
      slot.login.hasAuthLink = true;
      rec = { ...rec, authProvider: slot.login.providerId };
    } else if (slot.login?.hasAuthLink && rec.method === 'input' && !rec.secret) {
      rec = { ...rec, authProvider: slot.login.providerId };
    }
    if (!slot.login && !slot.replay.dialogs.has(rec.id)) {
      const notification = slot.notificationEvents?.accept(rec);
      if (notification && bridge.session?.sessionFile && bridge.session.sessionManager.isPersisted())
        recordActivity(bridge.session.sessionId, notification);
      if (notification && process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD) sendAgentNotification(notification, slot.subscribers.size === 0 || (visibleDesktopChat !== undefined && visibleDesktopChat !== key));
    }
    if (rec.method === "set_editor_text") rec = { ...rec, sessionId: bridge.session?.sessionId };
    broadcast(slot, slot.replay.accept(rec));
  });
  bridge.on("exit", (info: any) => {
    slot.terminal?.dispose();
    slot.host?.dispose();
    broadcast(slot, { type: "bridge_exit", ...info });
    if (slots.get(key) === slot) slots.delete(key);
    log("bridge exited", key, info);
  });
  bridge.on("stderr", (s: string) => {
    if (process.env.OMP_FE_DEBUG) process.stderr.write(s);
  });

  bridge.start({ cwd, args: flags, structuredQuestions: true, newProjectChat: projectChat && !sessionPath, worker });
  // Return before initialization completes so the client can answer extension
  // startup questions (e.g. project trust) that gate the first get_state.
  slot.initializing = (async () => {
    await bridge.protocolReady;
    if (!bridge.ready) throw new Error(bridge.stderrTail || "Pi did not finish starting.");
    if (sessionPath) await openSessionFile(bridge, sessionPath);
    slot.state = await bridge.send({ type: 'get_state', light: true }, 60_000);
  })();
  void slot.initializing.catch(error => {
    slot.startupError = error;
    broadcast(slot, slot.replay.accept({ type: "bridge_error", message: error.message }));
  }).finally(() => { slot.openingFile = undefined; slot.initializing = undefined; });
  return slot;
}

function requireIdleProvider(provider: unknown, signingIn?: Slot) {
  for (const slot of slots.values()) {
    if (slot.bridge.session?.model?.provider === provider && (slotBusy(slot, slot === signingIn) || slot.admitting))
      throw new AccountConflict("Wait for active chats using this provider to finish before changing accounts.");
  }
}

async function manageWorkers(body: WorkerRequest, stillAuthorized?: () => boolean) {
  const owner = slots.get(body.key);
  if (!owner || owner.deleting || owner.changingBranch || owner.startupError || owner.initializing) {
    throw Error("Wait for the active chat to finish opening.");
  }
  owner.commands = (owner.commands ?? 0) + 1;
  try {
    const result = await workerAction(body, {
      chats: () => [...slots.values()].map(slot => ({
        bridge: slot.bridge, running: busy(slot), waiting: waitingFor(slot),
        failed: !!slot.queueFailure && slot.queueFailure.sessionId === slot.bridge.session?.sessionId,
        closing: !!(slot.deleting || slot.changingBranch || slot.startupError || slot.reloadingPackages ||
          (slot === owner && stillAuthorized && !stillAuthorized())),
      })),
      async reserve(cwd, child, remove) {
        const roots = [{path: cwd}, {path: child}];
        if (integrationActive(cwd) || integrationActive(child) || [...integrating].some(path => projectForSession({cwd:path}, roots)))
          throw Error("Wait for the other worktree operation to finish.");
        const affected = [...slots.values()].filter(slot => projectForSession({cwd:slot.cwd}, roots));
        if (!affected.includes(owner)) throw Error("Reopen the parent chat.");
        const detach: Slot[] = [];
        for (const slot of affected) {
          if (busy(slot) || waitingFor(slot) || slot.changingBranch || slot.packagesPending || hasTerminal(slot) ||
              slot.state?.backgroundJobs || (slot.commands ?? 0) > (slot === owner ? 1 : 0))
            throw Error("Finish active work and close terminal tabs in both checkouts first.");
          if (remove && projectForSession({cwd: slot.cwd}, [{path: child}])) {
            if (slot.subscribers.size || (retained.get(slot.bridge.key) ?? 0) > Date.now() ||
                !slot.bridge.workerAccess?.projectCwd || !slot.bridge.session?.sessionFile)
              throw Error("Close worktree chats and editors, clear queued drafts, then wait for their retention period to expire.");
            detach.push(slot);
          }
        }
        integrating.add(cwd);
        integrating.add(child);
        for (const slot of affected) slot.changingBranch = true;
        const release = () => {
          for (const slot of affected) slot.changingBranch = false;
          integrating.delete(cwd);
          integrating.delete(child);
        };
        try {
          for (const slot of detach) await slot.bridge.stop();
          return release;
        } catch (error) {
          release();
          throw error;
        }
      },
      async launch(parent, access, childCwd) {
        const slot = await startBridge("worker:" + crypto.randomUUID(), childCwd, undefined, [], false, { parent, access });
        slot.detachedAt = Date.now();
        // The child has no addressable session until startup completes.
        // Never approve or leave an invisible startup dialog pending.
        let rejectStartup: (reason: Error) => void;
        const blocked = new Promise<never>((_, reject) => { rejectStartup = reject; });
        const check = () => {
          if (slot.replay.dialogs.size) rejectStartup(Error("An extension needs input during startup. Open a regular chat to complete setup."));
        };
        slot.bridge.on("ui_request", check);
        try {
          check();
          await Promise.race([slot.initializing, blocked]);
          if (slot.startupError) throw slot.startupError;
          return slot.bridge;
        } catch (error) {
          await slot.bridge.stop();
          throw error;
        } finally { slot.bridge.off("ui_request", check); }
      },
    });
    return result;
  } finally { owner.commands--; }
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const p = url.pathname;
  if (!p.startsWith("/api/")) return false;

  try {
    if (p === "/api/storage-usage" && req.method === "GET") {
      json(res, 200, await storageUsage());
      return true;
    }
    if (p === "/api/backups" && req.method === "GET") {
      json(res, 200, await listBackups());
      return true;
    }
    if (p === "/api/backups" && req.method === "POST") {
      const body = await readBody(req, 8 * 1024 * 1024);
      if (["create", "restore"].includes(body.action) && [...slots.values()].some(busy))
        throw Error("Wait for active work to finish before backing up or restoring chats.");
      json(res, 200, await backupAction(body));
      return true;
    }
    if (p === "/api/project-context" && req.method === "POST") {
      const body = await readBody(req, 128 * 1024);
      const slot = slots.get(body.key);
      if (!slot || slot.deleting || slot.changingBranch) throw Error("Reopen the active conversation.");
      json(res, 200, projectContext(slot.bridge, body.cwd));
      return true;
    }
    if (p === "/api/activity" && req.method === "GET") {
      json(res, 200, activityLog());
      return true;
    }
    if (p === "/api/activity" && req.method === "POST") {
      const body = await readBody(req, 65536);
      if (body.action !== "clear") {
        json(res, 410, { error: "Task boards and scheduled workflows are retired." });
        return true;
      }
      json(res, 200, clearActivityHistory());
      return true;
    }
    if (p === "/api/terminal" && req.method === "GET") {
      const owners = [];
      for (const [key, slot] of slots) {
        const session = slot.bridge.session;
        if (session && !slot.deleting && hasTerminal(slot)) {
          owners.push({ key, sessionId: session.sessionId, name: session.sessionName,
            cwd: slot.cwd, count: slot.terminal!.running });
        }
      }
      json(res, 200, { owners });
      return true;
    }
    if (p === "/api/terminal" && req.method === "POST") {
      const body = await readBody(req, 512 * 1024);
      const slot = slots.get(String(body?.key || ""));
      const session = slot?.bridge.session;
      if (!slot || !session || session.sessionId !== body.sessionId || slot.deleting ||
          slot.initializing || slot.startupError || slot.changingBranch || slot.reloadingPackages) {
        return json(res, 409, { error: "Wait for the active chat to finish loading." }), true;
      }
      const manager = slot.terminal ??= new TerminalManager();
      slot.commands = (slot.commands ?? 0) + 1;
      try {
        const response = await manager.handle(session, () => slot.bridge.session === session ? slot.bridge.toolPolicy : null, body);
        if (slot.bridge.session !== session || session.sessionId !== body.sessionId || slot.deleting) {
          hasTerminal(slot);
          return json(res, 409, { error: "The active chat changed." }), true;
        }
        json(res, 200, response);
      } catch (error) {
        json(res, 400, { error: (error as Error).message });
      } finally { slot.commands--; }
      return true;
    }
    if (p === '/api/native/catalog' && req.method === 'GET') {
      const parts = (url.searchParams.get('path') || '').split('/').filter(Boolean);
      json(res, 200, await nativeDescriptor(parts)); return true;
    }
    if (p === '/api/host-adapters') {
      const body = req.method === 'POST' ? await readBody(req, 1024) : null;
      const slot = slots.get(String(body?.key || url.searchParams.get('key') || ''));
      if (!slot) return json(res, 404, { error: 'No such bridge' }), true;
      if (req.method === 'POST') {
        if (typeof body.enabled !== 'boolean') throw Error('Choose whether to enable GUI host integration');
        if (body.enabled) throw Error('GUI host integration is not supported by the Pi runtime.');
        slot.hostEnabled = false;
      }
      json(res, 200, { enabled: !!slot.hostEnabled, tools: GUI_HOST_TOOLS, schemes: GUI_HOST_SCHEMES }); return true;
    }
    if (p === '/api/native/operations') {
      if (req.method === 'GET') json(res, 200, url.searchParams.has('id') ? nativeJobOutput(url.searchParams.get('id')!, Number(url.searchParams.get('from') || 0)) : { jobs: nativeJobs() });
      else if (req.method === 'POST') {
        const body = await readBody(req, 1024 * 1024);
        if (body.action === 'cancel') json(res, 200, await cancelNativeOperation(String(body.id)));
        else if (body.action === 'run') json(res, 200, await runNativeOperation(body));
        else if (body.action === 'terminal-preview' || body.action === 'terminal-launch') json(res, 200, await nativeTerminal(body, body.action === 'terminal-launch'));
        else json(res, 400, { error: 'Unknown native operation' });
      } else json(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (p === '/api/desktop/setup' || p === '/api/desktop/setup/install' || p === '/api/desktop/setup/models') {
      if (!process.env.OMP_DESKTOP_TOKEN || !process.env.OMP_DESKTOP_DATA) {
        json(res, 404, { error: 'Desktop setup is unavailable.' }); return true;
      }
      if (p.endsWith('/models')) {
        if (req.method === 'GET') json(res, 200, await setupModels());
        else json(res, 405, { error: 'Method not allowed' });
      } else if (p.endsWith('/install') && req.method === 'POST') json(res, 202, startDesktopSetupInstall());
      else if (p.endsWith('/install') && req.method === 'GET') json(res, 200, desktopSetupInstallStatus());
      else if (p.endsWith('/install')) json(res, 405, { error: 'Method not allowed' });
      else if (req.method === 'GET') json(res, 200, await desktopSetupStatus(url.searchParams.get("quick") === "1"));
      else if (req.method === 'POST') { await completeDesktopSetup(); json(res, 200, { completed: true }); }
      else json(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (p === "/api/transcribe" && req.method === "POST") {
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      try {
        const body = await readBody(req, 9 * 1024 * 1024);
        if (body.action === "installed") json(res, 200, { installed: await speechInstalled() });
        else if (body.action === "offline") json(res, 200, await transcribeOffline(body, controller.signal));
        else if (body.action === "check") json(res, 200, await checkSpeechServer(body.port, controller.signal));
        else json(res, 200, await transcribeLocal(body, controller.signal));
      } catch (error: any) {
        if (!res.destroyed) json(res, 400, { error: error.message });
      }
      return true;
    }
    if (p === "/api/workspace-review" && req.method === "POST") {
      const body = await readBody(req, 81920);
      const slot = slots.get(String(body.key));
      const session = slot?.bridge.session;
      if (!slot || !session || session.sessionId !== body.sessionId) throw Error("Reopen the active conversation.");
      if (integrationActive(slot.cwd)) throw Error("Wait for subagent integration to finish.");
      if (!session.settingsManager.isProjectTrusted()) throw Error("Git review requires a trusted project.");
      const parentRoot = slot.bridge.workerAccess?.projectCwd;
      const project = projectForSession({ cwd: parentRoot ?? slot.cwd }, (await readControl()).projects);
      if (!project || path.relative(project.path, parentRoot ?? slot.cwd)) throw Error("Open a registered project at its repository root.");
      try {
        if (parentRoot) {
          if (body.maintenance || body.create || body.publish) throw Error("Manage worktrees and publish from the parent project.");
          if (workspacePath(session.sessionManager.getCwd()) !== workspacePath(slot.cwd))
            throw Error("Reopen the linked checkout.");
          await verifyLinkedCheckout(project.path, slot.cwd);
        }
        if ((body.remoteInfo || body.publish) && slot.bridge.offline) throw Error("Remote review is unavailable offline.");
        if (body.publish && (slot.changingBranch || slot.deleting || slot.bridge.session !== session))
          throw Error("The current conversation changed. Reopen Git review.");
        if ((body.create || body.action || body.maintenance || body.publish) &&
            (slot.bridge.toolPolicy?.mode === "readOnly" || slot.bridge.toolPolicy?.planning))
          throw Error("Git changes are disabled in read-only and plan modes.");
        json(res, 200, await reviewWorkspace(slot.cwd, body, () => [...slots.values()].map(s => s.cwd)));
      } catch (error: any) {
        json(res, 400, { error: error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
          ? "This diff is too large to display here. Open it in your Git client." : error.message });
      }
      return true;
    }
    if (p === "/api/workspace-files/search" && req.method === "POST") {
      const body = await readBody(req, 4096);
      const query = workspaceFileQuery(body?.query);
      if (!query || typeof body?.key !== "string" || typeof body?.sessionId !== "string")
        return json(res, 400, { error: "Enter at least two characters to find a project file." }), true;
      const key = body.key;
      const slot = slots.get(key);
      const session = slot?.bridge.session;
      const current = () => !!slot && !!session && slots.get(key) === slot && !slot.changingBranch &&
        !slot.initializing && !slot.deleting && slot.bridge.session === session && session.sessionId === body.sessionId;
      if (!slot || !session || !current()) return json(res, 409, { error: "Reopen the active conversation to search project files." }), true;
      if (!session.settingsManager.isProjectTrusted()) return json(res, 403, { error: "File search requires a trusted project." }), true;

      const searches = fileSearches.get(key) ?? { active: 0 };
      if (searches.active >= 2 || fileSearchScans >= 8)
        return json(res, 503, { error: "File search is busy. Try again." }), true;
      // Each palette cancels its own obsolete HTTP request. A second window
      // sharing this bridge must not cancel the first window's valid query.
      const controller = new AbortController();
      searches.active++;
      fileSearches.set(key, searches);
      fileSearchScans++;
      const close = () => controller.abort();
      res.once("close", close);
      // A stale request must not return new session data even if it shares a bridge and path.
      const parent = slot.bridge.workerAccess?.projectCwd;
      const cwd = slot.cwd;
      const registered = async () => {
        const owner = parent ?? cwd;
        const project = projectForSession({ cwd: owner }, (await readControl()).projects);
        return project && !path.relative(project.path, owner) ? project : undefined;
      };
      try {
        const [project, root] = await Promise.all([registered(), slot.fileSearchRoot]);
        controller.signal.throwIfAborted();
        if (!project || !current() || !session.settingsManager.isProjectTrusted() ||
            path.relative(cwd, session.sessionManager.getCwd()))
          return json(res, 403, { error: "File search requires the active trusted project root." }), true;
        if (!root || !await matchesWorkspaceSearchRoot(cwd, root))
          return json(res, 409, { error: "The project folder changed. Reopen the chat." }), true;
        if (parent) await verifyLinkedCheckout(project.path, cwd);
        const result = await searchWorkspaceFiles(cwd, query, controller.signal, root);
        const [latest, sameRoot] = await Promise.all([registered(), matchesWorkspaceSearchRoot(cwd, root)]);
        controller.signal.throwIfAborted();
        if (!current() || !session.settingsManager.isProjectTrusted() || slot.cwd !== cwd ||
            slot.bridge.workerAccess?.projectCwd !== parent || latest?.id !== project.id ||
            !sameRoot || path.relative(cwd, session.sessionManager.getCwd()))
          return json(res, 409, { error: "The active project changed. Search again." }), true;
        json(res, 200, { sessionId: session.sessionId, ...result });
      } catch {
        if (!res.destroyed && !controller.signal.aborted)
          json(res, 400, { error: "Could not search this project folder." });
        else if (!res.destroyed && !res.writableEnded) res.end();
      } finally {
        searches.active--;
        if (!searches.active && fileSearches.get(key) === searches) fileSearches.delete(key);
        fileSearchScans--;
        res.removeListener("close", close);
      }
      return true;
    }
    if(p==='/api/files'||p==='/api/file'){
      if(req.method!=='GET'&&!(p==='/api/file'&&req.method==='PUT')){json(res,405,{error:'Method not allowed'});return true;}
      const body=req.method==='PUT'?await readBody(req):{},key=String(body.key||url.searchParams.get('key')||''),slot=slots.get(key);
      if(!slot){json(res,404,{error:'No active chat workspace.'});return true;}
      if (p === "/api/files" && url.searchParams.get("mention") === "1") {
        const directory = path.resolve(slot.cwd, url.searchParams.get("path") || ".");
        const query = url.searchParams.get("q") || "";
        const nested = query.length >= 2 && directory === path.resolve(slot.cwd) &&
          !!slot.bridge.session?.settingsManager.isProjectTrusted() &&
          !!projectForSession({ cwd: slot.cwd }, (await readControl()).projects);
        try { json(res, 200, await mentionFiles(slot.cwd, directory, query, nested)); }
        catch { json(res, 400, { error: "Could not list this project folder." }); }
        return true;
      }
      const expected = body.expectedSession ?? url.searchParams.get("expectedSession");
      const session = slot.bridge.session;
      const writing = req.method === "PUT";
      const inScope = () => !expected || (!slot.changingBranch && !slot.deleting &&
        slot.bridge.session === session && session?.sessionId === expected);
      const scopeError = "This file editor belongs to a different chat. Reopen its original chat.";
      if (!inScope()) return json(res, 409, { error: scopeError }), true;
      if (writing) slot.mutating = (slot.mutating ?? 0) + 1; // Branch and bridge lifecycle respect the in-flight save.
      try {
        if (!inScope()) return json(res, 409, { error: scopeError }), true;
        const roots = session ? branchReportedFileRoots(slot.cwd, session.sessionManager) : [slot.cwd];
        const requested = path.resolve(slot.cwd, String(body.path || url.searchParams.get("path") || slot.cwd));
        if (writing && integrationActive(requested)) throw Error("Wait for subagent integration to finish.");
        if (p === "/api/file" && !writing && url.searchParams.get("preview") === "image") {
          res.setHeader("Cache-Control", "no-store");
          const data = await previewEditorImage(roots, requested);
          return inScope() ? (json(res, 200, data), true) : (json(res, 409, { error: scopeError }), true);
        }
        const data = p === "/api/files" ?
          await listEditorFiles(roots, requested, url.searchParams.get("q") || "", Number(url.searchParams.get("offset") || 0)) :
          writing ? await saveEditorFile(roots, requested, String(body.content ?? ""), String(body.version || "")) :
          await readEditorFile(roots, requested);
        if (!inScope()) return json(res, 409, { error: scopeError }), true;
        json(res, 200, { ...data, roots });
      } catch (error: any) {
        json(res, 400, { error: error.message });
      } finally {
        if (writing) slot.mutating!--;
      }
      return true;
    }
    if (p === "/api/health") {
      json(res, 200, { ok: true, pi: `pi SDK ${PI_SDK_VERSION} (in-process)`, cli: piDisplay(), agentDir: AGENT_DIR, sessionsDir: customSessionDir() ?? SESSIONS_DIR, bridges: [...slots.keys()] });
      return true;
    }

    if (p === "/api/control") {
      if (req.method === "GET") json(res, 200, controlResponse(await readControl()));
      else if (req.method === "PUT") {
        const { routingVersion, featuresVersion, ...body } = await readBody(req);
        const writesRouting = Object.hasOwn(body, "routing");
        const writesFeatures = Object.hasOwn(body, "features");
        try {
          const saved = await updateControl(current => {
            if (writesRouting && routingVersion !== routingRevision(current.routing))
              throw new ControlConflict("Routing changed elsewhere. Review your draft before reloading the saved settings.");
            if (writesFeatures && featuresVersion !== featuresRevision(current.features))
              throw new ControlConflict("Pi presets changed elsewhere. Review your selection before reloading the saved settings.");
            return { ...current, ...body };
          });
          json(res, 200, controlResponse(saved));
        } catch (error) {
          if ((!writesRouting && !writesFeatures) || !(error instanceof ControlConflict)) throw error;
          json(res, 409, { error: error.message });
        }
      } else json(res, 405, { error: "Method not allowed" });
      return true;
    }
    if(p==="/api/suggestions"&&req.method==="POST"){
      const body = await readBody(req);
      const slot = slots.get(String(body.key)), session = slot?.bridge.session;
      if (body.requested !== true || !slot || !session || session.sessionId !== body.expectedSession || slot.bridge.offline) {
        json(res, 200, { eligible: false, suggestions: [] }); return true;
      }
      const belongsToRequest = () => slot.bridge.session === session && session.sessionId === body.expectedSession &&
        session.sessionManager.getLeafId() === body.expectedLeaf && session.isIdle &&
        !session.isRetrying && !slot.changingBranch && !slot.deleting && slots.get(String(body.key)) === slot;
      const changed = () => json(res, 409, { error: "The project chat changed. Generate suggestions again in the active chat." });
      if (!belongsToRequest()) { changed(); return true; }
      const control=await readControl();if(!projectForSession({cwd:slot.cwd},control.projects)){json(res,200,{eligible:false,suggestions:[]});return true;}
      const snapshot=await readChatSnapshot(slot.bridge);if(snapshot.state?.leafId !== body.expectedLeaf || snapshot.state?.isStreaming || snapshot.state?.isSettled === false){json(res,200,{eligible:false,suggestions:[]});return true;}
      const messageText=(m:any)=>typeof m.content==='string'?m.content:(m.content||[]).filter((b:any)=>b.type==='text').map((b:any)=>b.text).join('\n');
      const files=(await contextFiles(slot.cwd)).filter(f=>f.scope==='project'&&f.exists&&f.enabled&&!/prompts[\\/]/.test(f.name)).slice(0,2);
      const transcript=snapshot.messages.filter((m:any)=>['user','assistant'].includes(m.role)&&messageText(m).trim()).slice(-4);
      if(!files.length&&!transcript.some((m:any)=>m.role==='assistant')){json(res,200,{eligible:false,suggestions:[]});return true;}
      const contexts = await Promise.all(files.map(async file => {
        const document = await contextFile(slot.cwd, file.id);
        return "text" in document && typeof document.text === "string" ? file.name + "\n" + document.text.slice(0, 1600) : "";
      }));
      const context=[...contexts,...transcript.map((m:any)=>m.role+': '+messageText(m).slice(-700))].join('\n\n').slice(-6000);
      const mode=['build','explore','review','next'].includes(body.mode)?body.mode:'next';
      // Pi has no native model roles; suggestions need an explicit provider/modelId
      // from the stored smol role assignment (provider/modelId[:thinking]).
      const config=await readConfig().catch(()=>null);
      const role=String(config?.data?.modelRoles?.smol||'');
      const match=role.match(/^([^/:]+)\/(.+?)(?::(off|minimal|low|medium|high|xhigh|max))?$/);
      if(!match){json(res,200,{eligible:false,suggestions:[]});return true;}
      const model={provider:match[1],modelId:match[2],thinking:match[3]};
      if (!belongsToRequest()) { changed(); return true; }
      const suggestions = await projectSuggestions(slot.cwd,context,mode,role,model);
      if (!belongsToRequest()) { changed(); return true; }
      json(res,200,suggestions);return true;
    }
    if (p === "/api/projects/chat-model" && req.method === "PUT") {
      const { id, expected, model } = await readBody(req, 4096);
      try {
        const { projects } = await updateControl(config => {
          const project = config.projects.find(p => p.id === id);
          if (!project || (project.chatModel?.provider ?? null) !== (expected?.provider ?? null)
              || (project.chatModel?.modelId ?? null) !== (expected?.modelId ?? null))
            throw new ControlConflict("Project defaults changed. Refresh the list before saving.");
          if (model === null) delete project.chatModel;
          else project.chatModel = { provider: model?.provider, modelId: model?.modelId };
          return config;
        });
        json(res, 200, { projects });
      } catch (error) {
        if (!(error instanceof ControlConflict)) throw error;
        json(res, 409, { error: error.message });
      }
      return true;
    }
    if (p === "/api/projects/check-mount" && req.method === "POST") {
      json(res, 200, await checkMountedFolder((await readBody(req)).path));
      return true;
    }
    if (p === "/api/projects") {
      json(res, 200, req.method === "POST" ? await createProject(await readBody(req)) : { projects: (await readControl()).projects });
      return true;
    }
    if (p === "/api/plugins/action" && req.method === "POST") {
      const body = await readBody(req);
      const cwd = String(body.cwd || "");
      const project = body.scope === "project" ? projectForSession({ cwd }, (await readControl()).projects) : undefined;
      if (body.scope === "project" && !project) throw new Error("Open a registered project to manage project packages.");
      const result = await packageAction(body, project?.path || cwd || process.cwd());
      let scheduled = 0;
      if (result.restartRequired) {
        for (const [key, slot] of slots) {
          if (project && path.resolve(slot.cwd) !== path.resolve(project.path)) continue;
          queuePackageReload(key, slot);
          scheduled++;
        }
      }
      json(res, 200, { ...result, scheduled });
      return true;
    }
    if (p === "/api/packages/previews" && req.method === "GET") {
      json(res, 200, await packagePreviews(url.searchParams.getAll("name")));
      return true;
    }
    if (p === "/api/packages/search" && req.method === "GET") {
      json(res, 200, await searchPackages(url.searchParams.get("q") || "", Number(url.searchParams.get("from") || 0), Number(url.searchParams.get("size") || 30)));
      return true;
    }
    if (p === "/api/packages/config") {
      const cwd = url.searchParams.get("cwd") || process.cwd();
      const source = url.searchParams.get("source") || "";
      const scope = url.searchParams.get("scope") === "project" ? "project" : "user";
      if (req.method === "GET") { json(res, 200, await packageConfig(cwd, source, scope)); return true; }
      if (req.method === "POST") {
        const body = await readBody(req, 600_000);
        if (typeof body.text !== "string") return json(res, 400, { error: "Choose JSON text to save." }), true;
        try { json(res, 200, await packageConfig(cwd, source, scope, body.text, body.version)); }
        catch (error) {
          if (!(error instanceof ConfigConflict)) throw error;
          json(res, 409, { error: error.message });
        }
        return true;
      }
      json(res, 405, { error: "Method not allowed" }); return true;
    }
    if (p === "/api/context") {
      json(res, 200, { files: await contextFiles(url.searchParams.get("cwd") || process.cwd()) });
      return true;
    }
    if (p === "/api/context/role" && req.method==="POST") {
      const body=await readBody(req,65536);
      json(res,200,await createRole(String(body.cwd||process.cwd()), String(body.scope),String(body.name||""),String(body.persona||"")));
      return true;
    }
    if (p === "/api/context/file") {
      if (req.method !== "GET" && req.method !== "PUT") return json(res, 405, { error: "Method not allowed" }), true;
      const body = req.method === "PUT" ? await readBody(req) : {};
      try {
        json(res, 200, await contextFile(String(body.cwd || url.searchParams.get("cwd") || process.cwd()),
          String(body.id || url.searchParams.get("id") || ""), req.method === "PUT" && typeof body.text === "string" ? body.text : undefined,
          body.enabled, typeof body.version === "string" ? body.version : undefined));
      } catch (error) {
        if (!(error instanceof ContextFileConflict)) throw error;
        json(res, 409, { error: error.message });
      }
      return true;
    }
    if (p === "/api/project") {
      json(res, 200, await projectActivity(url.searchParams.get("cwd") || process.cwd()));
      return true;
    }
    if (p === "/api/model-config/discover" && req.method==="POST") {
      try { json(res,200,await discoverProviderModels(await readBody(req,32768))); }
      catch(error){json(res,400,{error:error instanceof Error?error.message:"Model discovery failed"});}
      return true;
    }
    if (p === "/api/model-config") {
      try {
        if (req.method === "PUT") json(res, 200, await saveProvider(await readBody(req)));
        else if (req.method === "DELETE") json(res, 200, await removeProvider(url.searchParams.get("provider") ?? "", url.searchParams.get("version") ?? undefined));
        else if (req.method === "GET") json(res, 200, await readModelConfig());
        else json(res, 405, { error: "Method not allowed" });
      } catch (error) {
        if (!(error instanceof ConfigConflict)) throw error;
        json(res, 409, { error: error.message });
      }
      return true;
    }
    if ((p === "/api/provider-favicon" || p === "/api/browser-favicon") && req.method === "GET") {
      const provider = url.searchParams.get("provider")?.toLowerCase();
      const sites = p === "/api/provider-favicon" ? (await readModelConfig()).providers : [];
      const custom = sites.find(row=>row.id.toLowerCase()===provider);
      const host = provider ? providerWebsiteHost(custom?.baseUrl) : url.searchParams.get("host");
      const allowed = host && isProviderWebsiteHost(host) && (p === "/api/browser-favicon" ||
        sites.some(row => providerWebsiteHost(row.baseUrl) === host));
      let icon = host && allowed ? await providerFavicon(host) : undefined;
      if (!icon && ["ant-ling","antlink"].includes(provider??"")) icon=await providerFavicon("ant-ling.com");
      if (!icon && provider==="radius") icon=await providerFavicon("radius.pi.dev") ?? await providerFavicon("pi.dev");
      if (!icon) {
        res.writeHead(404, { "cache-control": "private, max-age=300" }).end();
      } else {
        res.writeHead(200, {
          "content-type": icon.type,
          "content-length": icon.bytes.length,
          "cache-control": "private, max-age=43200",
          "content-security-policy": "default-src 'none'; sandbox",
          "x-content-type-options": "nosniff",
        }).end(icon.bytes);
      }
      return true;
    }
    if (p === "/api/models") {
      const selected = slots.get(url.searchParams.get("key") || "");
      if (!selected) throw new Error("Open a session to load the model catalog");
      json(res, 200, await selected.bridge.send({ type: "get_available_models" }));
      return true;
    }
    if (p === "/api/runtime/pi-release" && req.method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      try {
        json(res, 200, await checkPiRelease());
      } catch {
        json(res, 502, { error: "Couldn’t verify the latest Pi release on npm. Check your connection and try again." });
      }
      return true;
    }
    if (p === "/api/runtime/idle" && req.method === "POST") {
      const { minutes } = await readBody(req, 256);
      if (!idleOptions.includes(minutes)) throw Error("Choose one of the idle intervals.");
      await idleReady;
      await fs.mkdir(AGENT_DIR, { recursive: true });
      const temp = idleFile + "." + crypto.randomUUID();
      await fs.writeFile(temp, String(minutes), { flag: "wx", mode: 0o600 });
      await fs.rename(temp, idleFile);
      idleMinutes = minutes;
      json(res, 200, { minutes });
      return true;
    }
    if (p === "/api/runtime") {
      await idleReady;
      const selected = slots.get(url.searchParams.get("key") || "");
      const [runtime, providers, stats, state] = await Promise.all([
        runtimeInfo([...slots].map(([key, s]) => ({ key, cwd: s.cwd, alive: s.bridge.alive, startedAt: s.startedAt }))),
        listProviders().catch(() => []),
        selected?.bridge.send({ type: "get_session_stats" }).catch(() => null),
        selected?.bridge.send({ type: "get_state" }).catch(() => null),
      ]);
      const memory = process.memoryUsage();
      const diagnostics = {
        runtime: process.version, pi: PI_SDK_VERSION, platform: process.platform, arch: process.arch,
        uptimeMinutes: Math.floor(process.uptime() / 60),
        serverRssMiB: Math.round(memory.rss / 1048576), heapUsedMiB: Math.round(memory.heapUsed / 1048576),
        liveSessions: slots.size, busySessions: [...slots.values()].filter(busy).length,
        waitingSessions: [...slots.values()].filter(waitingFor).length,
        backgroundJobs: [...slots.values()].reduce((sum, slot) => sum + (Number(slot.state?.backgroundJobs) || 0), 0),
      };
      json(res, 200, { ...runtime, idleMinutes, idleOptions, diagnostics, providers, stats, state: state && { model: state.model, isStreaming: state.isStreaming, isSettled: state.isSettled, messageCount: state.messageCount, pendingMessageCount: state.pendingMessageCount, contextUsage: state.contextUsage }, lastRouting: selected?.lastRouting });
      return true;
    }
    if (p === "/api/usage") {
      json(res, 200, await runtimeUsage(url.searchParams.get("tz") || "UTC",url.searchParams.get("published")==="1",url.searchParams));
      return true;
    }
    if (p === "/api/usage/pricing" && req.method === "GET") {
      const usage = await runtimeUsage(url.searchParams.get("tz") || "UTC", false, url.searchParams);
      res.setHeader("cache-control", "no-store");
      json(res, 200, await usagePricing(usage.byModel ?? []));
      return true;
    }
    if (p === "/api/plan-usage" && req.method === "GET") {
      const snapshot = await planUsage();
      res.setHeader("cache-control", "no-store");
      json(res, 200, snapshot);
      return true;
    }
    if (p === "/api/routing/preview" && req.method === "POST") {
      const body = await readBody(req);
      const config = validateControl({ ...(await readControl()), routing: body.routing }).routing;
      const selected = slots.get(String(body.key));
      if (!selected) throw new Error("Open a session before testing the classifier");
      json(res, 200, await classifyRequest(config, String(body.message || ""), selected.cwd, undefined, selected.bridge));
      return true;
    }
    if (p === "/api/capabilities") {
      const catalog = (await rpcCatalog()).filter((entry: any) => !entry.section.includes("frame categories"));
      const selected = slots.get(url.searchParams.get("key") || "");
      const probes = new Set(["get_state", "get_available_models", "get_commands", "get_available_thinking_levels", "get_session_stats", "get_tree", "get_entries", "get_messages", "get_fork_messages", "get_last_assistant_text"]);
      const results = selected ? await Promise.all(catalog.filter((entry: any) => probes.has(entry.type)).map(async (entry: any) => {
        try { await selected.bridge.send({ type: entry.type }, 10_000); return { type: entry.type, status: "verified" }; }
        catch (error: any) { return { type: entry.type, status: "unavailable", error: error.message }; }
      })) : [];
      json(res, 200, { commands: catalog.map((entry: any) => ({ ...entry, verification: results.find((result: any) => result.type === entry.type)?.status ?? "not-executed", error: results.find((result: any) => result.type === entry.type)?.error })), source: "https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/rpc-commands.md", note: "Read-only methods are probed against the in-process Pi SDK session. Mutating methods are documented and accessible through Advanced controls, but are not executed during an audit." });
      return true;
    }

    if (p === "/api/bootstrap") {
      const cwd = url.searchParams.get("cwd") || process.env.OMP_WORKSPACE_CWD || os.homedir();
      const [allSessions, config] = await Promise.all([listSessions(), readConfig()]);
      const sessions=allSessions.filter(s=>workspacePath(s.cwd)===workspacePath(cwd));
      json(res, 200, {
        cwd,
        pi: `pi SDK ${PI_SDK_VERSION} (in-process)`,
        agentDir: AGENT_DIR,
        config,
        sessions,
        allSessions,
        bridges: [...slots.entries()].map(([key, s]) => ({ key, cwd: s.cwd, alive: s.bridge.alive })),
        control: await readControl(),
      });
      return true;
    }

    if(p==="/api/overview") {
      const sessions=await listSessions();
      const live = [...slots.values()].map(slot => ({ state: activityState(slot) }));
      json(res,200,{work:await overviewWork(sessions,live)});return true;
    }

    if (p === "/api/sessions/excerpts" && req.method === "POST") {
      const { key, source, expectedSession } = await readBody(req, 8192);
      const slot = slots.get(key), recipient = slot?.bridge.session;
      if (!slot || !recipient || recipient.sessionId !== expectedSession)
        return json(res, 409, { error: "The active conversation changed. Reopen this attachment." }), true;
      const target = (await listSessions()).find(row => row.path === source);
      if (!target || target.path === recipient.sessionFile)
        throw Error("Choose another saved conversation in this project.");
      const projects = (await readControl()).projects;
      const project = projectForSession({ cwd: slot.cwd }, projects);
      if (project ? projectForSession(target, projects) !== project : workspacePath(target.cwd) !== workspacePath(slot.cwd))
        throw Error("Choose a conversation from the same project.");
      const live = [...slots.values()].find(candidate => candidate.bridge.session?.sessionId === target.id &&
        candidate.bridge.session.sessionFile && workspacePath(candidate.bridge.session.sessionFile) === workspacePath(target.path));
      if (live && (live.changingBranch || live.deleting))
        return json(res, 409, { error: "The source conversation changed. Reopen this attachment." }), true;
      const activeSource = live?.bridge.session;
      const messages = activeSource ? chatExcerptsFromBranch(activeSource.sessionManager.getBranch()) :
        await chatExcerpts(target.path, () => res.destroyed);
      if (slot.changingBranch || slot.deleting || slot.bridge.session !== recipient || recipient.sessionId !== expectedSession)
        return json(res, 409, { error: "The active conversation changed. Reopen this attachment." }), true;
      res.setHeader("cache-control", "no-store");
      if (!res.destroyed) json(res, 200, { messages });
      return true;
    }
    if (p === "/api/sessions/search" && req.method === "POST") {
      const body = await readBody(req, 2048);
      const query = typeof body.query === "string" ? body.query.trim() : "";
      const hits = await searchChats(AGENT_DIR, await listSessions(), query, () => res.destroyed);
      if (!res.destroyed) json(res, 200, { hits });
      return true;
    }

    if (p === "/api/sessions/running" && req.method === "GET") {
      const paths = new Set<string>();
      const waiting: Record<string, string> = {};
      const work: {id:string; cwd:string; files:string[]}[] = [];
      for (const slot of slots.values()) {
        const file = slot.bridge.session?.sessionFile;
        if (slot.bridge.alive && slot.bridge.session && (!slot.bridge.session.isIdle || slot.bridge.busy))
          work.push({id:slot.bridge.session.sessionId, cwd:slot.cwd, files:slot.bridge.trackedFiles});
        if (!slot.bridge.alive || !file) continue;
        if (busy(slot)) paths.add(file);
        const kind = waitingFor(slot);
        if (kind) waiting[file] = kind;
      }
      json(res, 200, { paths: [...paths], waiting, work, outcomes: Object.fromEntries(outcomes) });
      return true;
    }

    if (p === "/api/sessions") {
      const cwd = url.searchParams.get("cwd") || undefined;
      json(res, 200, { sessions: await listSessions(cwd) });
      return true;
    }

    if (p === "/api/session" && req.method === "DELETE") {
      const file = url.searchParams.get("path");
      if (!file) return json(res, 400, { error: "path required" }), true;
      const fileKey = workspacePath(path.resolve(file));
      const active = [...slots.values()].filter(slot => {
        const open = slot.openingFile ?? slot.bridge.session?.sessionFile;
        return !!open && workspacePath(path.resolve(open)) === fileKey;
      });
      if (active.some(slot => slot.initializing))
        return json(res, 409, { error: "Wait for this chat to finish opening before deleting it." }), true;
      if (active.some(hasTerminal)) return json(res, 409, { error: "Close this chat’s terminal tabs before deleting it." }), true;
      if (active.some(slot => busy(slot) || slot.commands)) {
        return json(res, 409, { error: "Finish the running work before deleting this chat." }), true;
      }
      for (const slot of active) slot.deleting = true;
      let removedId: string;
      try {
        removedId = await deleteSession(file);
      } catch (error) {
        for (const slot of active) slot.deleting = false;
        throw error;
      }

      // Unlink has committed. Retire the runtime before any optional metadata
      // cleanup can fail, so a later command cannot recreate the transcript.
      const retired = await Promise.allSettled(active.map(async slot => {
        try {
          await slot.bridge.stop();
        } finally {
          if (slots.get(slot.bridge.key) === slot) slots.delete(slot.bridge.key);
        }
      }));
      let cleanupFailed = retired.some(result => result.status === "rejected");
      for (const clean of [
        () => outcomes.delete(file),
        () => forgetTerminalProfiles(file),
        () => forgetActivity(removedId),
        () => forgetWorker(file),
      ]) {
        try { clean(); }
        catch { cleanupFailed = true; }
      }
      if (cleanupFailed) log("Chat deleted, but some session cleanup failed");
      json(res, 200, { ok: true, warning: cleanupFailed ?
        "The chat was deleted, but some related data could not be cleaned up." : undefined });
      return true;
    }

    if (p === "/api/config") {
      if (req.method === "GET") {
        json(res, 200, await readConfig());
        return true;
      }
      if (req.method === "PUT") {
        const body = await readBody(req);
        try {
          json(res, 200, await writeConfig(body));
        } catch (err: any) {
          json(res, 400, { error: String(err?.message ?? err) });
        }
        return true;
      }
    }

    if (p === "/api/workers" && req.method === "POST") {
      const body = await readBody(req, 160_000);
      json(res, 200, await manageWorkers(body));
      return true;
    }

    if (p === "/api/bridge/retain" && req.method === "POST") {
      const { keys } = await readBody(req, 65536);
      for (const key of Array.isArray(keys) ? keys : []) {
        if (slots.has(key)) retained.set(key, Date.now() + 180_000);
      }
      json(res, 200, { ok: true });
      return true;
    }

    if (p === "/api/bridge" && req.method === "POST") {
      const body = await readBody(req);
      const key = String(body.key || "");
      if (!key) return json(res, 400, { error: "key required" }), true;
      const cwd = String(body.cwd || process.cwd());
      if (body.terminalOwner) {
        const slot = slots.get(key);
        if (!slot || slot.deleting || slot.bridge.session?.sessionId !== body.terminalOwner || !hasTerminal(slot))
          return json(res, 409, { error: "This terminal is no longer running." }), true;
        json(res, 200, { key, cwd: slot.cwd, state: slot.state, ready: slot.bridge.ready });
        return true;
      }
      // Pi fork/clone changes the session held by the original bridge. Keep
      // that branch alive when the user reopens the original file.
      const existing = slots.get(key);
      const current = existing?.openingFile ?? existing?.bridge.session?.sessionFile;
      const availableKey = current && body.sessionPath && current !== body.sessionPath
        ? `open:${crypto.randomUUID()}` : key;
      const slot = await ensureBridge(availableKey, cwd, body.sessionPath, body.args, body.projectChat === true);
      slot.detachedAt = Date.now();
      json(res, 200, { key: slot.bridge.key, cwd, state: slot.state, ready: slot.bridge.ready, stderr: slot.bridge.stderrTail.slice(-2000) });
      return true;
    }

    if (p === "/api/bridge" && req.method === "DELETE") {
      const key = url.searchParams.get("key") || "";
      const slot = slots.get(key);
      const empty = !!slot && untouched(slot);
      if (slot) {
        if (hasTerminal(slot)) return json(res, 409, { error: "Close the terminal tabs before restarting this chat." }), true;
        if (busy(slot) || slot.commands) return json(res, 409, { error: "Finish pending requests, decisions and background jobs before restarting." }), true;
        if (!slot.startupError && slot.bridge.session && !slot.bridge.session.sessionManager.isPersisted() && !untouched(slot)) {
          return json(res, 409, { error: "This conversation is temporary. Save it before restarting." }), true;
        }
        slot.deleting = true;
        await slot.bridge.stop();
        if (slots.get(key) === slot) slots.delete(key);
      }
      json(res, 200, { ok: true, empty });
      return true;
    }

    if (p === "/api/events") {
      const key = url.searchParams.get("key") || "";
      const slot = slots.get(key);
      if (!slot) return json(res, 404, { error: "no such bridge" }), true;
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      res.write("retry: 1200\n: connected\n\n");
      slot.detachedAt = undefined;
      slot.subscribers.add(res);
      const ping = setInterval(() => {
        if (!res.destroyed) res.write(": ping\n\n");
      }, 15_000);
      res.on("close", () => {
        clearInterval(ping);
        slot.subscribers.delete(res);
        if (!slot.subscribers.size) slot.detachedAt = Date.now();
      });
      for (const record of slot.replay.snapshot()) {
        if (record.method === "set_editor_text" && (!record.sessionId || record.sessionId !== slot.bridge.session?.sessionId)) continue;
        const outgoing = record.method === "set_editor_text" ? { ...record, replayed: true } : record;
        writeEvent(res, `data: ${JSON.stringify(outgoing)}\n\n`);
      }
      // snapshot: state + transcript
      try {
        await slot.initializing;
        if (slot.startupError) throw slot.startupError;
        if (res.destroyed) return true;
        const snapshot = slot.bridge.snapshot();
        slot.state = snapshot.state;
        writeEvent(res, `data: ${JSON.stringify({ type: "snapshot", ...snapshot, ready: slot.bridge.ready, dialogIds: [...slot.replay.dialogs.keys()] })}\n\n`, true);
      } catch (err: any) {
        if (!res.destroyed) res.write(`data: ${JSON.stringify({ type: "snapshot_error", message: String(err?.message ?? err) })}\n\n`);
      }
      return true;
    }

    if (p === '/api/session-export' && req.method === 'GET') {
      const slot = slots.get(url.searchParams.get('key') || '');
      const file = slot?.exports?.get(url.searchParams.get('id') || '');
      if (!file) return json(res, 404, { error: 'No such session export' }), true;
      const data = await fs.readFile(file);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-disposition': 'attachment; filename="omp-session.html"', 'content-length': data.length, 'cache-control': 'no-store' });
      res.end(data); return true;
    }
    if (p === "/api/delivery" && (req.method === "GET" || req.method === "POST")) {
      const batch = req.method === "POST" ? await readBody(req) : null;
      const slot = slots.get(batch?.key ?? url.searchParams.get("key") ?? "");
      const session = slot?.bridge.session;
      const ids = batch ? batch.ids : [url.searchParams.get("id") ?? ""];
      if (!Array.isArray(ids) || ids.length > 256 || ids.some(id => typeof id !== "string" || id.length > 128))
        return json(res, 400, { error: "Invalid delivery request." }), true;
      if (!session || (batch && batch.sessionId !== session.sessionId))
        return json(res, 200, batch ? [] : { status: "unknown" }), true;
      const saved = session.sessionManager.isPersisted() ? deliveryStatuses(AGENT_DIR, session.sessionId, ids) : null;
      const results = ids.map(id => {
        const live = slot?.deliveries?.get(id);
        const prior = saved?.get(id);
        const current = live?.sessionId === session.sessionId ? live.status : undefined;
        // A live request can still finish. Clients must retry it with the same ID.
        const status = prior === "accepted" ? prior : current === "pending" ? "submitting" : current ?? prior ?? "unknown";
        return { id, status, sessionId: session.sessionId };
      });
      json(res, 200, batch ? results : results[0]);
      return true;
    }
    if (p === "/api/cmd" && req.method === "POST") {
      const body = await readBody(req);
      const slot = slots.get(String(body.key));
      if (!slot) return json(res, 404, { error: "no such bridge" }), true;
      const type = body.cmd?.type;
      const mutation = !String(type).startsWith("get_");
      const delivery = ["prompt", "steer", "follow_up"].includes(type);
      const rewinding = type === "session_controls" && body.cmd.action === "undoTurn" && !!body.cmd.rewindLeaf;
      const change = rewinding || ["new_session", "switch_session", "fork", "clone", "navigate_tree", "compact"].includes(type);
      const requestId = delivery && typeof body.cmd.requestId === "string" ? body.cmd.requestId : "";
      if (requestId.length > 128) return json(res, 400, { error: "Invalid delivery ID." }), true;
      if (slot.deleting) return json(res, 409, { error: "Session is closing." }), true;
      if (requestId) {
        const ledger = slot.deliveries ??= new Map();
        const previous = ledger.get(requestId);
        if (previous && previous.status !== "rejected") {
          const ok = previous.status === "accepted" && previous.sessionId === body.cmd.expectedSession;
          return json(res, 200, { ok, error: ok ? undefined : "Message already submitted. Check the original chat." }), true;
        }
        if (ledger.size >= 256) {
          for (const [id, entry] of ledger) if (entry.status !== "pending") { ledger.delete(id); break; }
        }
        ledger.set(requestId, { status: "pending", sessionId: body.cmd.expectedSession });
      }
      const receipt = requestId ? slot.deliveries?.get(requestId) : undefined;
      if ((change && busy(slot)) || (mutation && type !== "abort" && (slot.changingBranch || slot.reloadingPackages)) ||
          (delivery && slot.admitting)) {
        const error = "Another operation is in progress. Wait for it to finish.";
        if (receipt) Object.assign(receipt, { status: "rejected", error });
        const queueWhenIdle = type === "prompt" && slot.admitting && !slot.changingBranch && !slot.reloadingPackages;
        return json(res, 200, { ok: false, error, queueWhenIdle }), true;
      }
      if (mutation) slot.mutating = (slot.mutating ?? 0) + 1;
      if (change) slot.changingBranch = true;
      if (delivery) slot.admitting = true;
      slot.commands = (slot.commands ?? 0) + 1;
      let reserved = false;
      try {
        await slot.initializing;
        if (slot.startupError) throw slot.startupError;
        if (body.cmd?.type === 'login') {
          throw Error('Use Settings → Providers to sign in.');
        }
        if (body.cmd?.expectedSession && slot.bridge.session?.sessionId !== body.cmd.expectedSession) {
          throw new Error("The active conversation changed. Reopen session actions.");
        }
        const session = slot.bridge.session;
        if (receipt && session?.sessionManager.isPersisted() && body.cmd.expectedSession === session.sessionId) {
          const previous = reserveDelivery(AGENT_DIR, session.sessionId, requestId);
          if (previous === "accepted") {
            receipt.status = "accepted";
            return json(res, 200, { ok: true, duplicate: true }), true;
          }
          if (previous === "pending") {
            slot.deliveries?.delete(requestId);
            return json(res, 200, { ok: false, staleDelivery: true,
              error: "Delivery is uncertain. Check the original chat before sending a new copy." }), true;
          }
          reserved = true;
        }
        if (type === "steer" && !slot.bridge.session?.isStreaming) throw Error("The turn finished. Resume the queued message instead.");
        if (type === "prompt" && !body.cmd.streamingBehavior && slot.bridge.session &&
            (!slot.bridge.session.isIdle || slot.bridge.session.isRetrying)) {
          // Explicitly rejected before routing or dispatch. Only this kind of failure
          // can safely become an automatic follow-up with the same delivery ID.
          const error = "Pi is busy. Queue this message instead.";
          if (receipt) Object.assign(receipt, { status: "rejected", error });
          return json(res, 200, { ok: false, error, queueWhenIdle: true }), true;
        }
        if (body.cmd?.type === "abort") slot.routingAbort?.abort(new Error("Request cancelled"));
        const checkQueueFailure = () => {
          if (body.cmd.queuedDraft && slot.queueFailure && slot.queueFailure.sessionId === session?.sessionId &&
              body.cmd.reviewedFailure !== slot.queueFailure.id)
            throw Error("The previous turn failed or stopped. Review the chat before resuming.");
        };
        checkQueueFailure();
        // A follow-up already placed in Oh My GUI's queue keeps the active Pi model.
        // Do not turn automatic queue delivery into a separate classifier request.
        if (!slot.bridge.workerAccess && body.cmd?.type === "prompt" && !body.cmd.queuedDraft &&
            !String(body.cmd.message || "").startsWith("/")) {
          if (slot.routingAbort) throw new Error("A routing decision is already in progress");
          const controller = new AbortController();
          slot.routingAbort = controller;
          try {
            await routePrompt(slot, String(body.cmd.message), controller.signal);
            controller.signal.throwIfAborted();
          } catch (error) {
            broadcast(slot, { type: "extension_ui_request", method: "setStatus", statusKey: "routing", statusText: "" });
            controller.signal.throwIfAborted();
            throw error;
          } finally {
            slot.routingAbort = undefined;
          }
        }
        checkQueueFailure();
        const data = await slot.bridge.send(body.cmd, body.timeoutMs ?? 120_000);
        if (type === "get_state" && slot.queueFailure && slot.queueFailure.sessionId === data.sessionId)
          data.queueFailure = slot.queueFailure.id;
        if (receipt) receipt.status = "accepted";
        if (body.cmd?.type === 'export_html' && data.path) {
          const id = crypto.randomUUID();
          (slot.exports ??= new Map()).set(id, data.path);
          data.downloadUrl = `/api/session-export?key=${encodeURIComponent(String(body.key))}&id=${id}`;
        }
        if (change && !data.cancelled && !data.aborted) {
          const snapshot = slot.bridge.snapshot();
          slot.state = snapshot.state;
          broadcast(slot, { type: 'snapshot', ...snapshot });
          if (!rewinding && !body.cmd.keepDraft && typeof (data.editorText ?? data.text) === 'string') broadcast(slot, slot.replay.accept({ type: 'extension_ui_request', method: 'set_editor_text', text: data.editorText ?? data.text, sessionId: slot.bridge.session?.sessionId }));
        }
        if (body.cmd?.type === "get_state") slot.state = data;
        json(res, 200, { ok: true, data });
      } catch (err: any) {
        if (rewinding && slot.bridge.session) {
          const snapshot = slot.bridge.snapshot();
          slot.state = snapshot.state;
          broadcast(slot, { type: 'snapshot', ...snapshot });
        }
        json(res, 200, { ok: false, error: String(err?.message ?? err), code: err.code });
      } finally {
        if (receipt?.status === "pending") receipt.status = "rejected";
        if (reserved && receipt) {
          try { settleDelivery(AGENT_DIR, requestId, receipt); }
          catch { console.warn("Could not finalize the admission receipt. Review pending messages on restart."); }
        }
        if (change) slot.changingBranch = false;
        if (slot.terminal) hasTerminal(slot);
        if (delivery) slot.admitting = false;
        if (mutation) slot.mutating = (slot.mutating ?? 1) - 1;
        slot.commands--;
      }
      return true;
    }

    if (p === "/api/ui" && req.method === "POST") {
      const body = await readBody(req);
      const slot = slots.get(String(body.key));
      if (!slot) return json(res, 404, { error: "no such bridge" }), true;
      const targetId = String(body.response?.id);
      if (!slot.replay.dialogs.has(targetId)) {
        return json(res, 409, { error: "This request was already answered or expired." }), true;
      }
      slot.bridge.write({ ...body.response, type: "extension_ui_response" });
      // Dismiss this request in every attached view, without broadcasting the answer.
      broadcast(slot, slot.replay.accept({ type: "extension_ui_request", method: "cancel", targetId }));
      json(res, 200, { ok: true });
      return true;
    }

    /* ---------------- settings (omp config surface) ---------------- */

    if (p === "/api/settings/skill-disabled" && req.method === "POST") {
      const body = await readBody(req);
      if (typeof body?.name !== "string" || !body.name.trim() || body.name.length > 256 ||
          /[\r\n\0]/.test(body.name) || typeof body.disabled !== "boolean")
        return json(res, 400, { error: "Choose a valid skill name and mode." }), true;
      json(res, 200, await setSkillDisabled(body.name, body.disabled));
      return true;
    }

    if (p === "/api/settings") {
      if (req.method === "GET") {
        const force = url.searchParams.get("refresh") === "1";
        json(res, 200, await readSettings(force));
        return true;
      }
      if (req.method === "POST") {
        const body = await readBody(req);
        const key = String(body.key || "");
        if (!key) return json(res, 400, { error: "key required" }), true;
        const result = body.reset ? await resetSetting(key) : await setSetting(key, body.value);
        json(res, result.ok ? 200 : 400, result);
        return true;
      }
    }

    /* ---------------- MCP servers (mcp.json) ---------------- */

    if ((p === "/api/mcp/discover" && req.method === "GET") ||
        (p === "/api/mcp/import" && req.method === "POST")) {
      const body = req.method === "POST" ? await readBody(req) : undefined;
      const cwd = body?.cwd ?? url.searchParams.get("cwd");
      const project = typeof cwd === "string" && path.isAbsolute(cwd)
        ? projectForSession({ cwd: path.resolve(cwd) }, (await readControl()).projects)?.path
        : undefined;
      if (!body) {
        json(res, 200, await discoverMcp({ project }));
        return true;
      }
      if ((body.scope !== "user" && body.scope !== "project") || !Array.isArray(body.ids) ||
          !body.ids.length || body.ids.length > 500 || body.ids.some((id: unknown) => typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id))) {
        json(res, 400, { error: "Select the discovered MCP servers to import." });
        return true;
      }
      json(res, 200, await importMcp({ project }, body.scope, body.ids));
      return true;
    }

    if (p === "/api/mcp") {
      if (req.method === "GET") {
        const cwd = url.searchParams.get("cwd") || process.cwd();
        json(res, 200, await readMcp(cwd));
        return true;
      }
      if (req.method === "PUT") {
        const body = await readBody(req);
        const scope = body.scope === "project" ? "project" : "user";
        const cwd = String(body.cwd || process.cwd());
        if (!body.servers || typeof body.servers !== "object" || Array.isArray(body.servers))
          return json(res, 400, { error: "Expected an object of MCP servers." }), true;
        try {
          const written = await writeMcp(scope, cwd, body.servers, body.version);
          json(res, 200, { ok: true, ...written });
        } catch (error) {
          if (!(error instanceof ConfigConflict)) throw error;
          json(res, 409, { error: error.message });
        }
        return true;
      }
    }

    if (p === "/api/slash" && req.method === "POST") {
      const body = await readBody(req);
      const cwd = String(body.cwd || process.cwd());
      const command = String(body.command || "").trim();
      if (!command.startsWith("/")) return json(res, 400, { error: "command must start with /" }), true;
      json(res, 200, await runSlash(cwd, command, { waitMs: Number(body.waitMs) || 9000 }));
      return true;
    }

    if (p === "/api/mcp/probe" && req.method === "POST") {
      const body = await readBody(req);
      const timeout = Math.min(Math.max(Number(body.timeoutMs) || 15000, 1000), 60000);
      json(res, 200, await probeServer(body.server ?? {}, timeout));
      return true;
    }

    /* ---------------- skills ---------------- */

    const skillAction = req.method === "POST" && ["/api/skills/open-folder", "/api/skills/install", "/api/skills/remove"].includes(p);
    if (skillAction || (p === "/api/skills" && req.method === "GET")) {
      const cwd = url.searchParams.get("cwd");
      const project = cwd && path.isAbsolute(cwd)
        ? projectForSession({ cwd: path.resolve(cwd) }, (await readControl()).projects)?.path
        : undefined;
      if (!skillAction) {
        const skills = await listManageableSkills(project, url.searchParams.get("refresh") === "1");
        json(res, 200, { skills });
        return true;
      }
      const body = await readBody(req, 16_384);
      if (p === "/api/skills/install") {
        if (typeof body?.spec !== "string") return json(res, 400, { error: "Choose a Pi package." }), true;
        await installSkill(body.spec.trim(), body.allowScripts === true, project);
        json(res, 200, { ok: true });
        return true;
      }
      if (typeof body?.name !== "string" || typeof body.filePath !== "string") {
        return json(res, 400, { error: "Choose a discovered skill." }), true;
      }
      if (p === "/api/skills/remove") {
        json(res, 200, { ok: true, ...await removeSkill(body.name, body.filePath, project) });
      } else {
        await openSkillFolder(body.name, body.filePath, project ?? os.homedir());
        json(res, 200, { ok: true });
      }
      return true;
    }

    /* ---------------- built-in tools + plugins ---------------- */

    if (p === "/api/providers/check" && req.method === "POST") {
      const body = await readBody(req, 16384);
      const selected = slots.get(body.key);
      if (body.key && !selected) throw Error("Reopen the active conversation.");
      if (selected?.reloadingPackages) throw Error("Pi is loading extensions. Try again in a moment.");
      const runtime = selected?.bridge.session?.modelRuntime ?? await createModelRuntime();
      const result = await checkProvider(runtime, String(body.provider || ""), selected?.bridge.offline ?? !!process.env.PI_OFFLINE);
      json(res, 200, result);
      return true;
    }
    if (p === "/api/providers/accounts" && req.method === "POST") {
      const body = await readBody(req, 4096);
      const provider = String(body.provider || "");
      if (!["activate", "rename", "forget"].includes(body.action)) throw Error("Choose an account action.");
      const selected = slots.get(body.key);
      if (body.key && !selected) throw Error("Reopen the active conversation.");
      const runtime = selected?.bridge.session?.modelRuntime ?? await createModelRuntime();
      if (!runtime.getProvider(provider)) throw Error("Reload the provider list and try again.");
      requireNoLogin(provider);
      if (body.action === "activate") requireIdleProvider(provider);
      await changeAccount(provider, body.expected, { action: body.action, id: body.id, name: body.name });
      if (body.action === "activate") {
        invalidatePlanUsage();
        await runtime.refresh({ providers: [provider], allowNetwork: false, signal: AbortSignal.timeout(15_000) }).catch(() => {});
        for (const slot of slots.values()) {
          if (slot.bridge.session?.modelRuntime.getProvider(provider)) refreshCatalog(slot, provider);
        }
      }
      json(res, 200, { ok: true });
      return true;
    }
    if (p === "/api/providers/login" && req.method === "POST") {
      res.setHeader("Cache-Control", "no-store");
      const body = await readBody(req, 16_384);
      if (body.action !== "start") {
        json(res, 200, continueLogin(body));
        return true;
      }
      const selected = slots.get(body.key);
      if (selected?.reloadingPackages) throw Error("Pi is loading extensions. Try again in a moment.");
      const session = selected?.bridge.session;
      const runtime = session?.modelRuntime ?? await createModelRuntime();
      const provider = String(body.provider || "");
      requireIdleProvider(provider);
      const state = beginLogin(runtime, provider, body.method,
        () => (session?.settingsManager ?? SettingsManager.create(process.cwd(), AGENT_DIR, { projectTrusted: false })).getOrCreateDeviceId(),
        changed => {
          if (selected) selected.authenticating = Math.max(0, (selected.authenticating ?? 1) - 1);
          if (changed) invalidatePlanUsage();
          if (changed) for (const slot of slots.values()) {
            if (slot.bridge.session?.modelRuntime.getProvider(provider)) refreshCatalog(slot, provider);
          }
        }, body.accountName === undefined ? undefined : {
          name: body.accountName, expected: body.expected,
          checkIdle: () => requireIdleProvider(provider, selected),
        }, body.method === "logout" ? {
          expected: body.expected,
          checkIdle: () => requireIdleProvider(provider, selected),
        } : undefined);
      if (selected) selected.authenticating = (selected.authenticating ?? 0) + 1;
      json(res, 200, state);
      return true;
    }
    if (p === "/api/providers") {
      if (req.method === "GET") {
        const selected = slots.get(url.searchParams.get("key") || "");
        let providers: ProviderStatus[] | null = null;
        if (selected) providers = await selected.bridge.send({ type: "get_providers" }, 15_000).then((data: any) => data.providers).catch(() => null);
        res.setHeader("Cache-Control", "no-store");
        json(res, 200, { providers: await withProviderAccounts(providers ?? await listProviders()) });
        return true;
      }
      if (req.method === "POST") {
        const body = await readBody(req, 8192);
        invalidatePlanUsage();
        requireIdleProvider(body.provider);
        const result = await setProviderKey(String(body.provider || ""), String(body.key || ""));
        await Promise.all([...slots.values()].map(slot => slot.bridge.send({ type: "refresh_models" }, 20_000).catch(() => {})));
        json(res, 200, result);
        return true;
      }
      if (req.method === "DELETE") {
        invalidatePlanUsage();
        requireIdleProvider(url.searchParams.get("provider"));
        const result = await removeProviderKey(String(url.searchParams.get("provider") || ""));
        await Promise.all([...slots.values()].map(slot => slot.bridge.send({ type: "refresh_models" }, 20_000).catch(() => {})));
        json(res, 200, result);
        return true;
      }
      json(res, 405, { error: "Method not allowed" }); return true;
    }

    if (p === "/api/permissions") {
      const key = url.searchParams.get("key");
      const slot = key ? slots.get(key) : undefined;
      if (req.method === "PUT") {
        const body = await readBody(req, 64 * 1024);
        if (!slot || slots.get(key!) !== slot) { json(res, 409, { error: "Session changed. Reopen permissions." }); return true; }
        try {
          if (body.scope === "project") {
            const toolPolicy = await slot.bridge.setProjectPolicy(body, [...slots.values()].map(s => s.bridge));
            for (const live of slots.values()) if (live.terminal) hasTerminal(live);
            json(res, 200, { toolPolicy });
            return true;
          }
          const toolPolicy = slot.bridge.setToolMode(body.mode, body.sessionId);
          hasTerminal(slot);
          broadcast(slot, { type: "tool_policy_changed", sessionId: body.sessionId, toolPolicy });
          json(res, 200, { toolPolicy });
        } catch (error) { json(res, 409, { error: (error as Error).message }); }
        return true;
      }
      const cwd = slot?.cwd || url.searchParams.get("cwd") || process.cwd();
      const settings = await readSettings();
      const byKey = new Map(settings.settings.map(s => [s.key, s.value]));
      const trustStore = new ProjectTrustStore(AGENT_DIR);
      json(res, 200, {
        trust: {
          stored: trustStore.get(cwd),
          default: byKey.get("defaultProjectTrust") ?? "ask",
          requiresDecision: hasTrustRequiringProjectResources(cwd),
        },
        tools: {
          selection: byKey.get("defaultTools") ?? null,
          active: slot?.bridge.session?.getActiveToolNames() ?? null,
        },
      });
      return true;
    }

    if (p === "/api/tools") {
      const key = url.searchParams.get("key");
      const slot = key ? slots.get(key) : undefined;
      const live = slot?.bridge.session?.getActiveToolNames() ?? null;
      json(res, 200, { tools: await listBuiltinTools(), live });
      return true;
    }

    if (p === "/api/plugins") {
      const project = projectForSession({ cwd: url.searchParams.get("cwd") || "" }, (await readControl()).projects);
      const cwd = project?.path || url.searchParams.get("cwd") || process.cwd();
      const packages = await listPackages(cwd);
      const settings = await readSettings();
      json(res, 200, {
        packages,
        projectTrusted: !!project && canManageProjectPackages(cwd),
        extensions: settings.settings.find((s) => s.key === "extensions")?.value ?? [],
      });
      return true;
    }

    json(res, 404, { error: "not found" });
    return true;
  } catch (err: any) {
    json(res, 500, { error: String(err?.message ?? err) });
    return true;
  }
}

const managedPi = process.platform === "win32" && !!process.env.OMP_DESKTOP_TOKEN &&
  process.env.OMP_MANAGED_PI === "1" && !process.env.OMP_INSTALLER_PAYLOAD;
let piUpdate: { running: boolean; detail?: string; ready?: string; error?: string } = { running: false };
let activeMutations = 0;
let server: http.Server;
const onRequest: http.RequestListener = (req, res) => {
  let url: URL;
  try {
    url = new URL(req.url || "/", process.env.OMP_DESKTOP_TOKEN ? `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}` : `http://${req.headers.host || "localhost"}`);
  } catch {
    json(res, 400, { error: 'Invalid request URL.' }); return;
  }
  if (url.pathname.startsWith('/api/') && !loopbackApiRequest(req.headers.host, req.headers.origin)) {
    json(res, 403, { error: 'A same-origin loopback session is required.' }); return;
  }
  if(!desktopAccess(req,res,url,process.env.OMP_DESKTOP_TOKEN))return;
  if (desktopUpdates.installing && req.method !== 'GET') { json(res,409,{error:'The app is restarting to install an update.'}); return; }
  if (url.pathname === "/api/desktop/pi-update") {
    if (req.method === "GET") { json(res, 200, { managed: managedPi, ...piUpdate }); return; }
    if (!managedPi || req.method !== "POST") { json(res, 405, { error: "Pi updates require the Windows desktop app." }); return; }
    void readBody(req, 1024).then(body => {
      if (body?.action !== "update" || typeof body.version !== "string" || !/^\d+\.\d+\.\d+$/.test(body.version)) {
        json(res, 400, { error: "Check for Pi updates before installing." }); return;
      }
      if (desktopUpdates.installing) { json(res, 409, { error: "Wait for the app update to finish." }); return; }
      if (!piUpdate.running && !piUpdate.ready) {
        piUpdate = { running: true, detail: "Preparing Pi update…" };
        void updatePi(detail => { piUpdate.detail = detail; }, { expected: body.version }).then(result => {
          piUpdate = { running: false, ready: result.version };
        }, error => {
          piUpdate = { running: false, error: error instanceof Error && !("code" in error)
            ? error.message : "Pi couldn’t be updated. Check disk space and try again." };
        });
      }
      json(res, 202, { managed: true, ...piUpdate });
    }).catch(() => json(res, 400, { error: "Invalid Pi update request." }));
    return;
  }
  if (url.pathname === '/api/app-release' && req.method === 'GET') { json(res,200,{ ...appRelease(), piVersion: PI_SDK_VERSION }); return; }
  if (url.pathname === '/api/project-folders' && req.method === 'GET') {
    void projectFolders(url.searchParams.get('path') || undefined).then(data=>json(res,200,data)).catch(error=>json(res,400,{error:error.message}));return;
  }
  if (process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD && url.pathname === '/api/desktop/folder' && req.method === 'POST') {
    void readBody(req,8192).then(body=>pickDesktopFolder(typeof body.directory === 'string' ? body.directory : undefined)).then(data=>json(res,200,data)).catch(error=>json(res,400,{error:error.message}));return;
  }
  if (process.env.OMP_DESKTOP_TOKEN && url.pathname === '/api/desktop/visible-chat' && req.method === 'POST') {
    void readBody(req, 8192).then(body => {
      visibleDesktopChat = typeof body.key === 'string' ? body.key : null;
      json(res, 200, { ok: true });
    }).catch(() => json(res, 400, { error: "Invalid chat." }));
    return;
  }
  if (process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD && url.pathname === '/api/desktop/notifications') {
    void (async () => {
      if (req.method === 'GET') return json(res, 200, { ...await desktopNotificationStatus(), options: await notificationPreferences() });
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      const body = await readBody(req, 1024);
      if (body.options) return json(res, 200, { options: await notificationPreferences(body.options) });
      if (typeof body?.enabled !== 'boolean') return json(res, 400, { error: 'Choose whether to enable notifications.' });
      json(res, 200, { ...await desktopNotificationStatus(body.enabled), options: await notificationPreferences() });
    })().catch(error => json(res, 400, { error: error.message }));
    return;
  }
  if (process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD && url.pathname === '/api/desktop/tray-action' && req.method === 'POST') {
    void (async()=>{
      const body = await readBody(req,8192);
      if (!['show','new','settings','quit','dismiss','ready','chat'].includes(body.action)) throw Error('Invalid tray action.');
      let session;
      if(body.action === 'chat') {
        const data = await refreshNativeTray();
        session = [...data.running,...data.recent].find(row=>body.key ? row.key===body.key : body.path && row.path===body.path);
        if(!session) throw Error('This chat is no longer available. Refresh the tray.');
      }
      process.stdout.write('OMP_DESKTOP_TRAY_ACTION '+JSON.stringify({action:body.action,session})+'\n');json(res,200,{ok:true});
    })().catch(error=>json(res,400,{error:error.message}));return;
  }
  if (process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD && url.pathname === '/api/desktop/updates') {
    void (async () => {
      if (req.method === 'GET') return json(res,200,await desktopUpdates.status());
      if (req.method !== 'POST') return json(res,405,{error:'Method not allowed.'});
      const body = await readBody(req,1024);
      const running = () => piUpdate.running || folderChooserOpen() || activeMutations > 0 || hasActiveWork();
      json(res,200,await desktopUpdates.action(String(body.action),running,body.automatic === true));
    })().catch(error => json(res,409,{error:error.message}));
    return;
  }
  const mutation = req.method !== 'GET' && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/desktop/');
  if (mutation) activeMutations++;
  if(process.env.OMP_DESKTOP_TOKEN && url.pathname==='/api/desktop/tray' && req.method==='GET') {
    void refreshNativeTray().then(data=>json(res,200,data)).catch(()=>json(res,500,{error:'Could not refresh tray sessions'}));return;
  }
  if (desktopWindowRequest(req, res, url, hasActiveWork)) return;
  handleApi(req, res, url).then((handled) => {
    if (!handled) serveStatic(res, url.pathname);
  }).catch((err) => json(res, 500, { error: String(err) })).finally(() => { if (mutation) activeMutations--; });
};

export function startServer(existing?: http.Server) {
  server = existing ?? http.createServer();
  server.on("request", onRequest);
  if (process.platform === "win32" && process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD) {
    const power = setInterval(() => {
      if (!stopping && [...slots.values()].some(slot =>
        (slot.bridge.session?.isStreaming && !waitingFor(slot)) || slot.state?.backgroundJobs
      )) wakeWhileWorking();
    }, 15_000);
    power.unref();
    server.once("close", () => clearInterval(power));
  }
  const sweep = setInterval(() => void releaseInactive().catch(error => log(error.message)), 60_000);
  sweep.unref();
  const backups = setInterval(() => {
    if (stopping || desktopUpdates.installing) return;
    if (![...slots.values()].some(busy)) void runScheduledBackup();
  }, 15000);
  backups.unref();
  server.once("close", () => clearInterval(backups));
  server.once("close", () => clearInterval(sweep));
  if (existing) return onRequest;
  server.listen(PORT, HOST, () => {
    log(`listening http://${HOST}:${PORT}`);
    if(process.env.OMP_DESKTOP_TOKEN)process.stdout.write("OMP_DESKTOP_READY "+JSON.stringify({port:(server.address() as import("node:net").AddressInfo).port})+"\n");
    log(`pi runtime: SDK ${PI_SDK_VERSION} in-process; CLI ${piDisplay()}`);
    log(`agent dir:  ${AGENT_DIR}`);
  });
}

if (import.meta.main) startServer();

let stopping=false;
async function shutdown(hostLost = false) {
  if(stopping)return;stopping=true;
  log("shutting down");
  for (const slot of slots.values()) {
    // A native host crash closes stdin without first requesting shutdown.
    // Only that case leaves saved PTYs available for a short reconnection.
    slot.terminal?.dispose(true, hostLost);
    slot.terminal = undefined;
  }
  await Promise.allSettled([...slots.values()].map((s) => s.bridge.stop(2500)));
  if(trayTimer)clearInterval(trayTimer);
  await stopNativeOperations();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

if(process.env.OMP_DESKTOP_TOKEN){
  // Keep the native status current even before the popup has been opened.
  // An idle, unopened tray on Windows/macOS needs no session history scan.
  const refresh = () => void refreshNativeTray().catch(() => {});
  trayTimer = setInterval(() => {
    if (process.platform === "linux" || slots.size || lastTrayState) refresh();
  }, 5000);
  trayTimer.unref();
  if (process.platform === "linux") refresh();
  const input = createInterface({ input: process.stdin });
  input.on('line', line => {
    if(line === 'shutdown') void shutdown();
    else if(line.startsWith('update ')) {
      try { void desktopUpdates.receive(JSON.parse(line.slice(7))).catch(error=>log(error.message)); } catch {}
    }
    else if(line.startsWith('folder ')) { try { receiveDesktopFolder(JSON.parse(line.slice(7))); } catch {} }
    else if(line.startsWith('notification ')) { try { receiveDesktopNotification(JSON.parse(line.slice(13))); } catch {} }
  });
  input.on('close',()=>void shutdown(true));
}
