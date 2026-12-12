import { reviewWorkspace } from "./workspace-review.ts";
import {desktopTrayData} from "./desktop-tray.ts";
import { createInterface } from 'node:readline';
import { appRelease, desktopUpdates } from './desktop-updates.ts';
import { projectFolders, pickDesktopFolder, receiveDesktopFolder, folderChooserOpen } from './folder-picker.ts';
import {desktopAccess} from "./desktop.ts";
import { AgentNotificationEvents, desktopNotificationStatus, receiveDesktopNotification, sendAgentNotification } from "./desktop-notifications.ts";
import { desktopSetupStatus, completeDesktopSetup, desktopSetupInstallStatus, startDesktopSetupInstall } from './desktop-setup.ts';
import { json, readBody, serveStatic, desktopWindowRequest } from "./desktop-http.ts";
import os from "node:os";
import {listEditorFiles,readEditorFile,saveEditorFile,reportedFileRoots} from "./editor.ts";
import {projectSuggestions}from"./suggestions.ts";
import{projectForSession}from"../../shared/workspace.ts";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { PI_BINARY, piArgs, piDisplay } from "./pi.ts";
import { SdkBridge } from "./sdk-bridge.ts";
import { listProviders, setProviderKey, removeProviderKey, type ProviderStatus } from "./providers.ts";
import { VERSION as PI_SDK_VERSION, ProjectTrustStore, hasTrustRequiringProjectResources } from "@earendil-works/pi-coding-agent";
import { listSessions, deleteSession, AGENT_DIR, SESSIONS_DIR, customSessionDir } from "./sessions.ts";
import { readConfig, writeConfig } from "./config.ts";
import { readSettings, setSetting, resetSetting } from "./settings.ts";
import { readMcp, writeMcp, probeServer } from "./mcp.ts";
import { discoverMcp, importMcp } from "./mcp-discovery.ts";
import { installSkill, listManageableSkills, openSkillFolder, removeSkill } from "./skills.ts";
import { listBuiltinTools } from "./tools.ts";
import { runSlash } from "./slash.ts";
import { openSessionFile, readChatSnapshot } from "./snapshot.ts";
import { marketplace } from "./marketplace.ts";
import { readControl, writeControl, validateControl } from "./control.ts";
import { discoverProviderModels, readModelConfig, removeProvider, saveProvider } from "./model-config.ts";
import { usagePricing } from "./usage-pricing.ts";
import { providerFavicon } from "./provider-favicon.ts";
import { isProviderWebsiteHost, providerWebsiteHost } from "../../shared/provider-website.ts";
import { runtimeInfo, runtimeUsage, rpcCatalog } from "./runtime.ts";
import { includeConnectedPlanAccounts, listConnectedPlanAccounts, planUsage } from "./plan-usage.ts";
import { classifyRequest } from "./classifier.ts";
import { contextFiles, contextFile, projectActivity } from "./workspace-features.ts";
import { canManageProjectPackages, listPackages, packageAction, searchPackages, packageConfig } from "./packages.ts";
import { createProject } from "./projects.ts";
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
  startupError?: Error;
  detachedAt?: number;
  commands?: number;
  exports?: Map<string, string>;
  host?: HostRpcAdapter;
  hostEnabled?: boolean;
  login?: { providerId: string; hasAuthLink: boolean };
}
const slots = new Map<string, Slot>();
let trayRecent: ReturnType<typeof listSessions> | undefined;
let trayRecentAt=0, lastTrayState="";
let trayTimer: ReturnType<typeof setInterval> | undefined;
async function refreshNativeTray(){
  if(!trayRecent || Date.now()-trayRecentAt>15000){trayRecent=listSessions();trayRecentAt=Date.now();}
  const data=desktopTrayData(await trayRecent,slots);
  const serialized=JSON.stringify(data);
  if(serialized!==lastTrayState){lastTrayState=serialized;process.stdout.write('OMP_DESKTOP_TRAY '+serialized+'\n');}
  return data;
}
const startingBridges = new Map<string, Promise<Slot>>();

function log(...args: any[]) {
  console.log("[omp-fe]", ...args);
}

function writeEvent(res: http.ServerResponse, line: string) {
  if (res.destroyed || res.writableEnded) return;
  // A single snapshot may be larger than the socket watermark. Bound queued
  // writes behind it. EventSource reconnects with a fresh snapshot and dialogs.
  if (res.writableNeedDrain && res.writableLength > 4 * 1024 * 1024) {
    res.destroy();
    return;
  }
  try { res.write(line); } catch { res.destroy(); }
}

function broadcast(slot: Slot, rec: any) {
  if (!slot.subscribers.size) return;
  const line = `data: ${JSON.stringify(rec)}\n\n`;
  for (const res of slot.subscribers) writeEvent(res, line);
}

function busy(slot: Slot) {
  const session = slot.bridge.session;
  return !!(slot.initializing || slot.routingAbort || slot.login || slot.replay.dialogs.size ||
    slot.bridge.busy || (session && (!session.isIdle || session.isRetrying || session.isBashRunning ||
    session.pendingMessageCount > 0)));
}

// Only saved, detached chats can age out. Never evict a pending question,
// in-memory chat, background job, unsaved draft owner or running operation.
const retained = new Map<string, number>();
async function releaseInactive() {
  const now = Date.now();
  for (const [key, until] of retained) if (until <= now) retained.delete(key);
  for (const [key, slot] of slots) {
    const session = slot.bridge.session;
    if (!session?.sessionFile || !session.sessionManager.isPersisted() || !slot.detachedAt ||
        now - Math.max(slot.detachedAt, slot.bridge.lastActivity) < 10 * 60_000) continue;
    const file = session.sessionFile;
    if (retained.has(key) || busy(slot) || slot.subscribers.size || slot.commands) continue;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.size || slots.get(key) !== slot || slot.subscribers.size || slot.commands ||
        retained.has(key) || busy(slot) || slot.bridge.session?.sessionFile !== file ||
        !slot.detachedAt || now - Math.max(slot.detachedAt, slot.bridge.lastActivity) < 10 * 60_000) continue;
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
    const decision = await classifyRequest(routing, message, slot.cwd, signal);
    signal.throwIfAborted();
    await routeToTarget(slot, decision.target, decision.branch.label, routing.name, {
      classifier: routing.classifier, durationMs: decision.durationMs, usage: decision.usage,
    });
  } catch (error) {
    // Stop cancels the entire prompt, including any fallback model request.
    signal.throwIfAborted();
    if (!routing.fallback?.provider || !routing.fallback.modelId) throw error;
    await routeToTarget(slot, routing.fallback, "Fallback", routing.name, {
      classifier: routing.classifier, classifierError: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Event-driven routing switches (afterEdit/retryOn); best effort, never blocks the run. */
async function maybeAutoRoute(slot: Slot, field: "afterEdit" | "retryOn") {
  if (slot.routingAbort) return;
  try {
    const config = await readControl();
    const target = config.routing.enabled ? (config.routing as any)[field] : null;
    if (!target?.provider || !target?.modelId) return;
    await routeToTarget(slot, target, field === "afterEdit" ? "After edit" : "Retry", config.routing.name, { classifier: config.routing.classifier });
  } catch { /* model switching must not break the running turn */ }
}

async function ensureBridge(key: string, cwd: string, sessionPath?: string, args?: string[]): Promise<Slot> {
  const pending = startingBridges.get(key);
  if (pending) return pending;
  const starting = startBridge(key, cwd, sessionPath, args).finally(() => {
    if (startingBridges.get(key) === starting) startingBridges.delete(key);
  });
  startingBridges.set(key, starting);
  return starting;
}

async function startBridge(key: string, cwd: string, sessionPath?: string, args?: string[]): Promise<Slot> {
  const existing = slots.get(key);
  if (existing?.bridge.alive && !existing.startupError) return existing;
  if (existing?.startupError) await existing.bridge.stop();
  if (sessionPath) {
    const owner = [...slots.values()].find(candidate =>
      candidate.bridge.alive && !candidate.startupError && candidate.cwd === cwd &&
      candidate.bridge.session?.sessionFile === sessionPath);
    if (owner) return owner;
  }
  if (sessionPath && args?.includes('--no-session')) throw Error('Saved chats require session persistence. Remove --no-session from Launch flags before opening a saved chat.');

  const bridge = new SdkBridge(key, cwd);
  const slot: Slot = { bridge, cwd, subscribers: new Set(), state: null, startedAt: Date.now(), replay: new UiReplay() };
  if (process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD) {
    slot.notificationEvents = new AgentNotificationEvents();
  }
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
    if (rec.type === "background_jobs") slot.state = { ...slot.state, backgroundJobs: rec.count };
    if (rec.type === "agent_settled") slot.state = {
      ...slot.state, isStreaming: false, isSettled: true, isCompacting: false, isRetrying: false,
      pendingMessageCount: bridge.session?.pendingMessageCount ?? 0,
    };
    if (rec.type === "tool_execution_end" && !rec.isError && ["edit", "write"].includes(rec.toolName)) void maybeAutoRoute(slot, "afterEdit");
    if (rec.type === "auto_retry_start") void maybeAutoRoute(slot, "retryOn");
    const notification = slot.notificationEvents?.accept(rec);
    if (notification) sendAgentNotification(notification, slot.subscribers.size === 0);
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
      if (notification) sendAgentNotification(notification, slot.subscribers.size === 0);
    }
    broadcast(slot, slot.replay.accept(rec));
  });
  bridge.on("exit", (info: any) => {
    slot.host?.dispose();
    broadcast(slot, { type: "bridge_exit", ...info });
    if (slots.get(key) === slot) slots.delete(key);
    log("bridge exited", key, info);
  });
  bridge.on("stderr", (s: string) => {
    if (process.env.OMP_FE_DEBUG) process.stderr.write(s);
  });

  const flags = [...validateGuiLaunchArgs(args ?? [])];
  bridge.start({ cwd, args: flags });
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
  }).finally(() => { slot.initializing = undefined; });
  return slot;
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const p = url.pathname;
  if (!p.startsWith("/api/")) return false;

  try {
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
    if (p === '/api/desktop/setup' || p === '/api/desktop/setup/install') {
      if (!process.env.OMP_DESKTOP_TOKEN || !process.env.OMP_DESKTOP_DATA) {
        json(res, 404, { error: 'Desktop setup is unavailable.' }); return true;
      }
      if (p.endsWith('/install') && req.method === 'POST') json(res, 202, startDesktopSetupInstall());
      else if (p.endsWith('/install') && req.method === 'GET') json(res, 200, desktopSetupInstallStatus());
      else if (p.endsWith('/install')) json(res, 405, { error: 'Method not allowed' });
      else if (req.method === 'GET') json(res, 200, await desktopSetupStatus());
      else if (req.method === 'POST') { await completeDesktopSetup(); json(res, 200, { completed: true }); }
      else json(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (p === "/api/workspace-review" && req.method === "POST") {
      const body = await readBody(req, 16384);
      const slot = slots.get(String(body.key));
      const session = slot?.bridge.session;
      if (!slot || !session || session.sessionId !== body.sessionId) throw Error("Reopen the active conversation.");
      if (!session.settingsManager.isProjectTrusted()) throw Error("Git review requires a trusted project.");
      const project = projectForSession({ cwd: slot.cwd }, (await readControl()).projects);
      if (!project || path.relative(project.path, slot.cwd)) throw Error("Open a registered project at its repository root.");
      try {
        json(res, 200, await reviewWorkspace(slot.cwd, body.create === true));
      } catch (error: any) {
        json(res, 400, { error: error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
          ? "This diff is too large to display here. Open it in your Git client." : error.message });
      }
      return true;
    }
    if(p==='/api/files'||p==='/api/file'){
      if(req.method!=='GET'&&!(p==='/api/file'&&req.method==='PUT')){json(res,405,{error:'Method not allowed'});return true;}
      const body=req.method==='PUT'?await readBody(req):{},key=String(body.key||url.searchParams.get('key')||''),slot=slots.get(key);
      if(!slot){json(res,404,{error:'No active chat workspace.'});return true;}
      const snapshot=await readChatSnapshot(slot.bridge),roots=reportedFileRoots(slot.cwd,snapshot.messages),requested=path.resolve(slot.cwd,String(body.path||url.searchParams.get('path')||slot.cwd));
      try{const data=p==='/api/files'?await listEditorFiles(roots,requested,url.searchParams.get('q')||'',Number(url.searchParams.get('offset')||0)):req.method==='PUT'?await saveEditorFile(roots,requested,String(body.content??''),String(body.version||'')):await readEditorFile(roots,requested);json(res,200,{...data,roots});}
      catch(error:any){json(res,400,{error:error.message});}return true;
    }
    if (p === "/api/health") {
      json(res, 200, { ok: true, pi: `pi SDK ${PI_SDK_VERSION} (in-process)`, cli: piDisplay(), agentDir: AGENT_DIR, sessionsDir: customSessionDir() ?? SESSIONS_DIR, bridges: [...slots.keys()] });
      return true;
    }

    if (p === "/api/control") {
      if (req.method === "GET") json(res, 200, await readControl());
      else if (req.method === "PUT") {
        const current = await readControl();
        const body = await readBody(req);
        json(res, 200, await writeControl({ ...current, ...body }));
      } else json(res, 405, { error: "Method not allowed" });
      return true;
    }
    if(p==="/api/suggestions"&&req.method==="POST"){
      const body=await readBody(req),slot=slots.get(String(body.key));if(!slot){json(res,200,{eligible:false,suggestions:[]});return true;}
      const control=await readControl();if(!projectForSession({cwd:slot.cwd},control.projects)){json(res,200,{eligible:false,suggestions:[]});return true;}
      const snapshot=await readChatSnapshot(slot.bridge);if(snapshot.state?.isStreaming || snapshot.state?.isSettled === false){json(res,200,{eligible:false,suggestions:[]});return true;}
      const messageText=(m:any)=>typeof m.content==='string'?m.content:(m.content||[]).filter((b:any)=>b.type==='text').map((b:any)=>b.text).join('\n');
      const files=(await contextFiles(slot.cwd)).filter(f=>f.scope==='project'&&f.exists&&!/prompts[\\/]/.test(f.name)).slice(0,2);
      const transcript=snapshot.messages.filter((m:any)=>['user','assistant'].includes(m.role)&&messageText(m).trim()).slice(-4);
      if(!files.length&&!transcript.some((m:any)=>m.role==='assistant')){json(res,200,{eligible:false,suggestions:[]});return true;}
      const contexts = await Promise.all(files.filter(file => file.enabled).map(async file => {
        const document = await contextFile(slot.cwd, file.id);
        return "text" in document ? file.name + "\n" + document.text.slice(0, 1600) : "";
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
      json(res,200,await projectSuggestions(slot.cwd,context,mode,role,model));return true;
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
      json(res, 200, await packageAction(body, project?.path || cwd || process.cwd()));
      return true;
    }
    if (p === "/api/packages/marketplace" && req.method === "GET") {
      json(res, 200, { listings: await marketplace(url.searchParams.get("refresh") === "1") });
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
        json(res, 200, await packageConfig(cwd, source, scope, String(body.text ?? "")));
        return true;
      }
      json(res, 405, { error: "Method not allowed" }); return true;
    }
    if (p === "/api/context") {
      json(res, 200, { files: await contextFiles(url.searchParams.get("cwd") || process.cwd()) });
      return true;
    }
    if (p === "/api/context/file") {
      const body = req.method === "PUT" ? await readBody(req) : {};
      json(res, 200, await contextFile(String(body.cwd || url.searchParams.get("cwd") || process.cwd()), String(body.id || url.searchParams.get("id") || ""), req.method === "PUT" && typeof body.text==="string" ? body.text : undefined, body.enabled));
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
      if (req.method === "PUT") json(res, 200, await saveProvider(await readBody(req)));
      else if (req.method === "DELETE") json(res, 200, await removeProvider(url.searchParams.get("provider") ?? ""));
      else json(res, 200, await readModelConfig());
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
    if (p === "/api/runtime") {
      const selected = slots.get(url.searchParams.get("key") || "");
      const [runtime, providers, stats, state] = await Promise.all([
        runtimeInfo([...slots].map(([key, s]) => ({ key, cwd: s.cwd, alive: s.bridge.alive, startedAt: s.startedAt }))),
        listProviders().catch(() => []),
        selected?.bridge.send({ type: "get_session_stats" }).catch(() => null),
        selected?.bridge.send({ type: "get_state" }).catch(() => null),
      ]);
      json(res, 200, { ...runtime, providers, stats, state: state && { model: state.model, isStreaming: state.isStreaming, isSettled: state.isSettled, messageCount: state.messageCount, pendingMessageCount: state.pendingMessageCount, contextUsage: state.contextUsage }, lastRouting: selected?.lastRouting });
      return true;
    }
    if (p === "/api/usage") {
      json(res, 200, await runtimeUsage(url.searchParams.get("tz") || "UTC",url.searchParams.get("published")==="1"));
      return true;
    }
    if (p === "/api/usage/pricing" && req.method === "GET") {
      const usage = await runtimeUsage(url.searchParams.get("tz") || "UTC");
      res.setHeader("cache-control", "no-store");
      json(res, 200, await usagePricing(usage.byModel ?? []));
      return true;
    }
    if (p === "/api/plan-usage" && req.method === "GET") {
      const [snapshot, inventory] = await Promise.all([
        planUsage(),
        listConnectedPlanAccounts(),
      ]);
      res.setHeader("cache-control", "no-store");
      json(res, 200, includeConnectedPlanAccounts(snapshot, inventory));
      return true;
    }
    if (p === "/api/routing/preview" && req.method === "POST") {
      const body = await readBody(req);
      const config = validateControl({ ...(await readControl()), routing: body.routing }).routing;
      const selected = slots.get(String(body.key));
      if (!selected) throw new Error("Open a session before testing the classifier");
      json(res, 200, await classifyRequest(config, String(body.message || ""), selected.cwd));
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
      const live = [...slots.values()].map(slot => ({ state: slot.state }));
      json(res,200,{work:await overviewWork(sessions,live)});return true;
    }

    if (p === "/api/sessions/running" && req.method === "GET") {
      const paths = new Set<string>();
      for (const slot of slots.values()) {
        if (slot.bridge.alive && (slot.state?.isSettled === false || slot.state?.isStreaming || slot.state?.backgroundJobs > 0) && typeof slot.state.sessionFile === "string") {
          paths.add(slot.state.sessionFile);
        }
      }
      json(res, 200, { paths: [...paths] });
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
      const active = [...slots.values()].filter(slot => slot.bridge.session?.sessionFile === file);
      if (active.some(slot => slot.routingAbort || slot.state?.backgroundJobs > 0 || !slot.bridge.session?.isIdle)) {
        return json(res, 409, { error: "Finish the running work before deleting this chat." }), true;
      }
      await deleteSession(file);
      await Promise.all(active.map(slot => slot.bridge.stop()));
      json(res, 200, { ok: true });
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
      // Pi fork/clone changes the session held by the original bridge. Keep
      // that branch alive when the user reopens the original file.
      const current = slots.get(key)?.bridge.session?.sessionFile;
      const availableKey = current && body.sessionPath && current !== body.sessionPath
        ? `open:${crypto.randomUUID()}` : key;
      const slot = await ensureBridge(availableKey, cwd, body.sessionPath, body.args);
      slot.detachedAt = Date.now();
      json(res, 200, { key: slot.bridge.key, cwd, state: slot.state, ready: slot.bridge.ready, stderr: slot.bridge.stderrTail.slice(-2000) });
      return true;
    }

    if (p === "/api/bridge" && req.method === "DELETE") {
      const key = url.searchParams.get("key") || "";
      const slot = slots.get(key);
      if (slot) {
        await slot.bridge.stop();
        slots.delete(key);
      }
      json(res, 200, { ok: true });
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
      res.write(": connected\n\n");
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
      for (const record of slot.replay.snapshot()) writeEvent(res, `data: ${JSON.stringify(record)}\n\n`);
      // snapshot: state + transcript
      try {
        await slot.initializing;
        if (slot.startupError) throw slot.startupError;
        const snapshot = await readChatSnapshot(slot.bridge);
        slot.state = snapshot.state;
        if (!res.destroyed) res.write(`data: ${JSON.stringify({ type: "snapshot", ...snapshot, ready: slot.bridge.ready })}\n\n`);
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
    if (p === "/api/cmd" && req.method === "POST") {
      const body = await readBody(req);
      const slot = slots.get(String(body.key));
      if (!slot) return json(res, 404, { error: "no such bridge" }), true;
      slot.commands = (slot.commands ?? 0) + 1;
      try {
        await slot.initializing;
        if (slot.startupError) throw slot.startupError;
        if (body.cmd?.type === 'login') {
          throw Error('Provider sign-in with the Pi runtime uses API keys in Settings → Providers.');
        }
        if (body.cmd?.expectedSession && slot.bridge.session?.sessionId !== body.cmd.expectedSession) {
          throw new Error("The active conversation changed. Reopen session actions.");
        }
        if (body.cmd?.type === "abort") slot.routingAbort?.abort(new Error("Request cancelled"));
        if (body.cmd?.type === "prompt" && !String(body.cmd.message || "").startsWith("/")) {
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
        const data = await slot.bridge.send(body.cmd, body.timeoutMs ?? 120_000);
        if (body.cmd?.type === 'export_html' && data.path) {
          const id = crypto.randomUUID();
          (slot.exports ??= new Map()).set(id, data.path);
          data.downloadUrl = `/api/session-export?key=${encodeURIComponent(String(body.key))}&id=${id}`;
        }
        if (['new_session', 'switch_session', 'fork', 'clone', 'navigate_tree', 'compact'].includes(body.cmd?.type) && !data.cancelled && !data.aborted) {
          const snapshot = await readChatSnapshot(slot.bridge);
          slot.state = snapshot.state;
          broadcast(slot, { type: 'snapshot', ...snapshot });
          if (typeof (data.editorText ?? data.text) === 'string') broadcast(slot, slot.replay.accept({ type: 'extension_ui_request', method: 'set_editor_text', text: data.editorText ?? data.text }));
        }
        if (body.cmd?.type === "get_state") slot.state = data;
        json(res, 200, { ok: true, data });
      } catch (err: any) {
        json(res, 200, { ok: false, error: String(err?.message ?? err), code: err.code });
      } finally { slot.commands--; }
      return true;
    }

    if (p === "/api/ui" && req.method === "POST") {
      const body = await readBody(req);
      const slot = slots.get(String(body.key));
      if (!slot) return json(res, 404, { error: "no such bridge" }), true;
      slot.bridge.write({ type: "extension_ui_response", ...body.response });
      slot.replay.dialogs.delete(String(body.response?.id));
      json(res, 200, { ok: true });
      return true;
    }

    /* ---------------- settings (omp config surface) ---------------- */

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
        const servers = body.servers && typeof body.servers === "object" ? body.servers : {};
        const written = await writeMcp(scope, cwd, servers);
        json(res, 200, { ok: true, ...written });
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

    if (p === "/api/providers") {
      if (req.method === "GET") {
        const selected = slots.get(url.searchParams.get("key") || "");
        let providers: ProviderStatus[] | null = null;
        if (selected) providers = await selected.bridge.send({ type: "get_providers" }, 15_000).then((data: any) => data.providers).catch(() => null);
        json(res, 200, { providers: providers ?? await listProviders() });
        return true;
      }
      if (req.method === "POST") {
        const body = await readBody(req, 8192);
        const result = await setProviderKey(String(body.provider || ""), String(body.key || ""));
        await Promise.all([...slots.values()].map(slot => slot.bridge.send({ type: "refresh_models" }, 20_000).catch(() => {})));
        json(res, 200, result);
        return true;
      }
      if (req.method === "DELETE") {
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
        const body = await readBody(req, 1024);
        if (!slot || slots.get(key!) !== slot) { json(res, 409, { error: "Session changed. Reopen permissions." }); return true; }
        try {
          const toolPolicy = slot.bridge.setToolMode(body.mode, body.sessionId);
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
  if (url.pathname === '/api/app-release' && req.method === 'GET') { json(res,200,appRelease()); return; }
  if (url.pathname === '/api/project-folders' && req.method === 'GET') {
    void projectFolders(url.searchParams.get('path') || undefined).then(data=>json(res,200,data)).catch(error=>json(res,400,{error:error.message}));return;
  }
  if (process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD && url.pathname === '/api/desktop/folder' && req.method === 'POST') {
    void readBody(req,8192).then(body=>pickDesktopFolder(typeof body.directory === 'string' ? body.directory : undefined)).then(data=>json(res,200,data)).catch(error=>json(res,400,{error:error.message}));return;
  }
  if (process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD && url.pathname === '/api/desktop/notifications') {
    void (async () => {
      if (req.method === 'GET') return json(res, 200, await desktopNotificationStatus());
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      const body = await readBody(req, 1024);
      if (typeof body?.enabled !== 'boolean') return json(res, 400, { error: 'Choose whether to enable notifications.' });
      json(res, 200, await desktopNotificationStatus(body.enabled));
    })().catch(error => json(res, 400, { error: error.message }));
    return;
  }
  if (process.env.OMP_DESKTOP_TOKEN && !process.env.OMP_INSTALLER_PAYLOAD && url.pathname === '/api/desktop/tray-action' && req.method === 'POST') {
    void (async()=>{
      const body = await readBody(req,8192);
      if (!['show','settings','quit','dismiss','ready','chat'].includes(body.action)) throw Error('Invalid tray action.');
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
      const running = () => folderChooserOpen() || activeMutations > 0 || startingBridges.size > 0 ||
        [...slots.values()].some(busy) ||
        nativeJobs().some(job => job.status === 'running');
      json(res,200,await desktopUpdates.action(String(body.action),running,body.automatic === true));
    })().catch(error => json(res,409,{error:error.message}));
    return;
  }
  const mutation = req.method !== 'GET' && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/desktop/');
  if (mutation) activeMutations++;
  if(process.env.OMP_DESKTOP_TOKEN && url.pathname==='/api/desktop/tray' && req.method==='GET') {
    if(!trayTimer){trayTimer=setInterval(()=>{void refreshNativeTray().catch(()=>{});},5000);trayTimer.unref();}
    void refreshNativeTray().then(data=>json(res,200,data)).catch(()=>json(res,500,{error:'Could not refresh tray sessions'}));return;
  }
  if (desktopWindowRequest(req, res, url)) return;
  handleApi(req, res, url).then((handled) => {
    if (!handled) serveStatic(res, url.pathname);
  }).catch((err) => json(res, 500, { error: String(err) })).finally(() => { if (mutation) activeMutations--; });
};

export function startServer(existing?: http.Server) {
  server = existing ?? http.createServer();
  server.on("request", onRequest);
  const sweep = setInterval(() => void releaseInactive().catch(error => log(error.message)), 60_000);
  sweep.unref();
  server.once("close", () => clearInterval(sweep));
  if (existing) return;
  server.listen(PORT, HOST, () => {
    log(`listening http://${HOST}:${PORT}`);
    if(process.env.OMP_DESKTOP_TOKEN)process.stdout.write("OMP_DESKTOP_READY "+JSON.stringify({port:(server.address() as import("node:net").AddressInfo).port})+"\n");
    log(`pi runtime: SDK ${PI_SDK_VERSION} in-process; CLI ${piDisplay()}`);
    log(`agent dir:  ${AGENT_DIR}`);
  });
}

if (import.meta.main) startServer();

let stopping=false;
async function shutdown() {
  if(stopping)return;stopping=true;
  log("shutting down");
  await Promise.allSettled([...slots.values()].map((s) => s.bridge.stop(2500)));
  if(trayTimer)clearInterval(trayTimer);
  await stopNativeOperations();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

if(process.env.OMP_DESKTOP_TOKEN){
  const input = createInterface({ input: process.stdin });
  input.on('line', line => {
    if(line === 'shutdown') void shutdown();
    else if(line.startsWith('update ')) {
      try { void desktopUpdates.receive(JSON.parse(line.slice(7))).catch(error=>log(error.message)); } catch {}
    }
    else if(line.startsWith('folder ')) { try { receiveDesktopFolder(JSON.parse(line.slice(7))); } catch {} }
    else if(line.startsWith('notification ')) { try { receiveDesktopNotification(JSON.parse(line.slice(13))); } catch {} }
  });
  input.on('close',()=>void shutdown());
}
