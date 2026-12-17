import {useLanguage,tr} from "./lib/language";
import { beginSubmission, forgetComposerDraft } from "./lib/use-composer-queue";
import { hasSavedQueue } from "./lib/queue-storage";
import { validateGuiLaunchArgs } from "../../shared/launch-args";
import { getTheme, isLightTheme } from "./lib/theme";
import {PageTransition} from './components/transitions/page-transition';
import {LayoutMotion} from './components/transitions/WorkspaceMotion';
import {prefersReducedMotion,transitionUpdate} from './lib/motion';
import {FileOpenContext} from "./lib/file-workspace";
import { hasPendingEditorChanges } from "./lib/editor-session";
import {ProjectSuggestions}from"./components/ProjectSuggestions";
import { FindInChat } from "./components/FindInChat";
import { SelectionActions } from "./components/SelectionActions";
import { SquareTerminal, Network, GitBranch } from "lucide-react";
import type { SessionReviewRequest } from "./components/SessionActions";
import { TerminalDock } from "./components/TerminalDock";
import { WorkspaceCommands } from "./components/WorkspaceCommands";
import { TranscriptAnchor } from "./components/TranscriptAnchor";
import {indexVersions, replyVersions} from "./lib/message-versions";
import {MessageVersions} from "./components/MessageVersions";
import {PromptSuggestions} from "./components/PromptSuggestions";
import {projectForSession, workspacePath} from "../../shared/workspace";
import {conversationSections,groupedTranscript} from "./lib/transcript";
import { ChatSkeleton, HomeSkeleton, SettingsPanelFallback } from "@/components/ui/loading-shapes";
import { conversationRestoreTargets } from "./lib/conversation-actions";
import { FilesChanged } from "./components/FilesChanged";
import { fileChangeSummaries } from "./lib/file-changes";
import { ProjectDialog } from "./components/Projects";
import { HomeOverview } from "./components/HomeOverview";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, get, post, del, submitMessage, subscribeEvents } from "./lib/api";
import { blockText, chatReducer, initialChat, dismissToast, type ChatState } from "./lib/store";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { RightRail } from "./components/RightRail";
import { Composer, type ComposerEditor } from "./components/Composer";
import { forgetHistoryDraft } from "./lib/history-drafts";
import { visibleChatModels, readHiddenChatModels, saveHiddenChatModels } from "./lib/model-visibility";
import { RuntimeOutput, ExtensionWidgets } from './components/RuntimeOutput';
import { MessageRow, buildResultMap, summaryText } from "./components/Message";
import { DialogHost, Toasts } from "./components/Dialogs";
import { clearRequestDraft, reconcileRequestDrafts } from "./lib/request-drafts";

import { navigate, subscribeToRouteChanges, useRoutePath } from "./lib/route";
import { filterChatCommands, getPalettePrefs, subscribePalette } from "./lib/settings";
import { draftImagesFor, draftContextFor, hasUnflushedDraftText, isReadingDraftAttachments } from "./lib/use-composer-queue";
import { archiveInactive, clearSessionMeta, getSessionMeta } from "./lib/sessionmeta";
import { useComposerQueue } from "./lib/use-composer-queue";
import { deliverComposerDraft, queueOwner, type QueuedDraft } from "./lib/composer-queue";
import { Brand } from "./components/Brand";
import {SharedWorkspaceBackground} from "./components/SharedWorkspaceBackground";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { SlidingTabs } from "@/components/ui/sliding-tabs";
import ProximitySidebar from "@/components/ui/proximity-sidebar";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { ArrowDown } from "lucide-react";

const SettingsPage = lazy(() => import("./pages/SettingsPage").then(module => ({ default: module.SettingsPage })));
const SessionActions = lazy(() => import("./components/SessionActions").then(module => ({ default: module.SessionActions })));
const WorkerPanel = lazy(() => import("./components/WorkerPanel"));
const FileWorkspace=lazy(()=>import("./components/FileWorkspace"));
const LS_CWD = "ompfe.cwd";
const LS_FLAGS = "ompfe.flags";
const LS_SIDEBAR = "ompfe.sidebar.collapsed";
function workspaceBoot(url = "/api/bootstrap") {
  return api(url, { signal: AbortSignal.timeout(10000) });
}

import { useBackupPreferences } from "./lib/backup-preferences";

export default function App() {
  useBackupPreferences();
  const [lightTheme, setLightTheme] = useState(() => isLightTheme(getTheme()));
  useEffect(() => {
    const sync = () => setLightTheme(document.documentElement.style.colorScheme === "light");
    window.addEventListener("omp:appearance", sync);
    return () => window.removeEventListener("omp:appearance", sync);
  }, []);
  useLanguage();
  const [chat, dispatch] = useState<ChatState>(initialChat);
  const [interactionAnchor, setInteractionAnchor] = useState<HTMLDivElement | null>(null);
  const [boot, setBoot] = useState<any>(null);
  const [models, setModels] = useState<any[]>([]);
  const [modelCatalog, setModelCatalog] = useState<"loading" | "ready" | "failed">("loading");
  const modelCatalogRevision = useRef(0);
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
  // A view change can supersede an unopened chat without touching the live bridge.
  const workspaceViewIntent = useRef(0);
  const invalidateWorkspaceViewIntent = useCallback(() => { workspaceViewIntent.current++; }, []);
  useEffect(() => subscribeToRouteChanges(invalidateWorkspaceViewIntent), [invalidateWorkspaceViewIntent]);
  const openSettings = useCallback(() => {
    invalidateWorkspaceViewIntent();
    navigate("/settings");
  }, [invalidateWorkspaceViewIntent]);
  const closeSettings = useCallback(() => navigate("/"), []);
  const [focusedEditor,setFocusedEditor]=useState<string|null>(null);
  const [minimizedEditors, setMinimizedEditors] = useState<Set<string>>(() => new Set());
  const [fileWorkspaces,setFileWorkspaces]=useState<Record<string,{bridge:string;cwd:string;request:{path?:string;n:number;focus?:boolean}}>>({});
  const focusChatAfterMinimizing = useRef<string | null>(null);
  const deletingEditorOwners = useRef(new Set<string>());
  const [deletingEditors, setDeletingEditors] = useState<ReadonlySet<string>>(() => new Set());
  const retireFileWorkspace = useCallback((sessionId: string) => {
    if (focusChatAfterMinimizing.current === sessionId) focusChatAfterMinimizing.current = null;
    setFocusedEditor(current => current === sessionId ? null : current);
    setMinimizedEditors(previous => { const next = new Set(previous); next.delete(sessionId); return next; });
    setFileWorkspaces(previous => {
      if (!Object.hasOwn(previous, sessionId)) return previous;
      const next = { ...previous }; delete next[sessionId]; return next;
    });
  }, []);
  const [connected, setConnected] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);
  const composerEditor = useRef<ComposerEditor>(null);
  const [railOpen, setRailOpen] = useState(false);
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
      return validateGuiLaunchArgs(JSON.parse(localStorage.getItem(LS_FLAGS) || "[]"));
    } catch {
      return [];
    }
  });

  const keyRef = useRef<string | null>(null);
  const flagsRef = useRef(flags);
  const latestSession = useRef<string | undefined>(undefined);
  const attachVersion = useRef(0);
  const unsubRef = useRef<(() => void) | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const transcriptListRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const cwd = boot?.cwd ?? localStorage.getItem(LS_CWD) ?? "";
  const [offline,setOffline]=useState(false);
  const [home,setHome] = useState(true);
  const sessionPath = chat.state?.sessionFile || activePath;
  const session = useMemo(() => {
    if (!sessionPath) return undefined;
    const matches = (entry: any) => entry.path === sessionPath;
    return boot?.allSessions?.find(matches) ?? boot?.sessions?.find(matches);
  }, [boot?.allSessions, boot?.sessions, sessionPath]);
  const firstPrompt = useMemo(() => {
    const message = chat.messages.find(item => item.role === "user");
    return blockText(message?.content).trim().slice(0, 100).replace(/\s+/g, " ");
  }, [chat.messages]);
  const chatTitle = session?.name?.trim() || chat.title?.trim() || chat.state?.sessionName?.trim()
    || session?.preview?.trim() || firstPrompt || (chat.messages.length ? tr("Untitled chat") : tr("New session"));
  const changedFilesCwd = session?.cwd || cwd;
  const project = projectForSession({cwd: changedFilesCwd}, boot?.control?.projects || []);
  const changedFilesRoot = project?.path || changedFilesCwd;
  const results = useMemo(() => buildResultMap(chat.messages), [chat.messages]);
  const changes = useMemo(()=>fileChangeSummaries(chat.messages,results,changedFilesCwd),[chat.messages,results,changedFilesCwd]);
  const reports = useMemo(() => {
    // The map follows transcript order. Keep the tree stable across tool calls
    // in the same turn, but reset it when a later turn changes a file.
    let lastEdit = -1;
    for (const index of changes.keys()) lastEdit = index;
    const files = changes.get(lastEdit);
    let turnStart = lastEdit;
    while (turnStart > 0 && chat.messages[turnStart].role !== "user") turnStart--;
    const compact = chat.messages.findLastIndex(message => message.role === "compactionSummary");
    return {
      files, turnStart, cwd: changedFilesCwd, projectRoot: changedFilesRoot,
      compact, summary: compact < 0 ? "" : summaryText(chat.messages[compact]),
    };
  }, [changes, chat.messages, changedFilesCwd, changedFilesRoot]);
  const hasMessages = useMemo(() => chat.messages.some(message => message.role === "user" || message.role === "assistant"), [chat.messages]);
  const workspaceReady = !home && !inSettings && !offline && connected && chat.loaded && !chat.error
    && !!chat.key && !!chat.state?.sessionId;
  const activeChat = workspaceReady && hasMessages;
  const [terminalSessions, setTerminalSessions] = useState<Set<string>>(() => new Set());
  const [workerSession, setWorkerSession] = useState<string>();
  const [reviewRequest, setReviewRequest] = useState<SessionReviewRequest>();
  const consumeReviewRequest = useCallback((request: SessionReviewRequest) => {
    setReviewRequest(current => current === request ? undefined : current);
  }, []);
  const editorOwner = workspaceReady ? chat.state?.sessionId : undefined;
  const fileRequest = editorOwner && !minimizedEditors.has(editorOwner) ? fileWorkspaces[editorOwner]?.request : null;
  useLayoutEffect(() => {
    const owner = focusChatAfterMinimizing.current;
    if (!owner) return;
    if (editorOwner !== owner) { focusChatAfterMinimizing.current = null; return; }
    if (!minimizedEditors.has(owner)) return;
    // The overlay transition can leave chat briefly non-focusable after commit.
    // Retry only until CSS reveals it, and never pull focus from another control.
    const started = performance.now();
    let frame = requestAnimationFrame(restoreChatFocus);
    function restoreChatFocus(now: number) {
      if (focusChatAfterMinimizing.current !== owner || latestSession.current !== owner) return;
      const active = document.activeElement;
      if (active && active !== document.body && !active.closest(".file-panel-motion[hidden]")) {
        focusChatAfterMinimizing.current = null;
        return;
      }
      if (composerEditor.current?.focus() || now - started > 600) {
        focusChatAfterMinimizing.current = null;
      } else frame = requestAnimationFrame(restoreChatFocus);
    }
    return () => cancelAnimationFrame(frame);
  }, [editorOwner, minimizedEditors]);
  useEffect(() => {
    const bridge = chat.key;
    if (!editorOwner || !bridge) return;
    setFileWorkspaces(previous => {
      const current = previous[editorOwner];
      return !current || current.bridge === bridge ? previous : { ...previous, [editorOwner]: { ...current, bridge } };
    });
  }, [editorOwner, chat.key]);
  const terminalOwner = editorOwner;
  const toolsSession = fileRequest ? undefined : editorOwner; // Workers keep the existing visibility rules.
  const terminalOpen = !!terminalOwner && terminalSessions.has(terminalOwner);
  const editorCoversChat = () => !!fileRequest && !!document.querySelector(
    '.workspace-route.editor-focused, .file-panel-motion[data-overlay="true"]:not([hidden])',
  );
  const revealTerminal = (owner: string, cover = editorCoversChat()) => {
    if (!cover || !fileWorkspaces[owner] || minimizedEditors.has(owner)) return;
    setFocusedEditor(current => current === owner ? null : current);
    setMinimizedEditors(current => current.has(owner) ? current : new Set([...current, owner]));
  };
  const toggleTerminal = () => {
    if (!terminalOwner || !ownsChat()) return;
    const covered = editorCoversChat();
    if (covered) revealTerminal(terminalOwner, true);
    setTerminalSessions(previous => {
      const next = new Set(previous);
      if (!covered && next.has(terminalOwner)) next.delete(terminalOwner);
      else next.add(terminalOwner);
      return next;
    });
  };
  const linkedProject = !!chat.state?.isolatedCheckout && !!chat.state.toolPolicy?.project && !!chat.state.projectTrusted;
  const canBrowseFiles = workspaceReady && !!changedFilesCwd && (linkedProject || !!project || changes.size > 0);
  const canShowCards = activeChat && !fileRequest && !!(chat.state?.model?.id || stats?.tokens || Object.keys(chat.statuses).length);
  const canReview = linkedProject
    || (!!project && !!chat.state?.projectTrusted && workspacePath(project.path) === workspacePath(changedFilesCwd));

  const openFiles = useCallback((path?: string, focus = false) => {
    const key = keyRef.current;
    if (!editorOwner || latestSession.current !== editorOwner || !changedFilesCwd || !key ||
        key !== chat.key || deletingEditorOwners.current.has(editorOwner) || (!path && !canBrowseFiles)) return;
    transitionUpdate(() => {
      setMinimizedEditors(previous => {
        if (deletingEditorOwners.current.has(editorOwner)) return previous;
        const next = new Set(previous); next.delete(editorOwner); return next;
      });
      setFileWorkspaces(previous => deletingEditorOwners.current.has(editorOwner) ? previous : ({
        ...previous, [editorOwner]: {bridge: key, cwd: changedFilesCwd, request: {path, n: Date.now(), focus}},
      }));
    });
  }, [editorOwner, changedFilesCwd, canBrowseFiles, chat.key]);

  const [paletteVersion, setPaletteVersion] = useState(0);
  useEffect(() => subscribePalette(() => setPaletteVersion((v) => v + 1)), []);
  const paletteCommands = useMemo(
    () => filterChatCommands(chat.commands ?? [], getPalettePrefs()),
    [chat.commands, paletteVersion]
  );

  const lifecycleRevision = useRef(0);
  const setChat = useCallback((rec: any) => {
    if (rec.type === "extension_ui_request" && rec.method === "cancel") clearRequestDraft(rec.targetId);
    if (rec.type === "snapshot" && rec.state?.sessionId && Array.isArray(rec.dialogIds)) {
      reconcileRequestDrafts(rec.state.sessionId, rec.dialogIds);
    }
    if (["agent_start", "agent_settled", "turn_interrupted", "interruption_reviewed", "snapshot"].includes(rec.type)) lifecycleRevision.current++;
    dispatch((s) => chatReducer(s, rec));
  }, []);

  useEffect(() => {
    setRailOpen(false);
  }, [chat.key, chat.state?.sessionId, canShowCards]);

  useEffect(() => {
    localStorage.setItem(LS_SIDEBAR, sidebarCollapsed ? "1" : "0");
  }, [sidebarCollapsed]);

  /* ---------- bootstrap ---------- */
  useEffect(() => {
    const initialCwd = localStorage.getItem(LS_CWD) || "";
    const url = initialCwd ? `/api/bootstrap?cwd=${encodeURIComponent(initialCwd)}` : "/api/bootstrap";
    workspaceBoot(url)
      .then((b) => {
        setBoot(b);
        localStorage.setItem(LS_CWD, b.cwd);
      })
      .catch((e) => setChat({ type: "snapshot_error", message: String(e) }));
  }, []);


  const [reattaching, setReattaching] = useState(false);
  useEffect(() => {
    if (!window.__OMP_DESKTOP__) return;
    const controller = new AbortController();
    void fetch("/api/desktop/visible-chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: home || inSettings ? null : chat.key }),
      signal: controller.signal,
    }).catch(() => {});
    return () => controller.abort();
  }, [chat.key, home, inSettings]);
  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent).detail;
      if (id !== "runtime" && id !== "providers") return;
      localStorage.setItem("ompfe.settings.panel", id);
      navigate("/settings");
      window.dispatchEvent(new Event("omp:settings-panel"));
    };
    window.addEventListener("omp:failure-settings", open);
    return () => window.removeEventListener("omp:failure-settings", open);
  }, [navigate]);
  const [projectDialog,setProjectDialog] = useState(false);
  const projectOpener = useRef<HTMLElement | null>(null);
  const navigationOpener = useRef<HTMLElement | null>(null);
  const navigationTitle = useRef<HTMLHeadingElement | null>(null);
  function openProjectDialog(opener = document.activeElement) {
    projectOpener.current = opener instanceof HTMLElement ? opener : null;
    setProjectDialog(true);
  }
  function restoreOpener(opener: React.RefObject<HTMLElement | null>) {
    const target = opener.current;
    opener.current = null;
    if (target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true });
  }
  const [startAction, setStartAction] = useState<"project" | "chat" | null>(null);
  useEffect(() => {
    const start = (event: Event) => setStartAction((event as CustomEvent).detail);
    window.addEventListener("omp:setup-start", start);
    return () => window.removeEventListener("omp:setup-start", start);
  }, []);

  /* ---------- session lifecycle ---------- */
  const refreshModels = useCallback(async () => {
    const key = keyRef.current;
    if (!key) return;
    const version = attachVersion.current;
    const request = ++modelCatalogRevision.current;
    setModelCatalog("loading");
    const result = await api("/api/cmd", {
      method: "POST", body: JSON.stringify({ key, cmd: { type: "get_available_models" } }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (version !== attachVersion.current || request !== modelCatalogRevision.current || keyRef.current !== key) return;
    if (result?.ok && Array.isArray(result.data?.models)) {
      setModels(result.data.models);
      setModelCatalog("ready");
    } else setModelCatalog("failed");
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
    async (key: string, sessionPath?: string, sessionCwd?:string, projectChat = false, terminalOwner?:string,
      reconnectSession?: string) => {
      if (!cwd) return;
      const version = ++attachVersion.current;
      latestSession.current = undefined;
      unsubRef.current?.();
      unsubRef.current = null;
      stickRef.current = true;
      setConnected(false);
      setReattaching(false);
      setOffline(false);
      setModels([]);
      setModelCatalog("loading");
      setModelThinking(null);
      setStats(null);
      keyRef.current = key;
      const requestedKey = key;
      dispatch(current => {
        // Keep only the presentation of this exact previously opened chat while
        // reconnecting. The connection and native command owner above are
        // suspended until the next authoritative snapshot confirms the owner.
        if (reconnectSession && sessionPath && current.key === requestedKey &&
            current.state?.sessionId === reconnectSession && current.state?.sessionFile === sessionPath) {
          return { ...current, connected: false, loaded: false, error: null, live: null, tools: {},
            dialogs: [], authLinks: [], editorUpdate: null };
        }
        return { ...initialChat, key: requestedKey, loaded: false };
      });
      setActivePath(sessionPath ?? null);
      try {
        const owner = await api("/api/bridge", {
          method: "POST",
          body: JSON.stringify({ key, cwd: sessionCwd || cwd, sessionPath, projectChat, terminalOwner, args: flagsRef.current }),
          signal: AbortSignal.timeout(15000),
        });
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
            if (rec.type === "snapshot") {
              latestSession.current = rec.state?.sessionId;
              setConnected(true);
              setReattaching(false);
              setOffline(false);
            } else if (rec.type === "extension_ui_request" && rec.projectTrust === true) {
              // This same pending startup question can be replayed by a fresh stream
              // before Pi can produce its first snapshot.
              setReattaching(false);
              setOffline(false);
            }
            if (rec.type === "models_changed") { void refreshModels(); return; }
            if (rec.type === "packages_reload_failed") {
              setChat({ type: "extension_ui_request", method: "notify", notifyType: "error", message: "Pi could not reload extensions. Reload the session from Marketplace → Installed." });
              return;
            }
            setChat(rec);
            if (rec.type === 'provider_login_finished' && rec.connected) void refreshModels();
          },
          status => {
            if (version !== attachVersion.current || status === "open") return;
            setConnected(false);
            if (status === "error") setReattaching(true);
          }
        );
        const [cmds, st] = await Promise.all([
          post("/api/cmd", { key, cmd: { type: "get_commands" } }).catch(() => null),
          post("/api/cmd", { key, cmd: { type: "get_session_stats" } }).catch(() => null),
          refreshModels(),
        ]);
        if (version !== attachVersion.current) return;
        if (cmds?.ok) dispatch((s) => ({ ...s, commands: cmds.data?.commands ?? [] }));
        if (st?.ok) setStats(st.data);
      } catch (e: any) {
        if (version !== attachVersion.current) return;
        setChat({ type: "snapshot_error", message: String(e?.message ?? e) });
      }
    },
    [cwd, refreshModels]
  );

  useEffect(() => {
    // Home only needs summaries. Settings can request model and command metadata
    // without loading a potentially huge previous conversation.
    if (!boot || keyRef.current || (home && !inSettings)) return;
    const recent = inSettings ? undefined : boot.sessions?.[0];
    void attach(recent ? `s:${recent.path}` : `new:${crypto.randomUUID()}`, recent?.path, boot.cwd, !recent && !inSettings && !!projectForSession({ cwd: boot.cwd }, boot.control?.projects ?? []));
  }, [boot, attach, home, inSettings]);

  useEffect(() => {
    if (connected && !chat.error) { setOffline(false); return; }
    if (offline) return;
    if (chat.error) { setReattaching(false); return; }
    // Pi can intentionally ask for project trust during its first snapshot.
    // Keep that dialog actionable rather than treating a user decision as a timeout.
    if (!chat.key || !keyRef.current || (!chat.loaded && chat.dialogs.length && !reattaching)) return;
    const timer = window.setTimeout(() => {
      // EventSource already reconnects to the same bridge. Do not clear the
      // composer, undo history or live transcript while it is trying. A missing
      // bridge needs explicit recovery, especially for a never-saved conversation.
      setOffline(true);
      setReattaching(false);
    }, chat.loaded || reattaching ? 7000 : 15000);
    return () => clearTimeout(timer);
  }, [connected, chat.loaded, chat.error, chat.dialogs.length, reattaching, chat.key, offline]);

  const refreshState = useCallback(async (light = false) => {
    const key = keyRef.current;
    if (!key) return;
    const revision = lifecycleRevision.current;
    const generation = attachVersion.current;
    const [st, s, cmds] = await Promise.all([
      post("/api/cmd", { key, cmd: { type: "get_state", light: true } }).catch(() => null),
      post("/api/cmd", { key, cmd: { type: "get_session_stats" } }).catch(() => null),
      light ? null : post("/api/cmd", { key, cmd: { type: "get_commands" } }).catch(() => null),
    ]);
    if (key !== keyRef.current || revision !== lifecycleRevision.current || generation !== attachVersion.current) return;
    if (st?.ok) dispatch(x => {
      if (x.state?.sessionId && st.data.sessionId !== x.state.sessionId) return x;
      return { ...x, state: st.data, running: !!st.data.isStreaming || st.data.isSettled === false };
    });
    if (s?.ok) setStats(s.data);
    if (cmds?.ok) dispatch((x) => ({ ...x, commands: cmds.data?.commands ?? [] }));
  }, []);

  useEffect(() => {
    if ((!chat.running && chat.state?.isSettled !== false) || !chat.loaded) return;
    let refreshing = false;
    const timer = setInterval(() => {
      if (refreshing || document.hidden) return;
      refreshing = true;
      void refreshState(true).finally(() => { refreshing = false; });
    }, 5000);
    return () => clearInterval(timer);
  }, [chat.running, chat.loaded, chat.state?.isSettled, refreshState]);

  const refreshSessions = useCallback(async () => {
    const b = await workspaceBoot(`/api/bootstrap?cwd=${encodeURIComponent(cwd)}`).catch(() => null);
    if (b) setBoot((prev: any) => ({ ...prev, sessions: b.sessions,allSessions:b.allSessions,control:b.control }));
  }, [cwd]);
  useEffect(() => {
    if (!chat.loaded || !chat.state) return;
    const path = chat.state.sessionFile ?? null;
    if (path !== activePath) { setActivePath(path); void refreshSessions(); }
  }, [chat.loaded, chat.state?.sessionFile, activePath, refreshSessions]);

  const originKey = chat.key;
  const originSession = chat.state?.sessionId;
  const originVersion = attachVersion.current;
  const ownsChat = useCallback(() => !!originKey && !!originSession && keyRef.current === originKey &&
    latestSession.current === originSession && attachVersion.current === originVersion,
    [originKey, originSession, originVersion]);
  const reviewAvailable = workspaceReady && canReview;
  function requestSessionReview(kind: SessionReviewRequest["kind"], opener?: HTMLElement | null) {
    if (!reviewAvailable || !originKey || !originSession || !ownsChat()) return;
    const target = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setReviewRequest({ key: originKey, sessionId: originSession, kind, opener: target });
  }
  useEffect(() => {
    setReviewRequest(request => request && reviewAvailable && request.key === originKey && request.sessionId === originSession ? request : undefined);
  }, [reviewAvailable, originKey, originSession]);


  const sendCmd = useCallback(
    async (cmd: any) => {
      if (!ownsChat()) return null;
      const r = await post("/api/cmd", { key: originKey, cmd: { ...cmd, expectedSession: originSession } })
        .catch((e) => ({ ok: false, error: String(e) }));
      if (!ownsChat()) return null;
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
    [refreshState, setChat, ownsChat, originKey, originSession]
  );

  const running = !!(chat.running || chat.state?.isStreaming || chat.state?.isSettled === false);
  const queueBridge = chat.key;
  const ownerKey = queueOwner(queueBridge, chat.state);
  const queueBridges = useRef(new Map<string, string>());
  const queuedFiles = useRef(new Map<string, string>());
  useEffect(() => {
    const sessionId = chat.state?.sessionId;
    if (chat.loaded && queueBridge && ownerKey && sessionId && sessionId === latestSession.current) {
      queueBridges.current.set(ownerKey, queueBridge);
      const file = chat.state?.sessionFile;
      if (file) queuedFiles.current.set(ownerKey, file);
    }
  }, [ownerKey, queueBridge, chat.loaded, chat.state?.sessionFile, chat.state?.sessionId]);
  const deliverQueuedDraft = useCallback(async (owner: string, draft: QueuedDraft, interrupt: boolean, canSend: () => boolean): Promise<"sent" | "wait"> => {
    const key = queueBridges.current.get(owner);
    if (!key) throw Error("Reopen the original chat to send this draft.");
    const result = await deliverComposerDraft({
      bridge: key, owner, draft, interrupt,
      canSend: () => {
        if (keyRef.current === key && (!latestSession.current || owner !== `session:${latestSession.current}`)) return false;
        return (!interrupt || keyRef.current === key) && queueBridges.current.get(owner) === key && canSend();
      },
      call: cmd => cmd.type === "get_state" ? post("/api/cmd", { key, cmd }) :
        submitMessage(key, cmd, draft.id),
    });
    if (result === "sent" && keyRef.current === key) void refreshState();
    return result;
  }, [refreshState]);
  const persistent = chat.state?.persistent !== false;
  const interrupted = chat.state?.interruptedTurn;
  const interruptedJobs = chat.state?.interruptedJobs || 0;
  const awaitingDecision = !!(chat.dialogs.length || chat.state?.toolPolicy?.proposal);
  const composerQueue = useComposerQueue(home && !inSettings ? null : ownerKey, connected && chat.loaded && !running && !interrupted && !interruptedJobs && !awaitingDecision && !chat.state?.isCompacting && !chat.state?.pendingMessageCount, deliverQueuedDraft, persistent, queueBridge);
  // A plan action belongs to a specific proposal. Never recover it as an editable
  // follow-up, which could replay an approval or toggle planning a second time.
  const onPlanCommand = async (command: string) => {
    if (composerQueue.restoring || !connected || !ownsChat() || !originKey || !ownerKey || running || !chat.state?.toolPolicy?.planning) return false;
    const requestId = crypto.randomUUID();
    const release = beginSubmission(ownerKey, { id: requestId, text: command, images: [] }, false);
    if (!release) return false;
    try {
      const result = await submitMessage(originKey, {
        type: "prompt", expectedSession: originSession, message: command,
        planReviewId: chat.state.toolPolicy.proposal?.id ?? null,
      }, requestId);
      if (ownsChat()) await refreshState();
      return !!result?.ok;
    } finally { release(); }
  };
  const recoverDraft = composerQueue.recover;
  const deferDraft = composerQueue.defer;
  const onSend = useCallback(async (text: string, images: any[], thinkingLevel?: string) => {
    const id = crypto.randomUUID();
    const retain = (error: string, staleDelivery = false) => {
      recoverDraft(text, images, error, id, staleDelivery);
      return false;
    };
    if (composerQueue.restoring || !ownerKey) return false;
    if (!connected || !ownsChat() || !originKey || running) return retain("Chat changed, disconnected or busy. Review before sending.");
    const release = beginSubmission(ownerKey, {id, text, images}, persistent);
    if (!release) return retain("Another message is being submitted. Review before resuming.");
    try {
      await release.saved;
    } catch {
      release(false);
      return retain("Could not save this message for recovery. Keep the window open and check available storage.");
    }
    const result = await submitMessage(originKey, {
      type: "prompt", expectedSession: originSession, message: text, thinkingLevel,
      images: images.map(({ data, mimeType }) => ({ type: "image", data, mimeType })),
    }, id).catch(() => ({ ok: false, uncertainDelivery: true, error: "Delivery uncertain. Check the original conversation before resuming." }));
    release(!!result?.ok);
    // Do not send with a different thinking level just because another turn won admission.
    if (!result?.ok && result?.queueWhenIdle && !thinkingLevel && ownsChat()) {
      deferDraft({ id, text, images });
      return true;
    }
    if (!result?.ok) return retain(result?.error ?? "Check delivery before retrying.", !!(result?.staleDelivery || result?.uncertainDelivery));
    if (ownsChat()) setTimeout(() => { if (ownsChat()) void refreshState(); }, 400);
    return true;
  }, [connected, ownsChat, originKey, originSession, running, recoverDraft, deferDraft, refreshState, ownerKey, persistent, composerQueue.restoring]);

  useEffect(() => {
    const stop = (event: Event) => void sendCmd({type:"session_controls", sessionId:originSession,
      action:"stopDelegate", id:(event as CustomEvent).detail});
    window.addEventListener("omp:stop-delegate", stop);
    return () => window.removeEventListener("omp:stop-delegate", stop);
  }, [sendCmd, originSession]);
  const pauseQueue = composerQueue.pause;
  useEffect(() => {
    if (interrupted || interruptedJobs) pauseQueue();
  }, [interrupted?.started, interruptedJobs, ownerKey, pauseQueue]);
  useEffect(() => {
    for (const owner of queueBridges.current.keys()) {
      if (owner !== ownerKey && !composerQueue.queuedOwners.includes(owner)) {
        queueBridges.current.delete(owner);
        queuedFiles.current.delete(owner);
      }
    }
  }, [ownerKey, composerQueue.queuedOwners]);
  const retainedKeys = JSON.stringify([...new Set([
    ...Object.values(fileWorkspaces).map(pane => pane.bridge),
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
    if (!ownsChat()) return;
    pauseQueue();
    await sendCmd({ type: "abort" });
  }, [pauseQueue, sendCmd, ownsChat]);

  const onRespond = useCallback(async (d: any, response: any) => {
    const key = originKey;
    if (!key || keyRef.current !== key || attachVersion.current !== originVersion) return false;
    try {
      await api("/api/ui", { method: "POST",
        body: JSON.stringify({ key, response: { id: d.id, ...response } }), signal: AbortSignal.timeout(10000) });
      if (key !== keyRef.current || attachVersion.current !== originVersion) return false;
      dispatch((s) => ({ ...s, dialogs: s.dialogs.filter((x) => x.id !== d.id) }));
      return true;
    } catch (error: any) {
      if (key !== keyRef.current || attachVersion.current !== originVersion) return false;
      if (error?.name === "TimeoutError") { setOffline(true); setReattaching(false); }
      setChat({ type: 'extension_ui_request', method: 'notify', notifyType: 'error', message: 'Could not confirm your answer: ' + error.message });
      return false;
    }
  }, [originKey, originVersion]);

  async function reconnect() {
    setOffline(false);
    if (!boot) {
      try {
        const initialCwd = localStorage.getItem(LS_CWD);
        const b = await workspaceBoot(initialCwd ? `/api/bootstrap?cwd=${encodeURIComponent(initialCwd)}` : undefined);
        setBoot(b);
        dispatch(s => ({ ...s, error: null }));
      } catch (error: any) { setChat({ type: "snapshot_error", message: error.message }); }
    } else {
      const sessionPath = activePath || chat.state?.sessionFile || undefined;
      const owner = chat.state?.persistent === true && sessionPath === chat.state?.sessionFile &&
        chat.key === keyRef.current && typeof chat.state?.sessionId === "string" ? chat.state.sessionId : undefined;
      await attach(keyRef.current || `new:${crypto.randomUUID()}`, sessionPath, undefined, false, undefined, owner);
    }
  }

  const copy = useCallback(async (text: string) => {
    if (!navigator.clipboard?.writeText) throw Error("Clipboard unavailable.");
    await navigator.clipboard.writeText(text);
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
    window.dispatchEvent(new Event("omp:limits-changed"));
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
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !prefersReducedMotion() ? "smooth" : "instant" });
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
      if(e.defaultPrevented || document.documentElement.dataset.desktopSetup === "true")return;
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === "TEXTAREA" || tag === "INPUT";
      if ((e.target as HTMLElement)?.closest?.('[role="dialog"], [role="alertdialog"], [contenteditable="true"]')) return;
      if (e.key === "Escape" && !typing) {
        if (!inSettings && !home && chat.dialogs.length) return;
        if (inSettings) navigate("/");
        else if (!home && (chat.running || chat.state?.isStreaming)) onAbort();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chat.running, chat.state?.isStreaming, chat.dialogs.length, onAbort, inSettings, home]);

  /* ---------- actions ---------- */
  const leaveProject = async () => {
    const previous = attachVersion.current;
    const viewIntent = ++workspaceViewIntent.current;
    const stillCurrent = () => previous === attachVersion.current && viewIntent === workspaceViewIntent.current;
    try {
      const b = await workspaceBoot();
      if (!stillCurrent()) return;
      localStorage.setItem(LS_CWD, b.cwd);
      setBoot(b);
      navigate("/");
      setHome(false);
      await attach(`new:${crypto.randomUUID()}`, undefined, b.cwd);
    } catch (error) {
      if (stillCurrent())
        setChat({ type: "bridge_error", message: (error as Error).message });
    }
  };
  const newSession = () => {void leaveProject();};
  useEffect(() => {
    if (!startAction || !boot) return;
    setStartAction(null);
    navigate("/");
    if (startAction === "project") {
      setProjectDialog(true);
    } else {
      setHome(false);
      void attach(`new:${crypto.randomUUID()}`, undefined, boot.cwd);
    }
  }, [startAction, boot, attach]);
  const newProjectChat=(path:string)=>{localStorage.setItem(LS_CWD,path);setBoot((b:any)=>({...b,cwd:path}));navigate("/");setHome(false);attach(`new:${crypto.randomUUID()}`,undefined,path,true);};
  const [searchTarget, setSearchTarget] = useState<{path:string; stamp:number;query:string}>();
  useEffect(() => {
    if (!searchTarget || !chat.loaded || chat.state?.sessionFile !== searchTarget.path) return;
    stickRef.current = false;
    const timer = setTimeout(() => setSearchTarget(undefined), 500);
    return () => clearTimeout(timer);
  }, [searchTarget, chat.loaded, chat.state?.sessionFile]);
  const openSession = (s: any) => {
    invalidateWorkspaceViewIntent();
    setSearchTarget(undefined);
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
      if (document.documentElement.dataset.desktopSetup === "true") return;
      if (detail?.action === 'new') { newSession(); return; }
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
    const version = attachVersion.current;
    if ((s.id && hasSavedQueue("session:" + s.id)) || composerQueue.queuedOwners.some(owner => queuedFiles.current.get(owner) === s.path) || (s.path === activePath && composerQueue.items.length)) {
      setChat({type:"bridge_error", message:"Send or remove this chat’s queued messages before deleting it."});
      return;
    }
    const currentOwner = chat.state?.sessionId;
    const fileOwner = typeof s.id === "string" && s.id ? s.id
      : s.path === activePath && s.path === chat.state?.sessionFile &&
        chat.key === keyRef.current && currentOwner === latestSession.current ? currentOwner : undefined;
    if (fileOwner) {
      if (deletingEditorOwners.current.has(fileOwner)) return;
      if (hasPendingEditorChanges(fileOwner)) {
        toast.warning(tr("Save or close this chat’s unsaved files before deleting it."));
        return;
      }
      // Lock the native owner before dispatching the request, even if a panel transition is queued.
      deletingEditorOwners.current.add(fileOwner);
      setDeletingEditors(new Set(deletingEditorOwners.current));
    }
    let warning: string | undefined;
    try {
      const result = await del<{ warning?: string }>(`/api/session?path=${encodeURIComponent(s.path)}`);
      warning = result.warning;
      if (fileOwner) retireFileWorkspace(fileOwner);
    }
    catch (error) {
      setChat({ type: "bridge_error", message: (error as Error).message });
      return;
    }
    finally {
      if (fileOwner) {
        deletingEditorOwners.current.delete(fileOwner);
        setDeletingEditors(new Set(deletingEditorOwners.current));
      }
    }
    clearSessionMeta(s.path);
    if (s.id) {
      reconcileRequestDrafts(s.id, []);
      forgetComposerDraft("session:" + s.id);
      forgetHistoryDraft(s.id);
      try { localStorage.removeItem("omg:review-threads:" + s.id); } catch { /* Local storage unavailable. */ }
    }
    if (version === attachVersion.current && activePath === s.path) newSession();
    if (warning) setChat({ type: "extension_ui_request", method: "notify", notifyType: "warning", message: warning });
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
      if (keyRef.current && latestSession.current) await post("/api/cmd", { key: keyRef.current,
        cmd: { type: "set_session_name", name, expectedSession: latestSession.current } });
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
    workspaceBoot(`/api/bootstrap?cwd=${encodeURIComponent(next)}`)
      .then(b => { if (version === attachVersion.current) setBoot(b); })
      .catch(error => {
        if (version === attachVersion.current) setChat({ type: "snapshot_error", message: error.message });
      });
  };
  const setFlags = (f: string[]) => {
    validateGuiLaunchArgs(f);
    flagsRef.current = f;
    setFlagsState(f);
    localStorage.setItem(LS_FLAGS, JSON.stringify(f));
  };

  const replayUserMessage = useCallback(async (user: any, text: string, edit?: { images: any[]; leaf?: string }) => {
    if (composerQueue.restoring || !ownsChat() || running || user?.role !== "user") return false;
    const images = edit?.images ?? (Array.isArray(user.content) ? user.content.filter((part: any) => part.type === "image") : []);
    const preserve = () => {
      if (edit && ownsChat()) return false;
      recoverDraft(text, images, "Conversation changed. Check this edit before resuming.", crypto.randomUUID());
      return false;
    };
    // Before attempting a rewind, an edited historical message still has its
    // own draft. A plain queued copy would lose the branch it was meant for.
    const preserveBeforeRewind = () => edit ? false : preserve();
    const response = await sendCmd({ type: "get_entries", transcriptIndex: true });
    if (!response?.ok || !ownsChat() || (edit?.leaf && response.data.leafId !== edit.leaf)) return preserveBeforeRewind();
    const id = conversationRestoreTargets([user], response.data.entries).get(0);
    if (!id) return preserveBeforeRewind();
    const result = await sendCmd({ type: "navigate_tree", entryId: id, summarize: false,
      expectedLeaf: response.data.leafId, keepDraft: true });
    if (!result?.ok || result.data?.cancelled || !ownsChat()) return preserve();
    // The host broadcasts a fresh branch snapshot. Reattaching here would discard
    // concurrent events and could accidentally target a different conversation.
    const sent = await onSend(text, images);
    // After navigating, failed submissions are recoverable in the paused queue.
    // Close the composer editor so a retry cannot rewind the branch a second time.
    return sent || !!edit;
  }, [ownsChat, running, sendCmd, recoverDraft, onSend, composerQueue.restoring]);

  const regenerate = useCallback(async (index: number) => {
    const user = chat.messages.slice(0, index).findLast(m => m.role === "user");
    if (!user) return;
    const text = typeof user.content === "string" ? user.content :
      (user.content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n");
    await replayUserMessage(user, text);
  }, [chat.messages, replayUserMessage]);

  function editMessage(index: number, text: string) {
    return replayUserMessage(chat.messages[index], text);
  }

  const [runningPaths, setRunningPaths] = useState<ReadonlySet<string>>(() => new Set());
  type ActiveWork = { id: string; cwd: string; files?: string[] };
  const [otherWork, setOtherWork] = useState<ActiveWork[]>([]);
  const [ignoredConflict, setIgnoredConflict] = useState("");
  const conflicts = otherWork.filter(work => work.id !== chat.state?.sessionId && workspacePath(work.cwd) === workspacePath(changedFilesCwd));
  const conflictKey = conflicts.length ? chat.state?.sessionId + "/" + conflicts.map(work => work.id).join("/") : "";
  const conflictChat = conflicts.length ? (boot?.allSessions ?? boot?.sessions ?? []).find((item: {id:string}) => item.id === conflicts[0].id) : undefined;
  const sharedFiles = Array.from(new Set(conflicts.flatMap(work => work.files ?? [])));
  const [waitingPaths, setWaitingPaths] = useState<Record<string, string>>({});
  const [outcomes, setOutcomes] = useState<Record<string, {at:number; failed:boolean}>>({});
  const [seen, setSeen] = useState<Record<string, number>>(readSeen);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === seenKey) setSeen(previous => mergeSeen(previous, readSeen()));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const [activityReady, setActivityReady] = useState(false);
  const currentOutcome = activeChat && activePath ? outcomes[activePath]?.at : undefined;
  useEffect(() => {
    if (!activePath || !currentOutcome) return;
    const mark = () => {
      if (!document.hasFocus() || document.hidden) return;
      const merged = mergeSeen(readSeen(), { [activePath]: currentOutcome });
      try { localStorage.setItem(seenKey, JSON.stringify(merged)); } catch { /* Keep in memory. */ }
      setSeen(previous => mergeSeen(previous, merged));
    };
    mark();
    window.addEventListener("focus", mark);
    document.addEventListener("visibilitychange", mark);
    return () => {
      window.removeEventListener("focus", mark);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [activePath, currentOutcome]);
  const unread = useMemo(() => Object.fromEntries(Object.entries(outcomes)
    .filter(([path, result]) => result.at !== seen[path] && !waitingPaths[path] && !runningPaths.has(path))
    .map(([path, result]) => [path, result.failed ? "failed" : "completed"])), [outcomes, seen, runningPaths, waitingPaths]);
  function stepChat(direction: number, attention = false) {
    const sessions = boot?.allSessions ?? boot?.sessions ?? [];
    const index = sessions.findIndex((s: {path:string}) => s.path === activePath);
    for (let n = 1; n <= sessions.length; n++) {
      const row = sessions[((index < 0 && direction < 0 ? 0 : index) + n * direction + sessions.length) % sessions.length];
      if (!row || getSessionMeta(row.path).archived || (attention && !waitingPaths[row.path] && !unread[row.path])) continue;
      if (row.path !== activePath || !activeChat) openSession(row);
      return;
    }
  }
  const sidebarReady = !!boot && !inSettings;
  useEffect(() => {
    if (!sidebarReady) {
      setActivityReady(false);
      return;
    }
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const { paths, waiting = {}, work = [], outcomes = {} } = await api<{ outcomes?: Record<string, {at:number; failed:boolean}>; work?: ActiveWork[]; paths: string[]; waiting?: Record<string, string> }>("/api/sessions/running", { signal: request.signal });
        if (!request.signal.aborted) {
          setActivityReady(true);
          setOutcomes(current => JSON.stringify(current) === JSON.stringify(outcomes) ? current : outcomes);
          setOtherWork(current => JSON.stringify(current) === JSON.stringify(work) ? current : work);
          setWaitingPaths(current => Object.keys(current).length === Object.keys(waiting).length &&
            Object.keys(waiting).every(path => current[path] === waiting[path]) ? current : waiting);
          setRunningPaths(current => current.size === paths.length && paths.every(path => current.has(path))
            ? current
            : new Set(paths));
        }
      } catch {
        if (!request.signal.aborted) {
          setActivityReady(false);
          setRunningPaths(current => current.size ? new Set() : current);
          setWaitingPaths(current => Object.keys(current).length ? {} : current);
        }
      } finally {
        if (!request.signal.aborted) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => { request.abort(); clearTimeout(timer); };
  }, [sidebarReady, activePath, running, chat.dialogs.length, chat.state?.toolPolicy?.proposal?.id]);
  useEffect(() => {
    if (!sidebarReady || !activityReady || !boot?.allSessions) return;
    function applyPolicy() {
      try {
        archiveInactive(boot.allSessions, row => {
          const owner = "session:" + row.id;
          const draft = "ompfe.draft." + owner;
          return row.path === activePath || row.path === sessionPath || runningPaths.has(row.path) ||
            !!waitingPaths[row.path] || !!unread[row.path] || hasSavedQueue(owner) ||
            !!localStorage.getItem(draft)?.trim() || hasUnflushedDraftText(draft) || isReadingDraftAttachments(draft) ||
            !!draftImagesFor(draft).length || !!draftContextFor(draft).length;
        });
      } catch { /* Leave sessions alone when browser storage is unavailable. */ }
    }
    const timer = window.setTimeout(applyPolicy, 1500);
    const interval = window.setInterval(applyPolicy, 600000);
    window.addEventListener("omp:archive-policy", applyPolicy);
    return () => {
      clearTimeout(timer); clearInterval(interval);
      window.removeEventListener("omp:archive-policy", applyPolicy);
    };
  }, [sidebarReady, activityReady, boot?.allSessions, activePath, sessionPath, runningPaths, waitingPaths, unread]);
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
    await sendCmd({ type: "navigate_tree", entryId, summarize: false });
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
          onEditInComposer: message.role === "user" && !running
            ? (text: string) => composerEditor.current?.begin(message, text) : undefined,
          onEdit: message.role === "user" && !running ? (text: string) => editMessage(index, text) : undefined,
        };
        return <>
          {versions.length > 1 ? (
            <MessageVersions versions={versions} currentTimestamp={message.timestamp} currentMessage={message}
              files={files} cwd={changedFilesCwd} projectRoot={changedFilesRoot}
              onContinue={async id => {
                await sendCmd({ type: "navigate_tree", entryId: id, summarize: false });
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
  }, [priorRows, chat.tools, chat.live, running, history, visibleMessages, results, home, inSettings]);

  const empty = chat.loaded && visibleMessages.length === 0 && !chat.live;

  const turnSections = useMemo(() => conversationSections(visibleMessages), [visibleMessages]);



  return (
    <FileOpenContext.Provider value={openFiles}><div className="app-shell relative isolate flex h-full w-full overflow-hidden bg-background text-foreground">
      <SharedWorkspaceBackground/>
      <PageTransition id={inSettings?"settings":"workspace"} transition="fade" duration={180} className={`workspace-route flex h-full min-h-0 min-w-0 flex-1 ${fileRequest&&focusedEditor===editorOwner&&!inSettings&&!home?"editor-focused":""}`}>
      {inSettings ? (
        <Suspense fallback={<div className="min-w-0 flex-1 p-6"><SettingsPanelFallback panel="runtime" /></div>}>
        <SettingsPage
          onBack={closeSettings}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={()=>transitionUpdate(()=>setSidebarCollapsed(v=>!v))}
          chat={chat}
          thinkingLevels={thinkingLevels}
          config={boot?.config}
          onConfigSaved={(c) => setBoot((b: any) => ({ ...b, config: c }))}
          onSuggestionRoleSaved={value => setBoot((b: any) => b && ({
            ...b, config: { ...b.config, data: { ...b.config?.data, modelRoles: { ...b.config?.data?.modelRoles, smol: value } } },
          }))}
          onRunCommand={text => {
            if (!ownsChat()) return;
            invalidateWorkspaceViewIntent();
            setHome(false);
            closeSettings();
            void onSend(text, []);
          }}
          flags={flags}
          setFlags={setFlags}
          onRestart={async () => {
            const current = keyRef.current;
            const version = attachVersion.current;
            const file = chat.state?.sessionFile || activePath;
            try {
              if (running || composerQueue.items.length || chat.state?.backgroundJobs || chat.dialogs.length)
                throw Error("Finish pending work or clear queued messages before restarting.");
              if (originSession && !file) {
                const draft = "ompfe.draft.session:" + originSession;
                const text = (() => { try { return localStorage.getItem(draft); } catch { return null; } })();
                if (text?.trim() || hasUnflushedDraftText(draft) || isReadingDraftAttachments(draft) || draftImagesFor(draft).length || draftContextFor(draft).length)
                  throw Error("This unsent draft would be lost on restart. Return to the chat to send it, copy it, or clear it first.");
              }
              const restart = current ? await del(`/api/bridge?key=${encodeURIComponent(current)}`) : null;
              if (version === attachVersion.current) await attach(current || `new:${crypto.randomUUID()}`, restart?.empty ? undefined : file || undefined);
            } catch (error) {
              setChat({type:"extension_ui_request",method:"notify",notifyType:"error",message:(error as Error).message,id:crypto.randomUUID()});
            }
          }}
          info={{ ...boot, cwd, projectPath: projectForSession({ cwd }, boot?.control?.projects || [])?.path }}
          onRefreshState={refreshState}
          onRefreshModels={refreshModels}
          chatModels={models}
          hiddenChatModels={hiddenChatModels}
          onChatModelsVisibilityChange={updateModelVisibility}
        />
        </Suspense>
      ) : (
        <>
      <LayoutMotion><div className="sidebar-container hidden h-full shrink-0 overflow-hidden md:flex" style={{width:sidebarCollapsed?64:264}}>
        <Sidebar
          cwd={cwd}
          loading={!boot}
          onHome={()=>{invalidateWorkspaceViewIntent();transitionUpdate(()=>setHome(true));}}
          onNewProject={() => openProjectDialog()}
          onLeaveProject={leaveProject}
          onNewProjectChat={newProjectChat}
          projects={boot?.control?.projects || []}
          sessions={boot?.allSessions ?? boot?.sessions ?? []}
          activeSessionPath={activePath}
          homeActive={home}
          busy={running}
          runningPaths={runningPaths}
          waitingPaths={waitingPaths} unread={unread}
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
        <SheetContent side="left" className="w-[280px] border-sidebar-border bg-sidebar p-0"
          onOpenAutoFocus={event => {
            if (navigationTitle.current) { event.preventDefault(); navigationTitle.current.focus(); }
          }}
          onCloseAutoFocus={event => { event.preventDefault(); restoreOpener(navigationOpener); }}>
          <SheetTitle ref={navigationTitle} tabIndex={-1} className="sr-only">{tr("Navigation")}</SheetTitle>
          <Sidebar
            cwd={cwd}
            loading={!boot}
            onHome={()=>{invalidateWorkspaceViewIntent();setHome(true);setMobileNav(false);}}
            onNewProject={() => {
              const opener = navigationOpener.current;
              navigationOpener.current = null;
              setMobileNav(false);
              openProjectDialog(opener);
            }}
            onNewProjectChat={path=>{newProjectChat(path);setMobileNav(false);}}
            projects={boot?.control?.projects || []}
            sessions={boot?.allSessions ?? boot?.sessions ?? []}
            activeSessionPath={activePath}
            homeActive={home}
            busy={running}
            runningPaths={runningPaths} waitingPaths={waitingPaths} unread={unread}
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

      <main className={`workspace-main relative isolate flex min-w-0 flex-1 flex-col ${home?"is-home":empty && !terminalOpen?"is-empty":""}`}>

        <TopBar
          home={home}
          chatKey={chat.key ?? undefined}
          showWindowControls={!fileRequest || home}
          title={home ? tr("Home") : chatTitle}
          cwd={changedFilesCwd}
          inProject={!!project}
          onLeaveProject={leaveProject}
          connected={activeChat}
          modelId={chat.state?.model?.id}
          provider={chat.state?.model?.provider}
          running={running}
          notice={chat.notice}
          contextPercent={chat.state?.contextUsage?.percent}
          actions={<>{terminalOwner && <Tooltip><TooltipTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={tr("Toggle integrated terminal")} aria-pressed={terminalOpen}
                onClick={toggleTerminal} className="floating-toolbar-button size-9 text-muted-foreground">
                <SquareTerminal className="size-4"/>
              </Button>
            </TooltipTrigger><TooltipContent>{tr("Integrated terminal")}</TooltipContent></Tooltip>}
            {toolsSession && activeChat && <Tooltip><TooltipTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={tr("Manage subagents")} aria-haspopup="dialog"
                onClick={() => setWorkerSession(toolsSession)} className="floating-toolbar-button size-9 text-muted-foreground">
                <Network className="size-4"/>
              </Button>
            </TooltipTrigger><TooltipContent>{tr("Subagents")}</TooltipContent></Tooltip>}
          {reviewAvailable && <Tooltip><TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={tr("Git review")} onClick={event => requestSessionReview("review", event.currentTarget)}
              className="floating-toolbar-button size-9 text-muted-foreground"><GitBranch className="size-4"/></Button>
          </TooltipTrigger><TooltipContent>{tr("Git review")}</TooltipContent></Tooltip>}
          {!home && chat.state?.sessionId && (hasMessages || reviewAvailable) && <Suspense fallback={null}>
            <SessionActions key={chat.state.sessionId} visible={workspaceReady} title={chatTitle}
              canReview={canReview} chat={chat} cmd={sendCmd} queued={!!composerQueue.items.length} onWorkspace={newProjectChat}
              ownsChat={ownsChat} reviewRequest={reviewRequest} onReviewConsumed={consumeReviewRequest}/>
          </Suspense>}</>}
          onOpenFiles={canBrowseFiles && !fileRequest ? () => openFiles() : undefined}
          filesOpen={!!fileRequest}
          showWorkspaceCards={canShowCards}
          inspector={canShowCards && railOpen ? <RightRail key={chat.state?.sessionId} onClose={() => setRailOpen(false)} chat={chat} stats={stats} cwd={project && chat.state?.projectTrusted ? changedFilesCwd : undefined} /> : null}
          railOpen={canShowCards && railOpen}
          onOpenSidebar={() => {
            navigationOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setMobileNav(true);
          }}
          onToggleRail={() => transitionUpdate(()=>setRailOpen((v) => !v))}
        />

        <div className="transcript-region relative min-h-0 flex-1">
          {!home && chat.loaded && <FindInChat key={chat.key} rows={history} target={searchTarget?.path === chat.state?.sessionFile ? searchTarget : undefined}/>}
          <div ref={scrollRef} className="transcript-scroll h-full overflow-y-auto">
          {home ? <SkeletonReveal loading={!boot} skeleton={<HomeSkeleton />} label={tr("Loading workspace")}>
            <HomeOverview projects={boot?.control?.projects ?? []} sessions={boot?.allSessions ?? boot?.sessions ?? []}
              runningPaths={runningPaths} waitingPaths={waitingPaths} activePath={activePath} running={running}
              onCreate={() => openProjectDialog()} onProject={changeCwd} onProjectChat={newProjectChat}
              onSession={openSession} onNewChat={newSession} />
          </SkeletonReveal> : <>
            <div className="transcript-content mx-auto w-full max-w-[800px] py-8">
              <SkeletonReveal loading={!chat.error && !offline && !chat.loaded && !chat.key?.startsWith("new:")} skeleton={<ChatSkeleton/>} label={tr("Loading conversation history")}>
              {!chat.error && !offline && (chat.loaded || chat.key?.startsWith("new:")) && visibleMessages.length === 0 && !chat.live && (
                <EmptyState cwd={projectForSession<{path:string;name:string}>({cwd},boot?.control?.projects||[])?.name||""} />
              )}
              <SelectionActions key={chat.key} chatKey={chat.key} container={transcriptListRef} />
              <div ref={transcriptListRef} className="transcript-list">
                {priorRows}
                {tail}
                {(interrupted || interruptedJobs > 0) && !running && <div role="alert" className="workspace-floating-surface my-3 space-y-2 rounded-2xl p-4 text-sm">
                  <strong>{tr(interrupted ? "Previous turn interrupted" : "Background job interrupted")}</strong>
                  {interruptedJobs > 0 && <p>{interruptedJobs} {tr("background jobs lost their connection to the previous runtime. Check for running processes before restarting.")}</p>}
                  {interrupted && <><p>{tr("Pi did not confirm completion. Review the chat and files before continuing. Nothing was replayed.")}</p>
                  <p className="text-xs text-muted-foreground">{new Date(interrupted.started).toLocaleString()} · {tr("Last recorded tool")} · {interrupted.step || tr("None")} · {interrupted.changes} {tr("checkpoints")}</p></>}
                  <Button size="sm" variant="outline" onClick={async () => {
                    const response = await sendCmd({type:"session_controls", sessionId: chat.state?.sessionId,
                      action:"dismissInterrupted", started: interrupted?.started ?? null, jobs: interruptedJobs});
                    if (response?.ok && ownsChat()) void refreshState();
                  }}>{tr("Mark as reviewed")}</Button>
                </div>}
                {conflictKey && ignoredConflict !== conflictKey && (!running || sharedFiles.length > 0) && <div className="workspace-floating-surface my-3 flex flex-wrap items-center gap-2 rounded-2xl p-3 text-sm">
                  <div className="min-w-44 flex-1">
                    <p>{tr("Other chats working in this folder")} · {conflicts.length}</p>
                    <p className="mt-1 truncate text-xs text-muted-foreground" title={sharedFiles.join(", ")}>
                      {sharedFiles.length ? tr("Tracked edits") + " · " + sharedFiles.join(", ") : tr("A separate worktree keeps edits apart.")}
                    </p>
                  </div>
                  {conflictChat && <Button size="sm" variant="ghost" onClick={() => openSession(conflictChat)}>{tr("View chat")}</Button>}
                  {reviewAvailable && <Button size="sm" variant="outline" onClick={event => requestSessionReview("worktrees", event.currentTarget)}>{tr("Worktrees")}</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setIgnoredConflict(conflictKey)}>{tr("Dismiss")}</Button>
                </div>}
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
                  aria-label={tr("Jump to latest")}
                  className="jump-latest absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-foreground transition-colors"
                >
                  <ArrowDown className="size-3" />
                  {tr("latest")}
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{tr("You are reading older messages")}</TooltipContent>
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

        {!home && <div className="composer-region relative z-10 shrink-0 pb-5">
          <div className="composer-frame relative mx-auto w-full max-w-[752px]">
            <ExtensionWidgets widgets={chat.widgets} placement="aboveEditor" />
            {!composerQueue.restoring && projectForSession({ cwd }, boot?.control?.projects || []) && chat.loaded &&
              chat.key && originSession && boot?.config?.data?.modelRoles?.smol && <ProjectSuggestions chatKey={chat.key} sessionId={originSession}
                leafId={chat.state?.leafId ?? null} revision={chat.messages.length} running={running} empty={empty} onSelect={text => void onSend(text, [])} />}
            {composerQueue.ownsQueue ? <Composer key={ownerKey ?? "loading"}
              interactionAnchor={setInteractionAnchor}
              reports={reports}
              chat={chat}
              sessions={boot?.allSessions ?? boot?.sessions ?? []}
              projects={boot?.control?.projects ?? []}
              cwd={changedFilesCwd}
              stats={stats}
              commands={paletteCommands}
              models={models}
              modelCatalog={modelCatalog}
              onRetryModels={() => void refreshModels()}
              hiddenModels={hiddenChatModels}
              onModelVisibilityChange={updateModelVisibility}
              thinkingLevels={thinkingLevels}
              onSend={onSend}
              onPlanCommand={onPlanCommand}
              onAbort={onAbort}
              onReadPending={async () => (await sendCmd({ type: "get_pending_input" }))?.data ?? null}
              onDiscardPending={async version => !!(await sendCmd({ type: "discard_pending_input", version }))?.ok}
              queue={composerQueue}
              onModelChange={(provider, id) => sendCmd({ type: "set_model", provider, modelId: id })}
              onCompact={() => sendCmd({ type: "compact", keepDraft: true })}
              onThinkingChange={(level) => sendCmd({ type: "set_thinking_level", level })}
              onSlash={panel => {
                localStorage.setItem("ompfe.settings.panel", panel);
                navigate("/settings");
                window.dispatchEvent(new Event("omp:settings-panel"));
              }}
              editorRef={composerEditor}
              onReplay={replayUserMessage}
            /> : <div role="status" className="workspace-floating-surface min-h-24 rounded-2xl p-4 text-sm text-muted-foreground">
              {composerQueue.storageWarning && tr(composerQueue.storageWarning)}
            </div>}
            <ExtensionWidgets widgets={chat.widgets} placement="belowEditor" />
          </div>
        </div>}
        {terminalOpen && terminalOwner && chat.key && <TerminalDock key={terminalOwner}
          chatKey={chat.key} sessionId={terminalOwner} onClose={toggleTerminal}/>}
        {workerSession && workerSession === chat.state?.sessionId && chat.key && <Suspense fallback={null}>
          <WorkerPanel key={workerSession} chatKey={chat.key} sessionId={workerSession} visible={toolsSession === workerSession}
            models={visibleChatModels(models, hiddenChatModels)} onChange={refreshSessions}
            allowChanges={!!chat.state?.toolPolicy && !chat.state.toolPolicy.planning && chat.state.toolPolicy.mode !== "readOnly"}
            onClose={() => setWorkerSession(undefined)}
            onOpen={worker => {
              setWorkerSession(undefined);
              setSearchTarget(undefined);
              if (worker.key) {
                localStorage.setItem(LS_CWD, worker.cwd);
                setBoot((current: any) => ({...current, cwd: worker.cwd}));
                void attach(worker.key, worker.path, worker.cwd);
              }
              else if (worker.path) openSession(worker);
            }}/>
        </Suspense>}
      </main>

        </>
      )}

      </PageTransition>
      {boot && <WorkspaceCommands
        fileSearch={workspaceReady && canReview && canBrowseFiles && chat.key && editorOwner && changedFilesCwd
          ? { bridge: chat.key, sessionId: editorOwner, root: changedFilesCwd, openFile: path => openFiles(path, true) }
          : undefined}
        onTerminal={owner => {
          const same = owner.sessionId === terminalOwner && owner.key === originKey && ownsChat();
          invalidateWorkspaceViewIntent();
          revealTerminal(owner.sessionId, !same || editorCoversChat());
          setTerminalSessions(current => new Set(current).add(owner.sessionId));
          setSearchTarget(undefined);
          navigate("/");
          setHome(false);
          if (same) return;
          localStorage.setItem(LS_CWD, owner.cwd);
          setBoot((current: any) => ({...current, cwd: owner.cwd}));
          void attach(owner.key, undefined, owner.cwd, false, owner.sessionId);
        }}
        shortcuts={{
          newChat: newSession,
          composer: activeChat ? () => window.dispatchEvent(new Event("omp:focus-composer")) : undefined,
          terminal: terminalOwner ? toggleTerminal : undefined,
          workers: toolsSession && activeChat ? () => setWorkerSession(toolsSession) : undefined,
          git: reviewAvailable ? opener => requestSessionReview("review", opener) : undefined,
          jobs: activeChat && chat.state?.sessionFeatures?.includes("background") ? () => window.dispatchEvent(new Event("omp:open-jobs")) : undefined,
          voice: activeChat ? () => window.dispatchEvent(new Event("omp:voice-input")) : undefined,
          next: () => stepChat(1),
          previous: () => stepChat(-1),
          attention: () => stepChat(1, true),
          settings: () => navigate(inSettings ? "/" : "/settings"),
          sidebar: () => transitionUpdate(() => setSidebarCollapsed(value => !value)),
          rail: canShowCards ? () => setRailOpen(value => !value) : undefined,
          files: canBrowseFiles ? () => openFiles() : undefined,
        }}
        planning={!!chat.state?.toolPolicy?.planning}
        onPlan={!home && !inSettings && !offline && connected && chat.loaded && !running && !composerQueue.items.length &&
          composerQueue.ownsQueue && chat.state?.sessionFeatures?.includes("planning") ? () => void onSend("/plan", []) : undefined}
        onHome={() => { invalidateWorkspaceViewIntent(); navigate("/"); setHome(true); }}
        onSettings={id => {
          localStorage.setItem("ompfe.settings.panel", id);
          navigate("/settings");
          window.dispatchEvent(new Event("omp:settings-panel"));
        }}
        projects={boot.control?.projects ?? []} sessions={boot.allSessions ?? boot.sessions ?? []}
        onSession={(s, match) => {
          openSession(s);
          if (match) setSearchTarget({path:s.path, ...match});
        }} onProject={newProjectChat}
      />}
      {Object.entries(fileWorkspaces).map(([sessionId, pane]) => {
        const active = editorOwner === sessionId && !minimizedEditors.has(sessionId);
        return <Suspense key={sessionId} fallback={null}>
          <FileWorkspace chatKey={active && chat.key ? chat.key : pane.bridge} sessionId={sessionId}
            focused={focusedEditor === sessionId}
            onReview={active && reviewAvailable ? opener => requestSessionReview("review", opener) : undefined}
            onToggleFocus={() => transitionUpdate(() => setFocusedEditor(current => current === sessionId ? null : sessionId))}
            onMinimize={() => {
              focusChatAfterMinimizing.current = sessionId;
              transitionUpdate(() => {
                setFocusedEditor(current => current === sessionId ? null : current);
                setMinimizedEditors(previous => new Set([...previous, sessionId]));
              });
            }}
            cwd={pane.cwd} request={pane.request} hidden={!active} deleting={deletingEditors.has(sessionId)}
            onClose={() => retireFileWorkspace(sessionId)} />
        </Suspense>;
      })}
      <ProjectDialog open={projectDialog} onOpenChange={setProjectDialog} cwd={cwd}
        onCloseFocus={() => restoreOpener(projectOpener)}
        onCreated={next => { projectOpener.current = null; changeCwd(next); }}/>

      {reattaching && !chat.error && !offline && <div role="status" className="workspace-floating-surface pointer-events-none fixed left-1/2 top-14 z-40 -translate-x-1/2 rounded-xl px-4 py-2 text-sm">
        {tr("Reconnecting to Pi… No messages will be resent.")}
      </div>}
      {(chat.error || offline) && <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center p-6"><div role="alert" className="pointer-events-auto w-full max-w-md rounded-2xl border bg-popover p-6 shadow-2xl"><h2 className="text-base font-semibold">{chat.error?.startsWith("Pi session ended") ? tr("Pi stopped") : offline ? tr("Connection interrupted") : boot ? tr("Couldn’t open this chat") : tr("Couldn’t start Oh My GUI")}</h2><p className="mt-3 break-words text-sm leading-relaxed text-muted-foreground">{chat.error || tr("The connection to the runtime was interrupted.")}</p><p className="mt-3 text-xs leading-relaxed text-muted-foreground">{tr("Reconnect to check the last saved turn. Review any unfinished commands before sending again.")}</p><button className="mt-5 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground" onClick={() => void reconnect()}>{tr("Reconnect")}</button></div></div>}
      <DialogHost dialogs={chat.dialogs} anchor={interactionAnchor} authLinks={chat.authLinks} onRespond={onRespond}
        reconnectAvailable={offline || !!chat.error} onReconnect={reconnect}
        sessionId={chat.state?.sessionId} persistent={chat.state?.persistent === true} />
      <Toasts chat={chat} onDismiss={(id) => dispatch((s) => dismissToast(s, id))} />
      <Toaster position="bottom-right" theme={lightTheme ? "light" : "dark"} />

    </div></FileOpenContext.Provider>
  );
}

function EmptyState({ cwd }: { cwd: string }) {
  return (
    <div className="welcome">
      <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
        <Brand className="size-6" />{tr("New chat")}
      </div>
      <h1 className="text-[length:var(--ui-title)] leading-tight font-semibold tracking-[-.02em] wrap-anywhere">
        {cwd || tr("Chat with Pi")}
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {tr("Ask Pi about a file, plan a change or review your edits")}
      </p>
    </div>
  );
}

const seenKey = "ompfe.seen-outcomes.v1";
function readSeen(): Record<string, number> {
  try {
    const value = JSON.parse(localStorage.getItem(seenKey) ?? "{}");
    return Object.fromEntries(Object.entries(value).filter(([, at]) => typeof at === "number" && Number.isFinite(at))) as Record<string, number>;
  } catch { return {}; }
}

function mergeSeen(previous: Record<string, number>, incoming: Record<string, number>) {
  const next = new Map(Object.entries(previous));
  for (const [file, time] of Object.entries(incoming)) next.set(file, Math.max(time, next.get(file) ?? 0));
  return Object.fromEntries([...next].sort((a,b) => b[1] - a[1]).slice(0, 256));
}
