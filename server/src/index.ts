import {desktopTrayData} from "./desktop-tray.ts";
import { createInterface } from 'node:readline';
import { appRelease, desktopUpdates } from './desktop-updates.ts';
import { projectFolders, pickDesktopFolder, receiveDesktopFolder, folderChooserOpen } from './folder-picker.ts';
import {desktopAccess} from "./desktop.ts";
import { AgentNotificationEvents, desktopNotificationStatus, receiveDesktopNotification, sendAgentNotification } from "./desktop-notifications.ts";
import { desktopSetupStatus, completeDesktopSetup, desktopSetupInstallStatus, startDesktopSetupInstall } from './desktop-setup.ts';
import { desktopInstallerStatus, installDesktopApplication, launchInstalledDesktop } from './desktop-installer.ts';
import os from "node:os";
import {listEditorFiles,readEditorFile,saveEditorFile,reportedFileRoots} from "./editor.ts";
import {projectSuggestions}from"./suggestions.ts";
import{projectForSession}from"../../shared/workspace.ts";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PI_BINARY, piArgs, piDisplay } from "./pi.ts";
import { SdkBridge } from "./sdk-bridge.ts";
import { listProviders, setProviderKey, removeProviderKey, type ProviderStatus } from "./providers.ts";
import { VERSION as PI_SDK_VERSION, ProjectTrustStore, hasTrustRequiringProjectResources } from "@earendil-works/pi-coding-agent";
import { listSessions, deleteSession, AGENT_DIR, SESSIONS_DIR } from "./sessions.ts";
import { readConfig, writeConfig } from "./config.ts";
import { readSettings, setSetting, resetSetting } from "./settings.ts";
import { readMcp, writeMcp, probeServer } from "./mcp.ts";
import { discoverMcp, importMcp } from "./mcp-discovery.ts";
import { installSkill, listManageableSkills, openSkillFolder, removeSkill } from "./skills.ts";
import { listBuiltinTools } from "./tools.ts";
import { runSlash } from "./slash.ts";
import { openSessionFile, readChatSnapshot } from "./snapshot.ts";
import { readControl, writeControl, validateControl } from "./control.ts";
import { readModelConfig, removeProvider, saveProvider } from "./model-config.ts";
import { usagePricing } from "./usage-pricing.ts";
import { providerFavicon } from "./provider-favicon.ts";
import { isProviderWebsiteHost, providerWebsiteHost } from "../../shared/provider-website.ts";
import { runtimeInfo, runtimeUsage, rpcCatalog } from "./runtime.ts";
import { includeConnectedPlanAccounts, listConnectedPlanAccounts, planUsage } from "./plan-usage.ts";
import { classifyRequest } from "./classifier.ts";
import { contextFiles, contextFile, projectActivity } from "./workspace-features.ts";
import { listPackages, packageAction, searchPackages, packageConfig } from "./packages.ts";
import { createProject } from "./projects.ts";
import {overviewWork} from "./overview.ts";
import {workspacePath} from "../../shared/workspace.ts";
import { UiReplay } from './ui-replay.ts';
import { validateGuiLaunchArgs } from '../../shared/launch-args.ts';
import { nativeDescriptor, nativeJobs, nativeJobOutput, runNativeOperation, cancelNativeOperation, nativeTerminal, stopNativeOperations } from './native-operations.ts';
import { HostRpcAdapter, GUI_HOST_TOOLS, GUI_HOST_SCHEMES } from './host-adapters.ts';
import { loopbackApiRequest } from './request-origin.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST = path.resolve(__dirname, "../../web/dist");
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

function json(res: http.ServerResponse, code: number, body: unknown) {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "content-length": buf.length, "cache-control": "no-store" });
  res.end(buf);
}

async function readBody(req: http.IncomingMessage, limit = 64 * 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function broadcast(slot: Slot, rec: any) {
  const line = `data: ${JSON.stringify(rec)}\n\n`;
  for (const res of slot.subscribers) {
    try {
      res.write(line);
    } catch {}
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
  if (existing && existing.bridge.alive) return existing;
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
    if(rec.type === "agent_start") slot.state={...slot.state,isStreaming:true};
    if(["agent_end","agent_settled"].includes(rec.type)) slot.state={...slot.state,isStreaming:false};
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
  // The SDK session initializes asynchronously in this process. Give it a short
  // grace period to catch immediate startup failures; full readiness is the
  // protocolReady probe inside initializing, which can wait on startup dialogs
  // (project trust) the GUI must answer.
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      if (bridge.alive) resolve();
      else reject(new Error("pi exited during startup: " + bridge.stderrTail.slice(-2000)));
    }, 300);
    bridge.once("exit", () => {
      clearTimeout(t);
      reject(new Error("pi exited during startup: " + bridge.stderrTail.slice(-2000)));
    });
  });

  // Return before initialization completes so the client can answer extension
  // startup questions (e.g. project trust) that gate the first get_state.
  slot.initializing = (async () => {
    await bridge.protocolReady;
    if (sessionPath) await openSessionFile(bridge, sessionPath);
    slot.state = await bridge.send({ type: 'get_state' }, 60_000);
  })();
  void slot.initializing.catch(error => broadcast(slot, slot.replay.accept({ type: 'bridge_error', message: error.message })));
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
    if (p === '/api/desktop/installer') {
      if (!process.env.OMP_DESKTOP_TOKEN || !process.env.OMP_INSTALLER_PAYLOAD) {
        json(res, 404, { error: 'Installer mode is unavailable.' }); return true;
      }
      if (req.method === 'GET') json(res, 200, await desktopInstallerStatus());
      else if (req.method === 'POST') {
        const body = await readBody(req, 1024);
        if (body.action === 'install') {
          const result = await installDesktopApplication(body.closeRunningApp === true);
          json(res, 200, { ...await desktopInstallerStatus(), requiresAppClose: result === "app-close-required" });
        } else if (body.action === 'launch') {
          await launchInstalledDesktop();
          json(res, 200, await desktopInstallerStatus());
        } else { json(res, 400, { error: 'Invalid installer action.' }); }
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
    if(p==='/api/files'||p==='/api/file'){
      if(req.method!=='GET'&&!(p==='/api/file'&&req.method==='PUT')){json(res,405,{error:'Method not allowed'});return true;}
      const body=req.method==='PUT'?await readBody(req):{},key=String(body.key||url.searchParams.get('key')||''),slot=slots.get(key);
      if(!slot){json(res,404,{error:'No active chat workspace.'});return true;}
      const snapshot=await readChatSnapshot(slot.bridge),roots=reportedFileRoots(slot.cwd,snapshot.messages),requested=path.resolve(slot.cwd,String(body.path||url.searchParams.get('path')||slot.cwd));
      try{const data=p==='/api/files'?await listEditorFiles(roots,requested,url.searchParams.get('q')||'',Number(url.searchParams.get('offset')||0)):req.method==='PUT'?await saveEditorFile(roots,requested,String(body.content??''),String(body.version||'')):await readEditorFile(roots,requested);json(res,200,{...data,roots});}
      catch(error:any){json(res,400,{error:error.message});}return true;
    }
    if (p === "/api/health") {
      json(res, 200, { ok: true, pi: `pi SDK ${PI_SDK_VERSION} (in-process)`, cli: piDisplay(), agentDir: AGENT_DIR, sessionsDir: SESSIONS_DIR, bridges: [...slots.keys()] });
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
      const snapshot=await readChatSnapshot(slot.bridge);if(snapshot.state?.isStreaming){json(res,200,{eligible:false,suggestions:[]});return true;}
      const messageText=(m:any)=>typeof m.content==='string'?m.content:(m.content||[]).filter((b:any)=>b.type==='text').map((b:any)=>b.text).join('\n');
      const files=(await contextFiles(slot.cwd)).filter(f=>f.scope==='project'&&f.exists&&!/prompts[\\/]/.test(f.name)).slice(0,2);
      const transcript=snapshot.messages.filter((m:any)=>['user','assistant'].includes(m.role)&&messageText(m).trim()).slice(-4);
      if(!files.length&&!transcript.some((m:any)=>m.role==='assistant')){json(res,200,{eligible:false,suggestions:[]});return true;}
      const contexts=await Promise.all(files.map(async f=>f.name+':\n'+(await contextFile(slot.cwd,f.id)).text.slice(0,1600)));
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
      json(res, 200, await contextFile(String(body.cwd || url.searchParams.get("cwd") || process.cwd()), String(body.id || url.searchParams.get("id") || ""), req.method === "PUT" ? String(body.text ?? "") : undefined));
      return true;
    }
    if (p === "/api/project") {
      json(res, 200, await projectActivity(url.searchParams.get("cwd") || process.cwd()));
      return true;
    }
    if (p === "/api/model-config") {
      if (req.method === "PUT") json(res, 200, await saveProvider(await readBody(req)));
      else if (req.method === "DELETE") json(res, 200, await removeProvider(url.searchParams.get("provider") ?? ""));
      else json(res, 200, await readModelConfig());
      return true;
    }
    if ((p === "/api/provider-favicon" || p === "/api/browser-favicon") && req.method === "GET") {
      const host = url.searchParams.get("host") ?? "";
      const allowed = isProviderWebsiteHost(host) && (p === "/api/browser-favicon" ||
        (await readModelConfig()).providers.some(provider => providerWebsiteHost(provider.baseUrl) === host));
      const icon = allowed ? await providerFavicon(host) : undefined;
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
      json(res, 200, await runtimeUsage(url.searchParams.get("tz") || "UTC"));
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
      const live=await Promise.all([...slots.values()].map(async slot=>{try{return {state:await slot.bridge.send({type:"get_state"})};}catch{return {state:slot.state};}}));
      json(res,200,{work:await overviewWork(sessions,live)});return true;
    }

    if (p === "/api/sessions/running" && req.method === "GET") {
      const paths = new Set<string>();
      for (const slot of slots.values()) {
        if (slot.bridge.alive && slot.state?.isStreaming && typeof slot.state.sessionFile === "string") {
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
      await deleteSession(file);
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

    if (p === "/api/bridge" && req.method === "POST") {
      const body = await readBody(req);
      const key = String(body.key || "");
      if (!key) return json(res, 400, { error: "key required" }), true;
      const cwd = String(body.cwd || process.cwd());
      const slot = await ensureBridge(key, cwd, body.sessionPath, body.args);
      json(res, 200, { key, cwd, state: slot.state, ready: slot.bridge.ready, stderr: slot.bridge.stderrTail.slice(-2000) });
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
      slot.subscribers.add(res);
      const ping = setInterval(() => {
        if (!res.destroyed) res.write(": ping\n\n");
      }, 15_000);
      req.on("close", () => {
        clearInterval(ping);
        slot.subscribers.delete(res);
      });
      for (const record of slot.replay.snapshot()) res.write(`data: ${JSON.stringify(record)}\n\n`);
      // snapshot: state + transcript
      try {
        await slot.initializing;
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
      try {
        await slot.initializing;
        if (body.cmd?.type === 'login') {
          throw Error('Provider sign-in with the Pi runtime uses API keys in Settings → Providers.');
        }
        if (body.cmd?.type === "abort") slot.routingAbort?.abort();
        if (body.cmd?.type === "prompt" && !String(body.cmd.message || "").startsWith("/")) {
          const config = await readControl();
          if (config.routing.enabled) {
            if (slot.routingAbort) throw new Error("A routing decision is already in progress");
            const state = await slot.bridge.send({ type: "get_state" });
            const classifyEach = config.routing.classifyEachMessage !== false;
            if (!state.isStreaming && (classifyEach || (state.messageCount ?? 0) === 0)) {
              const controller = new AbortController(); slot.routingAbort = controller;
              broadcast(slot, { type: "extension_ui_request", method: "setStatus", statusKey: "routing", statusText: "Classifying request…" });
              try {
                const decision = await classifyRequest(config.routing, String(body.cmd.message), slot.cwd, controller.signal);
                await routeToTarget(slot, decision.target, decision.branch.label, config.routing.name, { classifier: config.routing.classifier, durationMs: decision.durationMs, usage: decision.usage });
              } catch(error) {
                const fallback = config.routing.fallback;
                if (fallback?.provider && fallback?.modelId) {
                  await routeToTarget(slot, fallback, "Fallback", config.routing.name, { classifier: config.routing.classifier, classifierError: String((error as any)?.message ?? error) });
                } else {
                  broadcast(slot, {type:"extension_ui_request",method:"setStatus",statusKey:"routing",statusText:""});
                  throw error;
                }
              } finally { slot.routingAbort = undefined; }
            } else {
              broadcast(slot, { type: "extension_ui_request", method: "setStatus", statusKey: "routing", statusText: "Queued messages keep the current turn's model" });
            }
          }
        }
        const data = await slot.bridge.send(body.cmd, body.timeoutMs ?? 120_000);
        if (body.cmd?.type === 'export_html' && data.path) {
          const id = crypto.randomUUID();
          (slot.exports ??= new Map()).set(id, data.path);
          data.downloadUrl = `/api/session-export?key=${encodeURIComponent(String(body.key))}&id=${id}`;
        }
        if (['new_session', 'switch_session', 'fork', 'clone', 'navigate_tree'].includes(body.cmd?.type) && !data.cancelled && !data.aborted) {
          const snapshot = await readChatSnapshot(slot.bridge);
          slot.state = snapshot.state;
          broadcast(slot, { type: 'snapshot', ...snapshot });
          if (typeof (data.editorText ?? data.text) === 'string') broadcast(slot, slot.replay.accept({ type: 'extension_ui_request', method: 'set_editor_text', text: data.editorText ?? data.text }));
        }
        if (body.cmd?.type === "get_state") slot.state = data;
        json(res, 200, { ok: true, data });
      } catch (err: any) {
        json(res, 200, { ok: false, error: String(err?.message ?? err), code: err.code });
      }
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
        const [skills, settings] = await Promise.all([listManageableSkills(project, url.searchParams.get("refresh") === "1"), readSettings()]);
        const ignored = (settings.settings.find(s => s.key === "skills.ignoredSkills")?.value as string[] | undefined) ?? [];
        json(res, 200, { skills, ignored });
        return true;
      }
      const body = await readBody(req, 16_384);
      if (p === "/api/skills/install") {
        if (typeof body?.spec !== "string") return json(res, 400, { error: "Enter a Skillshare package." }), true;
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
      const cwd = projectForSession({ cwd: url.searchParams.get("cwd") || "" }, (await readControl()).projects)?.path || url.searchParams.get("cwd") || process.cwd();
      const packages = await listPackages(cwd);
      const settings = await readSettings();
      json(res, 200, {
        packages,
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

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".map": "application/json",
};

async function serveStatic(res: http.ServerResponse, pathname: string) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let file = path.resolve(WEB_DIST, rel);
  if (!file.startsWith(WEB_DIST)) return json(res, 403, { error: "forbidden" });
  let data: Buffer;
  try {
    data = await fs.readFile(file);
  } catch {
    try {
      file = path.join(WEB_DIST, "index.html");
      data = await fs.readFile(file);
    } catch {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("web/dist not built. Run: npm run build");
      return;
    }
  }
  res.writeHead(200, {
    "content-type": MIME[path.extname(file)] || "application/octet-stream",
    "cache-control": file.endsWith("index.html") ? "no-store" : "public, max-age=31536000, immutable",
  });
  res.end(data);
}

let activeMutations = 0;
const server = http.createServer((req, res) => {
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
        [...slots.values()].some(slot => slot.initializing || slot.routingAbort || slot.state?.isStreaming || slot.state?.isCompacting || slot.state?.queuedMessageCount > 0) ||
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
  if(process.env.OMP_DESKTOP_TOKEN && url.pathname==="/api/desktop/appearance" && req.method==="POST"){
    void readBody(req,1024).then(body=>{if(!/^#[0-9a-f]{6}$/i.test(body.accent||"")){json(res,400,{error:"Invalid accent"});return;}process.stdout.write("OMP_DESKTOP_APPEARANCE "+JSON.stringify({accent:body.accent})+"\n");res.writeHead(204);res.end();}).catch(()=>json(res,400,{error:"Invalid appearance request"}));return;
  }
  if(process.env.OMP_DESKTOP_TOKEN && url.pathname==="/api/desktop/window" && req.method==="POST"){
    void readBody(req,1024).then(body=>{
      if(!["hide","drag","minimize","toggle-maximize","close","close-confirmed","sync-state","ready"].includes(body.action) ||
        (body.action === 'ready' && !['installer','setup','workspace'].includes(body.mode))) {
        json(res,400,{error:"Invalid window action"});return;
      }
      process.stdout.write("OMP_DESKTOP_WINDOW "+JSON.stringify({action:body.action,...(body.action === 'ready' ? {mode:body.mode} : {})})+"\n");res.writeHead(204);res.end();
    }).catch(()=>json(res,400,{error:"Invalid window request"}));return;
  }
  handleApi(req, res, url).then((handled) => {
    if (!handled) serveStatic(res, url.pathname);
  }).catch((err) => json(res, 500, { error: String(err) })).finally(() => { if (mutation) activeMutations--; });
});

server.listen(PORT, HOST, () => {
  log(`listening http://${HOST}:${PORT}`);
  if(process.env.OMP_DESKTOP_TOKEN)process.stdout.write("OMP_DESKTOP_READY "+JSON.stringify({port:(server.address() as import("node:net").AddressInfo).port})+"\n");
  log(`pi runtime: SDK ${PI_SDK_VERSION} in-process; CLI ${piDisplay()}`);
  log(`agent dir:  ${AGENT_DIR}`);
});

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
