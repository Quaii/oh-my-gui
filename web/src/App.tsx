import {useReducedMotion} from 'motion/react';
import {PageTransition} from './components/transitions/page-transition';
import {LayoutMotion} from './components/transitions/WorkspaceMotion';
import {transitionUpdate} from './lib/motion';
import {FileOpenContext} from "./lib/file-workspace";
import {ProjectSuggestions}from"./components/ProjectSuggestions";
import { FindInChat } from "./components/FindInChat";
import { TranscriptAnchor } from "./components/TranscriptAnchor";
import {indexVersions, replyVersions} from "./lib/message-versions";
import {MessageVersions} from "./components/MessageVersions";
import {PromptSuggestions} from "./components/PromptSuggestions";
import {projectForSession} from "../../shared/workspace";
import {conversationSections,groupedTranscript} from "./lib/transcript";
const SettingsPage = lazy(() => import("./pages/SettingsPage").then(page => ({ default: page.SettingsPage })));
import { ChatSkeleton, HomeSkeleton, PanelSkeleton } from "@/components/ui/loading-shapes";
import { conversationRestoreTargets } from "./lib/conversation-actions";
import { FilesChanged } from "./components/FilesChanged";
import { fileChangeSummaries } from "./lib/file-changes";
import { ProjectDialog } from "./components/Projects";
import { HomeOverview } from "./components/HomeOverview";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, get, post, del, subscribeEvents } from "./lib/api";
import { chatReducer, initialChat, dismissToast, type ChatState } from "./lib/store";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { RightRail } from "./components/RightRail";
import { Composer } from "./components/Composer";
import { readHiddenChatModels, saveHiddenChatModels } from "./lib/model-visibility";
import { RuntimeOutput, ExtensionWidgets } from './components/RuntimeOutput';
import { MessageRow, AssistantMessage, buildResultMap } from "./components/Message";
import { DialogHost, Toasts } from "./components/Dialogs";

import { navigate, useRoutePath } from "./lib/route";
import { filterChatCommands, getPalettePrefs, subscribePalette } from "./lib/settings";
import { clearSessionMeta } from "./lib/sessionmeta";
import { useComposerQueue } from "./lib/use-composer-queue";
import { deliverComposerDraft, queueOwner, type QueuedDraft } from "./lib/composer-queue";
import { Brand } from "./components/Brand";
import {SharedWorkspaceBackground} from "./components/SharedWorkspaceBackground";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonReveal, SettingsSkeleton } from "@/components/ui/skeleton-reveal";
import { SlidingTabs } from "@/components/ui/sliding-tabs";
import ProximitySidebar from "@/components/ui/proximity-sidebar";
import { Toaster } from "@/components/ui/sonner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { ArrowDown, ArrowUpRight, Code2, ScanSearch, GitPullRequest } from "lucide-react";

const SessionActions = lazy(() => import("./components/SessionActions").then(module => ({ default: module.SessionActions })));
const FileWorkspace=lazy(()=>import("./components/FileWorkspace"));
const LS_CWD = "ompfe.cwd";
const LS_FLAGS = "ompfe.flags";
const LS_RAIL = "ompfe.rail";
const LS_SIDEBAR = "ompfe.sidebar.collapsed";

export default function App() {
  const [chat, dispatch] = useState<ChatState>(initialChat);
  const [boot, setBoot] = useState<any>(null);
  const [models, setModels] = useState<any[]>([]);
  const [hiddenChatModels, setHiddenChatModels] = useState(readHiddenChatModels);
  const updateModelVisibility = useCallback((hidden: string[]) => {
    saveHiddenChatModels(hidden);
    setHiddenChatModels(hidden);
  }, []);
  const [modelThinking, setModelThinking] = useState<{ key: string; levels: string[] } | null>(null);
  const modelProvider = chat.state?.model?.provider;
  const modelId = chat.state?.model?.id;
  const thinkingKey = JSON.stringify([chat.key, modelProvider, modelId]);
  const thinkingLevels = modelThinking?.key === thinkingKey
    ? modelThinking.levels
    : [chat.state?.thinkingLevel ?? "off"];
  const [stats, setStats] = useState<any>(null);
  const [activePath, setActivePath] = useState<string | null>(null);
  const route = useRoutePath();
  const inSettings = route.startsWith("/settings");
  const openSettings = useCallback(() => navigate("/settings"), []);
  const closeSettings = useCallback(() => navigate("/"), []);
  const [focusedEditor,setFocusedEditor]=useState<string|null>(null);
  const [fileWorkspaces,setFileWorkspaces]=useState<Record<string,{cwd:string;request:{path?:string;n:number}}>>({});
  const [connected, setConnected] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(null);
  const [railOpen, setRailOpen] = useState<boolean>(() => localStorage.getItem(LS_RAIL) === "1");
  const [mobileNav, setMobileNav] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1280px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1280px)");
    const sync = () => setWide(query.matches);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem(LS_SIDEBAR) === "1"
  );
  const [flags, setFlagsState] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(LS_FLAGS) || "[]");
    } catch {
      return [];
    }
  });

  const keyRef = useRef<string | null>(null);
  const attachVersion = useRef(0);
  const unsubRef = useRef<(() => void) | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const transcriptListRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const cwd = boot?.cwd ?? localStorage.getItem(LS_CWD) ?? "";
  const changedFilesCwd = (boot?.allSessions ?? boot?.sessions ?? []).find((session:any) => session.path === activePath)?.cwd || cwd;
  const changedFilesRoot = projectForSession({cwd:changedFilesCwd},boot?.control?.projects || [])?.path || changedFilesCwd;
  const fileRequest=chat.key?fileWorkspaces[chat.key]?.request:null;

  const openFiles=useCallback((path?:string)=>{const key=keyRef.current;if(!key)return;transitionUpdate(()=>{setHome(false);setFileWorkspaces(previous=>({...previous,[key]:{cwd,request:{path,n:Date.now()}}}));});},[cwd]);

  const [paletteVersion, setPaletteVersion] = useState(0);
  useEffect(() => subscribePalette(() => setPaletteVersion((v) => v + 1)), []);
  const paletteCommands = useMemo(
    () => filterChatCommands(chat.commands ?? [], getPalettePrefs()),
    [chat.commands, paletteVersion]
  );

  const lifecycleRevision = useRef(0);
  const setChat = useCallback((rec: any) => {
    if (["agent_start", "agent_settled", "snapshot"].includes(rec.type)) lifecycleRevision.current++;
    dispatch((s) => chatReducer(s, rec));
  }, []);

  useEffect(() => {
    localStorage.setItem(LS_RAIL, railOpen ? "1" : "0");
  }, [railOpen]);

  useEffect(() => {
    localStorage.setItem(LS_SIDEBAR, sidebarCollapsed ? "1" : "0");
  }, [sidebarCollapsed]);

  /* ---------- bootstrap ---------- */
  useEffect(() => {
    const initialCwd = localStorage.getItem(LS_CWD) || "";
    const url = initialCwd ? `/api/bootstrap?cwd=${encodeURIComponent(initialCwd)}` : "/api/bootstrap";
    get(url)
      .then((b) => {
        setBoot(b);
        localStorage.setItem(LS_CWD, b.cwd);
      })
      .catch((e) => setChat({ type: "snapshot_error", message: String(e) }));
  }, []);

  const reconnects=useRef(0);
  const [offline,setOffline]=useState(false);
  const [home,setHome] = useState(true);
  const [projectDialog,setProjectDialog] = useState(false);

  /* ---------- session lifecycle ---------- */
  const refreshModels = useCallback(async () => {
    const key = keyRef.current;
    if (!key) return;
    const version = attachVersion.current;
    const result = await post("/api/cmd", { key, cmd: { type: "get_available_models" } }).catch(() => null);
    if (result?.ok && version === attachVersion.current) setModels(result.data?.models ?? []);
  }, []);

  useEffect(() => {
    const key = chat.key;
    if (!key || key !== keyRef.current || !modelProvider || !modelId) return;
    const version = attachVersion.current;
    let cancelled = false;
    void post("/api/cmd", { key, cmd: { type: "get_available_thinking_levels" } })
      .then((result) => {
        if (cancelled || version !== attachVersion.current || !result?.ok) return;
        const levels = result.data?.levels;
        if (Array.isArray(levels) && levels.length && levels.every((level) => typeof level === "string")) {
          setModelThinking({ key: thinkingKey, levels });
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [chat.key, modelProvider, modelId, thinkingKey]);

  const attach = useCallback(
    async (key: string, sessionPath?: string, sessionCwd?:string) => {
      if (!cwd) return;
      const version = ++attachVersion.current;
      unsubRef.current?.();
      unsubRef.current = null;
      stickRef.current = true;
      setConnected(false);
      setModels([]);
      setModelThinking(null);
      setStats(null);
      keyRef.current = key;
      dispatch({ ...initialChat, key, loaded: false });
      setActivePath(sessionPath ?? null);
      try {
        const owner = await post("/api/bridge", { key, cwd:sessionCwd||cwd, sessionPath, args: flags });
        if (version !== attachVersion.current) return;
        if (owner.key && owner.key !== key) {
          key = owner.key;
          keyRef.current = key;
          dispatch(current => ({ ...current, key }));
        }
        unsubRef.current = subscribeEvents(
          key,
          (rec) => {
            if (version !== attachVersion.current) return;
            setChat(rec);
            if (rec.type === 'provider_login_finished' && rec.connected) void refreshModels();
          },
          (s) => version === attachVersion.current && setConnected(s === "open")
        );
        const [m, cmds, st] = await Promise.all([
          post("/api/cmd", { key, cmd: { type: "get_available_models" } }).catch(() => null),
          post("/api/cmd", { key, cmd: { type: "get_commands" } }).catch(() => null),
          post("/api/cmd", { key, cmd: { type: "get_session_stats" } }).catch(() => null),
        ]);
        if (version !== attachVersion.current) return;
        if (m?.ok) setModels(m.data?.models ?? []);
        if (cmds?.ok) dispatch((s) => ({ ...s, commands: cmds.data?.commands ?? [] }));
        if (st?.ok) setStats(st.data);
      } catch (e: any) {
        if (version !== attachVersion.current) return;
        setChat({ type: "snapshot_error", message: String(e?.message ?? e) });
      }
    },
    [cwd, flags, refreshModels]
  );

  useEffect(() => {
    // Home only needs summaries. Settings can request model and command metadata
    // without loading a potentially huge previous conversation.
    if (!boot || keyRef.current || (home && !inSettings)) return;
    const recent = inSettings ? undefined : boot.sessions?.[0];
    void attach(recent ? `s:${recent.path}` : `new:${Date.now()}`, recent?.path, boot.cwd);
  }, [boot, attach, home, inSettings]);

  useEffect(()=>{if(connected){reconnects.current=0;setOffline(false);return;}if(!chat.loaded)return;const timer=window.setTimeout(()=>{setOffline(true);if(!chat.error && reconnects.current<2 && keyRef.current){reconnects.current++;void attach(keyRef.current,activePath || chat.state?.sessionFile || undefined);}},2000);return()=>clearTimeout(timer);},[connected,chat.loaded,chat.error,attach,activePath]);

  const refreshState = useCallback(async (light = false) => {
    const key = keyRef.current;
    if (!key) return;
    const revision = lifecycleRevision.current;
    const [st, s, cmds] = await Promise.all([
      post("/api/cmd", { key, cmd: { type: "get_state", light: true } }).catch(() => null),
      post("/api/cmd", { key, cmd: { type: "get_session_stats" } }).catch(() => null),
      light ? null : post("/api/cmd", { key, cmd: { type: "get_commands" } }).catch(() => null),
    ]);
    if (key !== keyRef.current || revision !== lifecycleRevision.current) return;
    if (st?.ok) dispatch(x => {
      if (x.state?.sessionId && st.data.sessionId !== x.state.sessionId) return x;
      return { ...x, state: st.data };
    });
    if (s?.ok) setStats(s.data);
    if (cmds?.ok) dispatch((x) => ({ ...x, commands: cmds.data?.commands ?? [] }));
  }, []);

  useEffect(() => {
    if ((!chat.running && chat.state?.isSettled !== false) || !chat.loaded) return;
    const timer = setInterval(() => void refreshState(true), 5000);
    return () => clearInterval(timer);
  }, [chat.running, chat.loaded, chat.state?.isSettled, refreshState]);

  const refreshSessions = useCallback(async () => {
    const b = await get(`/api/bootstrap?cwd=${encodeURIComponent(cwd)}`).catch(() => null);
    if (b) setBoot((prev: any) => ({ ...prev, sessions: b.sessions,allSessions:b.allSessions,control:b.control }));
  }, [cwd]);
  useEffect(() => {
    if (!chat.loaded || !chat.state) return;
    const path = chat.state.sessionFile ?? null;
    if (path !== activePath) { setActivePath(path); void refreshSessions(); }
  }, [chat.loaded, chat.state?.sessionFile, activePath, refreshSessions]);

  const sendCmd = useCallback(
    async (cmd: any) => {
      const key = keyRef.current;
      if (!key) return null;
      const r = await post("/api/cmd", { key, cmd }).catch((e) => ({ ok: false, error: String(e) }));
      if (!r.ok) {
        setChat({
          type: "extension_ui_request",
          method: "notify",
          notifyType: "error",
          message: r.error ?? "command failed",
          id: Math.random().toString(36),
        });
      }
      refreshState();
      return r;
    },
    [refreshState, setChat]
  );

  const onSend = useCallback(
    async (text: string, images: any[]) => {
      const key = keyRef.current;
      if (!key || chat.running || chat.state?.isStreaming || chat.state?.isSettled === false) return false;
      const cmd: any = { type: "prompt", message: text };
      if (images.length) cmd.images = images.map((i) => ({ type: "image", data: i.data, mimeType: i.mimeType }));
      const r = await post("/api/cmd", { key, cmd }).catch((e) => ({ ok: false, error: String(e) }));
      if (!r.ok) {
        setChat({
          type: "extension_ui_request",
          method: "notify",
          notifyType: "error",
          message: r.error,
          id: Math.random().toString(36),
        });
      }
      setTimeout(() => refreshState(), 400);
      return !!r.ok;
    },
    [chat.running, chat.state?.isStreaming, chat.state?.isSettled, refreshState, setChat]
  );

  const running = !!(chat.running || chat.state?.isStreaming || chat.state?.isSettled === false);
  const queueBridge = chat.key;
  const ownerKey = queueOwner(queueBridge, chat.state);
  const queueBridges = useRef(new Map<string, string>());
  useEffect(() => {
    if (queueBridge && ownerKey) queueBridges.current.set(ownerKey, queueBridge);
  }, [ownerKey, queueBridge]);
  const deliverQueuedDraft = useCallback(async (owner: string, draft: QueuedDraft, interrupt: boolean, canSend: () => boolean): Promise<"sent" | "wait"> => {
    const key = queueBridges.current.get(owner);
    if (!key) throw Error("Reopen the original chat to send this draft.");
    const result = await deliverComposerDraft({
      bridge: key, owner, draft, interrupt,
      canSend: () => (!interrupt || keyRef.current === key) && queueBridges.current.get(owner) === key && canSend(),
      call: cmd => post("/api/cmd", { key, cmd }),
    });
    if (result === "sent" && keyRef.current === key) void refreshState();
    return result;
  }, [refreshState]);
  const composerQueue = useComposerQueue(queueOwner(queueBridge, chat.state), connected && chat.loaded && !running, deliverQueuedDraft);
  const pauseQueue = composerQueue.pause;
  const retainedKeys = JSON.stringify([...new Set([
    ...Object.keys(fileWorkspaces),
    ...composerQueue.queuedOwners.map(owner => queueBridges.current.get(owner)).filter(Boolean),
  ])]);
  useEffect(() => {
    if (retainedKeys === "[]") return;
    const keep = () => void post("/api/bridge/retain", { keys: JSON.parse(retainedKeys) }).catch(() => {});
    keep();
    const timer = setInterval(keep, 60_000);
    return () => clearInterval(timer);
  }, [retainedKeys]);

  const onAbort = useCallback(async () => {
    const key = keyRef.current;
    if (!key) return;
    pauseQueue();
    await post("/api/cmd", { key, cmd: { type: "abort" } }).catch(() => {});
    refreshState();
  }, [pauseQueue, refreshState]);

  const onRespond = useCallback(async (d: any, response: any) => {
    const key = keyRef.current;
    if (!key) return false;
    try {
      await post("/api/ui", { key, response: { id: d.id, ...response } });
      if (key !== keyRef.current) return false;
      dispatch((s) => ({ ...s, dialogs: s.dialogs.filter((x) => x.id !== d.id) }));
      return true;
    } catch (error: any) {
      setChat({ type: 'extension_ui_request', method: 'notify', notifyType: 'error', message: 'Could not deliver your answer: ' + error.message });
      return false;
    }
  }, []);

  const copy = useCallback((text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
  }, []);

  /* ---------- settle → resync ---------- */
  const lastJobs = useRef(0);
  useEffect(() => {
    const count = chat.state?.backgroundJobs ?? 0;
    if (chat.loaded && count < lastJobs.current) {
      void refreshState();
      void refreshSessions();
    }
    lastJobs.current = count;
  }, [chat.loaded, chat.state?.backgroundJobs, refreshState, refreshSessions]);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (chat.running) {
      wasRunning.current = true;
      return;
    }
    if (!wasRunning.current || !chat.loaded) return;
    wasRunning.current = false;
    const t = setTimeout(async () => {
      const key = keyRef.current;
      if (!key) return;
      refreshState();
      refreshSessions();
    }, 600);
    return () => clearTimeout(t);
  }, [chat.running, chat.loaded, refreshState, refreshSessions]);

  /* ---------- scroll ---------- */
  const scrollToLatest = useCallback((smooth = true) => {
    if (home || inSettings) return;
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "instant" });
  }, [home,inSettings]);

  useEffect(() => {
    if (home || inSettings) {
      setCanScrollDown(false);
      return;
    }
    const el = scrollRef.current;
    const content = transcriptListRef.current;
    if (!el || !content) return;
    const remaining = () => el.scrollHeight - el.clientHeight - el.scrollTop;
    const updateVisibility = () => {
      const viewportBottom = el.getBoundingClientRect().top + el.clientHeight;
      setCanScrollDown(remaining() > 2 && content.getBoundingClientRect().bottom - viewportBottom > 2);
    };
    const onScroll = () => {
      stickRef.current = remaining() < 120;
      updateVisibility();
    };
    const observer = new ResizeObserver(() => {
      if (stickRef.current) el.scrollTop = el.scrollHeight;
      updateVisibility();
    });
    observer.observe(el);
    observer.observe(content);
    updateVisibility();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, [home,inSettings]);

  useEffect(() => {
    if (home && !inSettings) scrollRef.current?.scrollTo({top:0,behavior:"instant"});
  }, [home,inSettings]);

  useEffect(() => {
    if (stickRef.current) scrollToLatest(false);
  }, [chat.messages, chat.live, chat.tools, chat.outputs, chat.running, chat.state?.isStreaming, scrollToLatest]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if(e.defaultPrevented)return;
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === "TEXTAREA" || tag === "INPUT";
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        openFiles();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        if (inSettings) navigate("/");
        else navigate("/settings");
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setRailOpen((v) => !v);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        transitionUpdate(()=>setSidebarCollapsed((v) => !v));
      }
      if (e.key === "Escape" && !typing) {
        if (inSettings) navigate("/");
        else if (chat.running || chat.state?.isStreaming) onAbort();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chat.running, chat.state?.isStreaming, onAbort, inSettings, openFiles]);

  /* ---------- actions ---------- */
  const leaveProject=async()=>{const b=await get("/api/bootstrap");localStorage.setItem(LS_CWD,b.cwd);setBoot(b);navigate("/");setHome(false);await attach(`new:${Date.now()}`,undefined,b.cwd);};
  const newSession = () => {void leaveProject();};
  const newProjectChat=(path:string)=>{localStorage.setItem(LS_CWD,path);setBoot((b:any)=>({...b,cwd:path}));navigate("/");setHome(false);attach(`new:${Date.now()}`,undefined,path);};
  const openSession = (s: any) => {
    navigate("/");
    setHome(false);
    if (home && activePath === s.path && chat.loaded && connected) return;
    if (s.cwd) {
      localStorage.setItem(LS_CWD, s.cwd);
      setBoot((b: any) => ({ ...b, cwd: s.cwd }));
    }
    void attach(`s:${s.path}`, s.path, s.cwd);
  };
  useEffect(() => {
    const handle = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.action === 'settings') { openSettings(); return; }
      const session = detail?.session;
      if (detail?.action !== 'chat') return;
      if (typeof session?.key === 'string') {
        navigate('/');
        setHome(false);
        if (session.cwd) {
          setBoot((previous: any) => ({...previous, cwd: session.cwd}));
          localStorage.setItem(LS_CWD, session.cwd);
        }
        void attach(session.key, session.path, session.cwd);
      } else if (typeof session?.path === 'string') openSession(session);
    };
    window.addEventListener('omp:tray-action', handle);
    return () => window.removeEventListener('omp:tray-action', handle);
  }, [attach]);
  const deleteSession = async (s: any) => {
    try { await del(`/api/session?path=${encodeURIComponent(s.path)}`); }
    catch (error) {
      setChat({ type: "bridge_error", message: (error as Error).message });
      return;
    }
    clearSessionMeta(s.path);
    if (activePath === s.path) newSession();
    refreshSessions();
  };
  const renameSession = async (s: any, name: string) => {
    if (!name) return;
    if (activePath === s.path) {
      await sendCmd({ type: "set_session_name", name });
    } else {
      const version = attachVersion.current + 1;
      await attach(`s:${s.path}`, s.path, s.cwd);
      if (version !== attachVersion.current) return;
      await sendCmd({ type: "set_session_name", name });
    }
    setTimeout(refreshSessions, 400);
  };
  const changeCwd = (next: string) => {
    navigate("/"); setHome(false); unsubRef.current?.(); ++attachVersion.current;
    dispatch({...initialChat});setConnected(false);setModels([]);setStats(null);setActivePath(null);
    localStorage.setItem(LS_CWD, next);
    setBoot(null);
    keyRef.current = null;
    const version = attachVersion.current;
    get(`/api/bootstrap?cwd=${encodeURIComponent(next)}`)
      .then(b => { if (version === attachVersion.current) setBoot(b); })
      .catch(error => {
        if (version === attachVersion.current) setChat({ type: "snapshot_error", message: error.message });
      });
  };
  const setFlags = (f: string[]) => {
    setFlagsState(f);
    localStorage.setItem(LS_FLAGS, JSON.stringify(f));
  };

  const regenerate = useCallback(
    async (index: number) => {
      if(chat.running||chat.state?.isStreaming)return;
      const user=chat.messages.slice(0,index).findLast(m=>m.role==='user');if(!user)return;
      const r=await post('/api/cmd',{key:keyRef.current,cmd:{type:'get_entries',transcriptIndex:true}});if(!r.ok)return;
      const id = conversationRestoreTargets([user], r.data?.entries ?? []).get(0);
      if (!id) return;
      const entry = { id };
      const rewound=await sendCmd({type:'navigate_tree',entryId:entry.id,summarize:false});if(!rewound?.ok||rewound.data?.cancelled)return;
      await attach(keyRef.current!,activePath||undefined);
      const text=typeof user.content==='string'?user.content:(user.content||[]).filter((b:any)=>b.type==='text').map((b:any)=>b.text).join('\n');
      await onSend(text,(user.content||[]).filter?.((b:any)=>b.type==='image')||[]);
    },
    [chat.messages,chat.running,chat.state?.isStreaming,onSend,sendCmd,attach,activePath]
  );

  async function editMessage(index:number,text:string){
    if(chat.running||chat.state?.isStreaming)return false;
    const user=chat.messages[index];if(user?.role!=='user')return false;
    const response=await post('/api/cmd',{key:keyRef.current,cmd:{type:'get_entries',transcriptIndex:true}});
    const id = conversationRestoreTargets([user], response.data?.entries ?? []).get(0);
    if (!id) return false;
    const entry = { id };
    const rewound=await sendCmd({type:'navigate_tree',entryId:entry.id,summarize:false});if(!rewound?.ok||rewound.data?.cancelled)return false;
    await attach(keyRef.current!,activePath||undefined);
    return onSend(text,Array.isArray(user.content)?user.content.filter((b:any)=>b.type==='image'):[]);
  }

  const results = useMemo(() => buildResultMap(chat.messages), [chat.messages]);
  const changes = useMemo(()=>fileChangeSummaries(chat.messages,results),[chat.messages,results]);
  const [runningPaths, setRunningPaths] = useState<ReadonlySet<string>>(() => new Set());
  const sidebarReady = !!boot && !inSettings;
  useEffect(() => {
    if (!sidebarReady) return;
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const { paths } = await api<{ paths: string[] }>("/api/sessions/running", { signal: request.signal });
        if (!request.signal.aborted) {
          setRunningPaths(current => current.size === paths.length && paths.every(path => current.has(path))
            ? current
            : new Set(paths));
        }
      } catch {
        if (!request.signal.aborted) setRunningPaths(current => current.size ? new Set() : current);
      } finally {
        if (!request.signal.aborted) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => { request.abort(); clearTimeout(timer); };
  }, [sidebarReady, activePath, running]);
  const visibleMessages = chat.messages;
  const history = useMemo(() => groupedTranscript(visibleMessages), [visibleMessages]);
  const [entries, setEntries] = useState<any[]>([]);
  useEffect(() => { setEntries([]); }, [chat.key, chat.state?.sessionId]);
  useEffect(() => {
    if (!chat.loaded || running || !chat.key || !visibleMessages.length || home || inSettings) return;
    let active = true;
    post("/api/cmd", { key: chat.key, cmd: { type: "get_entries", transcriptIndex: true } })
      .then(result => { if (active) setEntries(result.data?.entries ?? []); })
      .catch(() => { if (active) setEntries([]); });
    return () => { active = false; };
  }, [chat.key, chat.loaded, chat.state?.sessionId, running, visibleMessages.length, home, inSettings]);
  const versionIndex = useMemo(() => indexVersions(entries), [entries]);
  const restoreTargets = useMemo(() => conversationRestoreTargets(chat.messages, entries), [entries, chat.messages]);
  async function restoreMessage(index: number) {
    const entryId = restoreTargets.get(index);
    if (running || !entryId) return;
    const response = await sendCmd({ type: "navigate_tree", entryId, summarize: false });
    if (response?.ok && !response.data?.cancelled) await attach(keyRef.current!, activePath || undefined);
  }
  function renderRow({ message, index, firstIndex, streaming, continuation }: (typeof history)[number],
    working: boolean, pinned: boolean, tools: ChatState["tools"]) {
    const classes = `transcript-message scroll-mt-24 ${continuation ? "is-continuation" : ""} ${message.role === "turnActivity" && !working ? "is-note" : ""}`;
    return <TranscriptAnchor key={`${chat.key}-${firstIndex}`} id={`msg-${index}`} className={classes}
      estimate={message.role === "user" ? 64 : 200} pinned={pinned} render={() => {
        const assistant = message.role === "assistant";
        const versions = assistant && !streaming && !working ? replyVersions(entries, message.timestamp, versionIndex) : [];
        const files = changes.get(index);
        const actions = {
          onCopy: copy,
          onRestore: !streaming && restoreTargets.has(index) ? () => void restoreMessage(index) : undefined,
          restoreDisabled: running,
          onRegenerate: assistant && !working ? () => regenerate(index) : undefined,
          onEdit: message.role === "user" && !running ? (text: string) => editMessage(index, text) : undefined,
        };
        return <>
          {versions.length > 1 ? (
            <MessageVersions versions={versions} currentTimestamp={message.timestamp} currentMessage={message}
              files={files} cwd={changedFilesCwd} projectRoot={changedFilesRoot}
              onContinue={async id => {
                const response = await sendCmd({ type: "navigate_tree", entryId: id, summarize: false });
                if (response?.ok && !response.data?.cancelled) await attach(keyRef.current!, activePath || undefined);
              }}
              tools={tools} results={results} actions={actions}
            />
          ) : (
            <>
              <MessageRow message={message} streaming={streaming} running={working} tools={tools} results={results} actions={actions} />
              {files && !working && <FilesChanged files={files} cwd={changedFilesCwd} projectRoot={changedFilesRoot} />}
            </>
          )}
        </>;
      }} />;
  }

  // Group only the unfinished turn on each delta. Keep earlier React elements
  // stable so neither the observer anchors nor their children reconcile again.
  const priorRows = useMemo(() => {
    if (home || inSettings) return null;
    return history.slice(0, -1).map((row, i) =>
      renderRow(row, false, history.length <= 40 || i >= history.length - 10, chat.tools));
  }, [history, chat.key, entries, running, results, changes, changedFilesCwd, changedFilesRoot,
      activePath, regenerate, sendCmd, attach, home, inSettings]);
  const tail = useMemo(() => {
    if (home || inSettings) return null;
    const start = history.at(-1)?.firstIndex ?? visibleMessages.length;
    const rows = groupedTranscript(visibleMessages.slice(start), chat.live, running);
    return rows.map((row, i) => renderRow({
      ...row, index: row.index + start, firstIndex: row.firstIndex + start,
    }, running && i === rows.length - 1, true, chat.tools));
  }, [priorRows, chat.tools, chat.live, running, history, visibleMessages, home, inSettings]);

  const empty = chat.loaded && visibleMessages.length === 0 && !chat.live;

  const turnSections = useMemo(() => conversationSections(visibleMessages), [visibleMessages]);

  const composerRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{const node=composerRef.current;if(!node)return;const observer=new ResizeObserver(()=>node.closest<HTMLElement>(".workspace-main")?.style.setProperty("--composer-height",`${node.offsetHeight}px`));observer.observe(node);return()=>observer.disconnect();},[home,empty]);

  return (
    <FileOpenContext.Provider value={openFiles}><div className="app-shell relative isolate flex h-full w-full overflow-hidden bg-background text-foreground">
      {!inSettings&&<SharedWorkspaceBackground/>}
      <PageTransition id={inSettings?"settings":"workspace"} transition="fade" duration={180} className={`workspace-route flex h-full min-h-0 min-w-0 flex-1 ${fileRequest&&focusedEditor===chat.key&&!inSettings&&!home?"editor-focused":""}`}>
      {inSettings ? (
        <Suspense fallback={<SettingsSkeleton/>}><SettingsPage
          onBack={closeSettings}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={()=>transitionUpdate(()=>setSidebarCollapsed(v=>!v))}
          chat={chat}
          thinkingLevels={thinkingLevels}
          config={boot?.config}
          onConfigSaved={(c) => setBoot((b: any) => ({ ...b, config: c }))}
          onSend={(t) => onSend(t, [])}
          flags={flags}
          setFlags={setFlags}
          onRestart={async () => { if(running) { dispatch(s=>({...s,toasts:[...s.toasts,{id:String(Date.now()),kind:"info",text:"Finish or stop the current turn before restarting the runtime."}]})); return; } const current=keyRef.current; const file=activePath || chat.state?.sessionFile; unsubRef.current?.(); if(current) await del(`/api/bridge?key=${encodeURIComponent(current)}`); await attach(current || `new:${Date.now()}`,file || undefined); }}
          info={{ ...boot, cwd, projectPath: projectForSession({ cwd }, boot?.control?.projects || [])?.path }}
          onRefreshState={refreshState}
          onRefreshModels={refreshModels}
          chatModels={models}
          hiddenChatModels={hiddenChatModels}
          onChatModelsVisibilityChange={updateModelVisibility}
        /></Suspense>
      ) : (
        <>
      <LayoutMotion><div className="sidebar-container hidden h-full shrink-0 overflow-hidden md:flex" style={{width:sidebarCollapsed?64:264}}>
        <Sidebar
          cwd={cwd}
          loading={!boot}
          onHome={()=>transitionUpdate(()=>setHome(true))}
          onNewProject={()=>setProjectDialog(true)}
          onLeaveProject={leaveProject}
          onNewProjectChat={newProjectChat}
          projects={boot?.control?.projects || []}
          sessions={boot?.allSessions ?? boot?.sessions ?? []}
          activeSessionPath={activePath}
          homeActive={home}
          busy={running}
          runningPaths={runningPaths}
          connected={connected}
          collapsed={sidebarCollapsed}
          onNew={newSession}
          onOpen={openSession}
          onDelete={deleteSession}
          onRename={renameSession}
          onOpenSettings={openSettings}
          onChangeCwd={changeCwd}
          onRefresh={() => {
            refreshSessions();
            refreshState();
          }}
          onToggleCollapsed={() => transitionUpdate(()=>setSidebarCollapsed((v) => !v))}
        />
      </div></LayoutMotion>

      <Sheet open={mobileNav} onOpenChange={setMobileNav}>
        <SheetContent side="left" className="w-[280px] border-sidebar-border bg-sidebar p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Sidebar
            cwd={cwd}
            loading={!boot}
            onHome={()=>{setHome(true);setMobileNav(false);}}
            onNewProject={()=>{setProjectDialog(true);setMobileNav(false);}}
            onNewProjectChat={path=>{newProjectChat(path);setMobileNav(false);}}
            projects={boot?.control?.projects || []}
            sessions={boot?.allSessions ?? boot?.sessions ?? []}
            activeSessionPath={activePath}
            homeActive={home}
            busy={running}
            runningPaths={runningPaths}
            connected={connected}
            collapsed={false}
            onNew={() => {
              newSession();
              setMobileNav(false);
            }}
            onOpen={(s) => {
              openSession(s);
              setMobileNav(false);
            }}
            onDelete={deleteSession}
            onRename={renameSession}
            onOpenSettings={() => {
              openSettings();
              setMobileNav(false);
            }}
            onChangeCwd={(next) => {
              changeCwd(next);
              setMobileNav(false);
            }}
            onRefresh={() => {
              refreshSessions();
              refreshState();
            }}
            onToggleCollapsed={() => setMobileNav(false)}
          />
        </SheetContent>
      </Sheet>

      <main className={`workspace-main relative isolate flex min-w-0 flex-1 flex-col ${home?"is-home":empty?"is-empty":""}`}>

        <TopBar
          home={home}
          chatKey={chat.key ?? undefined}
          showWindowControls={!fileRequest || home}
          title={home ? "Home" : chat.title || boot?.sessions?.find((s:any)=>s.path===activePath)?.name || (chat.messages.length ? "Untitled session" : "New session")}
          cwd={cwd}
          inProject={!!projectForSession({cwd},boot?.control?.projects||[])}
          onLeaveProject={leaveProject}
          connected={connected}
          modelId={chat.state?.model?.id}
          provider={chat.state?.model?.provider}
          running={running}
          notice={chat.notice}
          contextPercent={chat.state?.contextUsage?.percent}
          actions={!home && chat.loaded && connected && <Suspense fallback={null}>
            <SessionActions chat={chat} cmd={sendCmd} queued={!!composerQueue.items.length} onWorkspace={newProjectChat} />
          </Suspense>}
          onOpenFiles={!home?()=>openFiles():undefined}
          filesOpen={!!fileRequest}
          showWorkspaceCards={!home&&!fileRequest}
          inspector={home||fileRequest?null:<RightRail enabled={!home} manual={railOpen} chat={chat} stats={stats} cwd={cwd} />}
          railOpen={railOpen}
          onOpenSidebar={() => setMobileNav(true)}
          onToggleRail={() => transitionUpdate(()=>setRailOpen((v) => !v))}
        />

        <div className="transcript-region relative min-h-0 flex-1">
          {!home && chat.loaded && <FindInChat key={chat.key} rows={history}/>}
          <div ref={scrollRef} className="h-full overflow-y-auto">
          {home ? <SkeletonReveal loading={!boot} skeleton={<HomeSkeleton />} label="Loading workspace">
            <HomeOverview projects={boot?.control?.projects ?? []} sessions={boot?.allSessions ?? boot?.sessions ?? []}
              runningPaths={runningPaths} activePath={activePath} running={running}
              onCreate={() => setProjectDialog(true)} onProject={changeCwd} onProjectChat={newProjectChat}
              onSession={openSession} onNewChat={newSession} />
          </SkeletonReveal> : <>
            <div className="transcript-content mx-auto w-full max-w-[800px] py-8">
              {false && chat.error && (
                <div className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-[12.5px] text-destructive">
                  {chat.error}
                </div>
              )}
              {chat.loaded && visibleMessages.length === 0 && !chat.live && (
                <EmptyState cwd={projectForSession<{path:string;name:string}>({cwd},boot?.control?.projects||[])?.name||""} onPick={(text) => void onSend(text,[])} />
              )}
              <SkeletonReveal loading={!chat.loaded} skeleton={<ChatSkeleton/>} label="Loading conversation history">
              <div ref={transcriptListRef} className="transcript-list">
                {priorRows}
                {tail}
                <RuntimeOutput outputs={chat.outputs} links={chat.authLinks} />
              </div>
              </SkeletonReveal>
            </div>
          </>}
          </div>

          {!home && canScrollDown && visibleMessages.length > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={() => scrollToLatest()}
                  aria-label="Jump to latest"
                  className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-popover px-3 py-1.5 text-[11.5px] text-fog-200 elevate transition-colors t-fast hover:bg-secondary hover:text-fog-100"
                >
                  <ArrowDown className="size-3" />
                  latest
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">You are reading older messages</TooltipContent>
            </Tooltip>
          )}

          {!home && turnSections.length > 3 && (
            <ProximitySidebar
              sections={turnSections}
              side="left"
              className="conversation-timeline absolute inset-y-0 left-0 z-10 hidden xl:flex"
            />
          )}
        </div>

        {!home && <div ref={composerRef} className="composer-region relative z-10 shrink-0 pt-3 pb-5">
          <div className="composer-frame relative mx-auto w-full max-w-[752px]">
            <ExtensionWidgets widgets={chat.widgets} placement="aboveEditor" />
            {projectForSession({cwd},boot?.control?.projects||[])&&chat.loaded&&<ProjectSuggestions chatKey={chat.key} projectPath={cwd} revision={chat.messages.length} running={running} empty={empty} onSelect={text=>void onSend(text,[])}/>}
            <Composer
              chat={chat}
              stats={stats}
              commands={paletteCommands}
              models={models}
              hiddenModels={hiddenChatModels}
              onModelVisibilityChange={updateModelVisibility}
              thinkingLevels={thinkingLevels}
              onSend={onSend}
              onAbort={onAbort}
              queue={composerQueue}
              onModelChange={(provider, id) => sendCmd({ type: "set_model", provider, modelId: id })}
              onThinkingChange={(level) => sendCmd({ type: "set_thinking_level", level })}
              onSlash={() => {}}
              seed={seed}
              onSeedConsumed={() => setSeed(null)}
            />
            <ExtensionWidgets widgets={chat.widgets} placement="belowEditor" />
          </div>
        </div>}
      </main>

        </>
      )}

      </PageTransition>
      {Object.entries(fileWorkspaces).map(([key,pane])=><Suspense key={key} fallback={null}><FileWorkspace chatKey={key} focused={focusedEditor===key} onToggleFocus={()=>transitionUpdate(()=>setFocusedEditor(current=>current===key?null:key))} cwd={pane.cwd} request={pane.request} hidden={home||inSettings||key!==chat.key} onClose={()=>{setFocusedEditor(current=>current===key?null:current);setFileWorkspaces(previous=>{const next={...previous};delete next[key];return next;});}}/></Suspense>)}
      <ProjectDialog open={projectDialog} onOpenChange={setProjectDialog} cwd={cwd} onCreated={changeCwd}/>

      {(chat.error || offline) && <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center p-6"><div role="alert" className="pointer-events-auto w-full max-w-md rounded-2xl border bg-popover p-6 shadow-2xl"><h2 className="text-base font-semibold">Pi is unavailable</h2><p className="mt-3 break-words text-sm leading-relaxed text-muted-foreground">{chat.error || "The connection to the runtime was interrupted."}</p><p className="mt-3 text-xs leading-relaxed text-muted-foreground">Make sure the local server and Pi runtime are running, then reconnect. Runtime details are available in Settings → Installation.</p><button className="mt-5 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground" onClick={async()=>{reconnects.current=0;setOffline(false);if(!boot){try{const b=await get("/api/bootstrap");setBoot(b);dispatch(s=>({...s,error:null}));}catch(e:any){setChat({type:"snapshot_error",message:e.message});}}else await attach(keyRef.current || `new:${Date.now()}`,activePath || chat.state?.sessionFile || undefined);}}>Reconnect</button></div></div>}
      <DialogHost dialogs={chat.dialogs} authLinks={chat.authLinks} onRespond={onRespond} />
      <Toasts chat={chat} onDismiss={(id) => dispatch((s) => dismissToast(s, id))} />
      <Toaster position="bottom-right" theme="dark" />

    </div></FileOpenContext.Provider>
  );
}

function EmptyState({
  cwd,
  onPick,
}: {
  cwd: string;
  onPick: (text: string) => void;
}) {
  const [active, setActive] = useState(0);
  const reduce = useReducedMotion();
  const suggestions = [
    { label: "Build", icon: Code2, prompts: ["Build a new feature in this project", "Help me turn an idea into a working prototype", "Write tests for the main entry points"] },
    { label: "Explore", icon: ScanSearch, prompts: ["Walk me through the architecture of this codebase", "Explain how data flows through this project", "Find the most useful place to start contributing"] },
    { label: "Review", icon: GitPullRequest, prompts: ["Review the latest changes for bugs", "Find and fix any failing tests", "Look for performance bottlenecks in this project"] },
  ];
  return (
    <div className="welcome fade-up">
      <div className="mb-7 flex items-center gap-2.5 text-[13px] text-muted-foreground"><Brand className="size-6" />{cwd&&<span>{cwd.split(/[\\/]/).filter(Boolean).pop()}</span>}</div>
      <div>
        <h1 className="text-[clamp(28px,3.2vw,42px)] font-medium leading-[1.15] tracking-[-0.045em]">What are we working on?</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-muted-foreground">Build, explore, or review your next idea.</p>
      </div>

    </div>
  );
}
