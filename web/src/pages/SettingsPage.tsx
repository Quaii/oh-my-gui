import { requiresRawNumbers, unsafeJsonNumber } from "../../../shared/json-number-precision.ts";
import { localMessage, useLanguage, tr } from "@/lib/language";
import {LanguagePicker, ResponseLanguagePicker} from "../components/LanguagePicker";
import {ShortcutSettings} from "../components/WorkspaceCommands";
import {SurfaceSettings} from "../components/settings/AppearanceEditor";
import { Notice } from "../components/ui/feedback";
import {SettingsFilter} from "@/components/settings/SettingsHeading";
import {useSmoothWheel} from "@/lib/use-smooth-wheel";
import {DesktopWindowControls,dragDesktopWindow} from "../components/DesktopWindowControls";
import {PageTransition} from '../components/transitions/page-transition';
import {transitionUpdate} from '../lib/motion';
import {ErrorBoundary} from "../components/ErrorBoundary";
import { PiPresets, usePiPresets } from "@/components/PiPresets";
import { RuntimeOutput } from '../components/RuntimeOutput';
import { ProviderAccounts, type LoginProvider } from '../components/settings/ProviderAccounts';
import { parseLaunchArgs, formatLaunchArgs, validateGuiLaunchArgs } from '../../../shared/launch-args';
import { SettingsMobileNavigation, SettingsNavigation, savedSettingsPanel, SETTINGS_ITEMS as ALL_ITEMS, type SettingsPanelId as PanelId } from "../components/settings/SettingsNavigation";
import { ProviderIcon } from "../components/ProviderIcon";
import { PanelSkeleton, ProviderSkeleton, SettingsPanelFallback } from "@/components/ui/loading-shapes";
import { Switch } from "@/components/ui/switch";
import { Brand } from "../components/Brand";
import { Agent, AgentHeader, AgentContent, AgentInstructions, AgentTools, AgentTool } from "@/components/ui/agent";
import { AppearancePanel } from "../components/settings/AppearancePanel";
import { SharedWorkspaceBackground } from "../components/SharedWorkspaceBackground";
import { RuntimePanel } from "../components/settings/RuntimePanel";
import UpdatesPanel, { AppVersion } from '../components/settings/UpdatesPanel';
import { CustomProvidersPanel, ModelRolesPanel, ProjectModels } from "../components/settings/ModelsPanel";
import { ChatModelVisibility } from "../components/settings/ChatModelVisibility";
import type { ChatPickerModel } from "../lib/model-visibility";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { api, get, post, put } from "../lib/api";
import { fetchSettings, resetSetting, saveSetting, type Setting, type SettingsPayload } from "../lib/settings";
import { Btn, Empty, Group } from "../components/settings/Controls";
import { ConfigList } from "../components/settings/ConfigList";
import { beginSettingsDestination, SettingsSearch, useSettingsDestination, type SettingsDestinationRequest } from "../components/settings/SettingsSearch";
import { BusyDeliverySetting } from "../components/QueuedMessages";
import { Tooltip, TooltipTrigger, TooltipContent } from "../components/ui/tooltip";
import { SettingsHeading } from "../components/settings/SettingsHeading";
import { McpPanel } from "../components/settings/McpPanel";
import { SkillsPanel } from "../components/settings/SkillsPanel";
import { ToolsPanel } from "../components/settings/ToolsPanel";
import { CommandsPanel } from "../components/settings/CommandsPanel";
import { DesktopNotificationSettings } from "../components/settings/DesktopNotificationSettings";
import { isDesktopHost } from "../lib/desktop";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ArrowLeft, RotateCcw, Search } from "lucide-react";

const RoutingPanel = lazy(() => import("../components/settings/RoutingPanel"));

const UsagePanel = lazy(() => import("../components/settings/UsagePanel"));
const ExtensionsPanel = lazy(() => import("../components/settings/ExtensionsPanel"));
const ContextFilesPanel = lazy(() => import("../components/settings/ContextFilesPanel"));
const CapabilitiesPanel = lazy(() => import("../components/settings/CapabilitiesPanel"));
const NativeManager = lazy(() => import('../components/settings/NativeManager'));

const PAGE_DESCRIPTIONS: Partial<Record<PanelId, string>> = {
  "usage": "Token, model, and activity history for this Pi installation.",
  "appearance": "Choose how your workspace looks and feels.",
  "models": "Choose the models available in chat and set defaults by role.",
  "providers": "Manage provider accounts and custom API endpoints.",
  "skills": "Manage the skills available to Pi.",
  "mcp": "Connect tools and services to your agent.",
  "tools": "Manage the built-in tools available to new sessions.",
  "presets": "Choose the built-in features Pi should load for new conversations.",
  "notifications": "Manage language, layout, notifications and privacy.",
  "interaction": "Choose when queued instructions reach Pi and how it recovers from interrupted requests.",
  "commands": "Choose which slash commands appear when you type / in chat.",
  "context": "Set how Pi summarizes long chats. The context limit comes from the model you choose.",
  "shell": "These defaults apply to Pi’s local tools. Package installation and CLI updates use separate commands.",
  "extensions": "Browse Pi packages from npm and manage your installations.",

  "all": "Launch overrides take priority. Startup settings take effect after restarting the session."
};

const TAB_PANELS: Partial<Record<PanelId, string>> = {
  models: "model",
  providers: "providers",
  interaction: "interaction",
  context: "context",
  shell: "shell",

  appearance: "appearance",
};



export interface SettingsPageProps {
  onBack: () => void;
  sidebarCollapsed:boolean;
  onToggleSidebar:()=>void;
  chat: any;
  thinkingLevels: string[];
  config: any;
  onConfigSaved: (c: any) => void;
  onSuggestionRoleSaved?: (value: string | null) => void;
  onRunCommand: (text: string) => void;
  flags: string[];
  setFlags: (f: string[]) => void;
  onRestart: () => void;
  info: any;
  onRefreshState: () => void;
  onRefreshModels: () => void;
  chatModels: ChatPickerModel[];
  hiddenChatModels: string[];
  onChatModelsVisibilityChange: (hidden: string[]) => void;
}

const noRuntimeAction = () => {};
const appearancePreviewProps: SettingsPageProps = {
  onBack: noRuntimeAction, sidebarCollapsed: false, onToggleSidebar: noRuntimeAction,
  chat: { key: null, loaded: false }, thinkingLevels: [], config: null,
  onConfigSaved: noRuntimeAction, onRunCommand: noRuntimeAction, flags: [], setFlags: noRuntimeAction,
  onRestart: noRuntimeAction, info: null, onRefreshState: noRuntimeAction, onRefreshModels: noRuntimeAction,
  chatModels: [], hiddenChatModels: [], onChatModelsVisibilityChange: noRuntimeAction,
};

export function SettingsPage(input: SettingsPageProps | { appearancePreview: true }) {
  useLanguage();
  const preview = "appearancePreview" in input;
  const props = preview ? appearancePreviewProps : input;
  const { onBack, sidebarCollapsed, onToggleSidebar, chat, config, onConfigSaved, onRunCommand, flags, setFlags, onRestart, info, onRefreshState, onRefreshModels } = props;

  const contentRef=useRef<HTMLDivElement>(null);
  const destinationOwner = useRef<AbortController | null>(null);
  useEffect(() => () => { destinationOwner.current?.abort(); }, []);
  const [selectedPanel,setPanel]=useState<PanelId>(() => preview ? "appearance" : savedSettingsPanel());
  const panel = preview ? "appearance" : selectedPanel;
  useSmoothWheel(contentRef,undefined,panel);
  useEffect(() => {
    if (preview) return;
    const selectSavedPanel = () => { destinationOwner.current?.abort(); setDestination(undefined); setQ(""); setPanel(savedSettingsPanel()); };
    window.addEventListener('omp:settings-panel', selectSavedPanel);
    return () => window.removeEventListener('omp:settings-panel', selectSavedPanel);
  }, [preview]);
  const [payload, setPayload] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(!preview);
  const [q, setQ] = useState("");
  const [destination, setDestination] = useState<SettingsDestinationRequest>();
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [providersLoading,setProvidersLoading]=useState(true);
  const [providersError,setProvidersError]=useState("");
  const [providers, setProviders] = useState<LoginProvider[]>([]);
  const providerRequest = useRef<AbortController | null>(null);
  const lastProviderStatus = useRef<string | undefined>(undefined);
  const providerView = useRef({ panel, key: chat.key, loaded: chat.loaded });
  providerView.current = { panel, key: chat.key, loaded: chat.loaded };
  const [pendingReload,setPendingReload] = useState<string|null>(null);
  useEffect(()=>{
    if(pendingReload===null || chat.running || chat.state?.isStreaming) return;
    setPendingReload(null);
    if(chat.loaded && chat.key===pendingReload) onRestart();
  },[pendingReload,chat.running,chat.loaded,chat.key,chat.state?.isStreaming,onRestart]);
  const [flagDraft, setFlagDraft] = useState(formatLaunchArgs(flags));
  const [cfg, setCfg] = useState<any>(config);
  const [raw, setRaw] = useState<string>(config?.text ?? "");
  const [savingCfg, setSavingCfg] = useState(false);

  useEffect(() => {
    // Bootstrap may arrive after the raw editor has already loaded its own
    // version. Never replace that fresher snapshot with the general workspace copy.
    if (!config || cfg?.revision || raw !== (cfg?.text ?? "")) return;
    setCfg(config);
    setRaw(config.text ?? "");
  }, [config]);

  useEffect(() => {
    if (panel !== "config" || preview || raw !== (cfg?.text ?? "")) return;
    const controller = new AbortController();
    setSavingCfg(true);
    void api("/api/config", { signal: controller.signal }).then(latest => {
      if (!controller.signal.aborted) {
        setCfg(latest);
        setRaw(latest.text);
      }
    }).catch(error => { if (!controller.signal.aborted) setErr(error.message); })
      .finally(() => { if (!controller.signal.aborted) setSavingCfg(false); });
    return () => { controller.abort(); setSavingCfg(false); };
  }, [panel, preview]);

  const [settingsRevision, setSettingsRevision] = useState(0);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    if (preview) return;
    let active = true;
    setLoading(true);
    setLoadError("");
    fetchSettings(true)
      .then(value => { if (active) setPayload(value); })
      .catch(e => { if (active) setLoadError(String(e?.message ?? e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [preview, settingsRevision]);

  const refreshProviders = useCallback(async () => {
    if (!["providers", "models"].includes(providerView.current.panel)) return;
    providerRequest.current?.abort();
    const controller = new AbortController();
    providerRequest.current = controller;
    try {
      const view = providerView.current;
      const query = view.key && view.loaded ? `?key=${encodeURIComponent(view.key)}` : "";
      const response = await api<{ providers: LoginProvider[] }>(`/api/providers${query}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const next = response.providers ?? [];
      const signature = JSON.stringify(next.map(provider => [provider.id, provider.authenticated]));
      if (lastProviderStatus.current !== undefined && lastProviderStatus.current !== signature && view.panel === "providers") onRefreshModels();
      lastProviderStatus.current = signature;
      setProviders(next);
      setProvidersError("");
    } catch (error) {
      if (!controller.signal.aborted) setProvidersError(error instanceof Error ? error.message : "Could not load providers.");
    } finally {
      if (!controller.signal.aborted) setProvidersLoading(false);
    }
  }, [onRefreshModels]);
  useLayoutEffect(() => {
    if (panel !== "providers" && panel !== "models") return;
    if (panel === "models" && chat.loaded) onRefreshModels();
    setProvidersLoading(true);
    lastProviderStatus.current = undefined;
    void refreshProviders();
    const onReturn = () => {
      if (document.visibilityState === "visible") void refreshProviders();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      providerRequest.current?.abort();
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [panel, refreshProviders, chat.loaded, chat.key, onRefreshModels]);
  useEffect(() => {
    if (chat.loaded && (panel === "models" || panel === "providers")) void refreshProviders();
  }, [props.chatModels, refreshProviders]);

  const save = useCallback(async (key: string, value: unknown) => {
    setErr(null);
    try {
      const isSuggestion = key === "modelRoles.smol";
      const result = isSuggestion && value === null ? await resetSetting(key) : await saveSetting(key, value);
      if (!result.ok) throw new Error(result.message);
      setPayload(current => {
        if (!current) return current;
        if (isSuggestion && value === null) return { ...current, settings: current.settings.filter(setting => setting.key !== key) };
        if (isSuggestion && !current.settings.some(setting => setting.key === key)) return {
          ...current, settings: [...current.settings, { key, type: "string", description: "", value, explicit: true }],
        };
        return { ...current, settings: current.settings.map(setting =>
          setting.key === key ? { ...setting, value, explicit: true } : setting) };
      });
      if (isSuggestion) props.onSuggestionRoleSaved?.(typeof value === "string" ? value : null);
      setNote(null);
      return true;
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
      // Keep the draft in the control so the user can correct or copy it.
      return false;
    }
  }, [props.onSuggestionRoleSaved]);

  const saveSkillMode = useCallback(async (name: string, disabled: boolean) => {
    setErr(null);
    try {
      const { key, value, explicit } = await post<{ key: string; value: string[]; explicit: boolean }>(
        "/api/settings/skill-disabled", { name, disabled });
      setPayload(current => current && { ...current, settings: current.settings.map(setting =>
        setting.key === key ? { ...setting, value, explicit } : setting) });
      return true;
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
      return false;
    }
  }, []);

  const reset = useCallback(async (key: string) => {
    setErr(null);
    try {
      const r = await resetSetting(key);
      if (!r.ok) setErr(r.message);
      setPayload(await fetchSettings(true));
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
  }, []);

  const settings: Setting[] = payload?.settings ?? [];
  const tab = TAB_PANELS[panel];
  const tabSettings = useMemo(() => {
    const groups:Record<string,string> = {
      steeringMode:"During a response",followUpMode:"After a response",externalEditor:"Editing",defaultProjectTrust:"Project trust",
      shellPath:"Command shell",shellCommandPrefix:"Command shell",npmCommand:"Package installation",selfUpdateCommand:"Pi CLI updates",
      sessionDir:"Saved conversations",sessionShareDestination:"Sharing",
    };
    return settings.filter(s=>tab && (s.ui?.tab===tab ||
      (tab==="interaction"&&s.key.startsWith("retry."))) &&
      !["compaction","retry","retry.provider","branchSummary","doubleEscapeAction","treeFilterMode"].includes(s.key))
      .map(s=>{
        const group=groups[s.key] ?? (s.key.startsWith("branchSummary.")?"Branch summaries":
          s.key.startsWith("compaction.")?"Automatic summaries":s.key.startsWith("retry.provider.")?"Provider retries":undefined);
        return group?{...s,ui:{...s.ui,group}}:s;
      });
  }, [settings, tab]);
  const searching = !preview && q.trim().length > 0;
  useEffect(() => {
    if (!preview) localStorage.setItem("ompfe.settings.panel", panel);
    contentRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [panel, preview, q]);
  useSettingsDestination(contentRef, searching ? undefined : destination);
  const current = tr(ALL_ITEMS.find((i) => i.id === panel)?.label ?? "Settings");
  const pageDescription = searching ? undefined : tr(PAGE_DESCRIPTIONS[panel]||"");
  const [packageCount,setPackageCount]=useState<number>();
  const [providerActionHost, setProviderActionHost] = useState<HTMLDivElement | null>(null);
  const usagePage = !searching && panel === "usage";
  const pageHeading = <SettingsHeading level="h1" title={searching ? tr("Search results") : panel==="extensions" && packageCount!==undefined ? <>{current} <span className="catalog-count">{packageCount.toLocaleString()}</span></> : current} description={pageDescription} action={!searching && panel === "providers" ? <div ref={setProviderActionHost} /> : undefined} />;

  const settingsSearch = (
        <div className="relative hidden w-full max-w-[300px] min-w-0 md:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            disabled={preview}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={e => { if (q && e.key === "Escape") { e.stopPropagation(); setQ(""); } }}
            placeholder={tr("Search settings…")}
            aria-label={tr("Search settings")}
            className="h-9 rounded-xl border-0 bg-secondary/65 pl-8 text-[13px] shadow-none focus-visible:ring-2 focus-visible:ring-foreground/15"
          />
        </div>

  );
  const selectPanel = (id: PanelId, title?: string, anchor?: SettingsDestinationRequest["anchor"]) => {
    if (preview) return;
    destinationOwner.current?.abort();
    const next = title ? beginSettingsDestination(title, anchor) : undefined;
    destinationOwner.current = next?.controller ?? null;
    transitionUpdate(() => { setDestination(next); setPanel(id); setQ(""); });
  };

  return (
    <div className="settings-layout relative isolate flex h-full min-h-0 min-w-0 flex-1">
      {preview && <SharedWorkspaceBackground/>}
      <SettingsNavigation search={settingsSearch} panel={panel} collapsed={sidebarCollapsed} onToggle={onToggleSidebar} onSelect={selectPanel} onBack={onBack} locked={preview}/>

      <main className="settings-main workspace-main relative isolate flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header onMouseDown={dragDesktopWindow} className="settings-floating-toolbar flex items-center">
        <Button
          variant="ghost"
          size="sm"
          disabled={preview}
          onClick={onBack}
          aria-label={tr("Back to workspace")}
          className="h-9 shrink-0 gap-2 rounded-xl text-muted-foreground md:hidden"
        >
          <ArrowLeft className="size-4" /><span className="hidden sm:inline">{tr("Back to workspace")}</span>
        </Button>

        {sidebarCollapsed && settingsSearch}
        {/* mobile section picker */}
        <div className="ml-auto md:hidden">
          <SettingsMobileNavigation panel={panel} onSelect={selectPanel} locked={preview} />
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" onClick={onRestart} disabled={preview} aria-label={tr("Restart session")} className="md:ml-auto">
              <RotateCcw className="size-4"/>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{tr("Restart session")}</TooltipContent>
        </Tooltip>
        <DesktopWindowControls/>
      </header>

        {/* content */}
        <ScrollArea className="flex-1 min-h-0" viewportRef={contentRef} viewportClassName="settings-content min-h-0 min-w-0">
          <div className="settings-page-content mx-auto w-full">
            <div className="settings-mobile-search md:hidden">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={q}
                  disabled={preview}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={e => { if (q && e.key === "Escape") { e.stopPropagation(); setQ(""); } }}
                  placeholder={tr("Search settings…")}
                  aria-label={tr("Search settings")}
                  className="h-8 pl-8 text-[12px]"
                />
              </div>
            </div>
            <Notice error={loadError} title={tr("Couldn’t load Pi settings")} retry={() => setSettingsRevision(n => n + 1)} />
            <Notice error={err} text={note || undefined}/>
            {!usagePage && pageHeading}

            {searching && <SettingsSearch settings={settings} query={q} clearSearch={() => setQ("")}
              onSave={save} onReset={reset} onSelect={result => selectPanel(result.panel, result.title, result.anchor)} />}
            <div hidden={searching}>
            <SkeletonReveal loading={(loading && !payload && ["all", "interaction", "network", "shell", "context"].includes(panel)) || (!chat.loaded && !chat.error && (panel === "models" || panel === "commands"))} skeleton={<PanelSkeleton panel={panel}/>} label={tr("Loading settings")}>
            <PageTransition id={panel} transition="fade" duration={160}>
            <ErrorBoundary key={panel}><Suspense fallback={<SettingsPanelFallback panel={panel} heading={usagePage ? pageHeading : undefined}/>}>
            {panel === "runtime" ? (<RuntimePanel chatKey={chat.loaded ? chat.key : null}><details className="settings-card"><summary className="cursor-pointer py-3 text-sm">{tr("Network & connections")}</summary>
            <p className="mb-3 text-sm text-muted-foreground">{tr("Proxy, transport and timeout settings for provider requests.")}</p>
            <ConfigList settings={settings.filter(s=>s.ui?.tab==="network" && !s.key.startsWith("retry"))} onSave={save} onReset={reset} hideAdvanced />
            </details><details className="settings-card"><summary className="cursor-pointer py-3 text-sm">{tr("Launch configuration")}</summary><FlagsPanel flagDraft={flagDraft} setFlagDraft={setFlagDraft} onSave={() => { try { setFlags(validateGuiLaunchArgs(parseLaunchArgs(flagDraft))); onRestart(); } catch (error:any) { setErr(error.message); } }} /></details></RuntimePanel>
            ) : panel === "updates" ? (<UpdatesPanel/>
            ) : panel === "native" ? (<NativeManager cwd={info?.cwd || ''}/>
            ) : panel === "usage" ? (<UsagePanel title={current} description={pageDescription} />
            ) : panel === "routing" ? (<RoutingPanel chatKey={chat.loaded ? chat.key : null} />
            ) : panel === "extensions" ? (<ExtensionsPanel openInstalled={destination?.anchor === "installed-packages" && !searching} onPresets={() => selectPanel("presets")} onCount={setPackageCount} cwd={info?.cwd || ""} projectPath={info?.projectPath} onRestart={onRestart} />
            ) : panel === "context-files" ? (<ContextFilesPanel key={info?.cwd || ""} flags={flags} setFlags={next=>{setFlags(next);setFlagDraft(formatLaunchArgs(next))}} cwd={info?.cwd || ""} onRestart={onRestart} chatKey={chat.loaded ? chat.key : null} />
            ) : panel === "capabilities" ? (<CapabilitiesPanel chatKey={chat.loaded ? chat.key : null} />
            ) : panel === "models" ? (<div className="settings-stack"><ChatModelVisibility models={props.chatModels} providers={providers} connect={() => selectPanel("providers")} hidden={props.hiddenChatModels} onChange={props.onChatModelsVisibilityChange}/><ProjectModels models={props.chatModels} cwd={info?.projectPath}/><ModelRolesPanel settingsLoading={loading && !payload} models={props.chatModels} settings={settings} onSave={save} /><ConfigList settings={tabSettings.filter(s=>s.key!=="modelRoles" && s.key!=="modelRoles.smol")} onSave={save} onReset={reset} /></div>
            ) : panel === "notifications" ? (<div className="settings-stack">
              <section className="settings-card settings-card-row">
                <label className="settings-heading-title" htmlFor="interface-language">{tr("Interface language")}</label>
                <LanguagePicker/>
              </section>
              <ResponseLanguagePicker/>
              <SurfaceSettings/>
              <ShortcutSettings/>
              {isDesktopHost() && <DesktopNotificationSettings/>}
              <ConfigList settings={settings.filter(s=>["enableAnalytics","notices.cacheMisses","notices.cacheWarming","notices.compactionCosts","notices.reasoningDrops","warnings.anthropicExtraUsage"].includes(s.key))} onSave={save} onReset={reset}/>
            </div>
            ) : panel === "presets" ? (<PresetSettings onApplied={()=>{if(chat.loaded)setPendingReload(chat.key)}} pending={pendingReload!==null} />
            ) : panel === "flags" ? (
              <FlagsPanel
                flagDraft={flagDraft}
                setFlagDraft={setFlagDraft}
                onSave={() => {
                  try {
                    setFlags(validateGuiLaunchArgs(parseLaunchArgs(flagDraft)));
                    onRestart();
                  } catch (error: any) { setErr(error.message); }
                }}
              />
            ) : panel === "providers" ? (
              <div className="settings-stack"><RuntimeOutput outputs={[]} links={chat.authLinks} /><ProvidersPanel chatKey={chat.loaded ? chat.key : undefined}
                key={chat.key}
              providers={providers}
              onCredentialsChanged={() => { void refreshProviders(); onRefreshModels(); }}
                loading={providersLoading}
                error={providersError}
                settings={settings.filter((s) => s.ui?.tab === "providers")}
                onSave={save}
                onReset={reset}
              /><CustomProvidersPanel onRestart={onRestart} actionHost={providerActionHost} /></div>
            ) : panel === "tools" ? (
              <ToolsPanel settingsLoading={loading && !payload} settings={settings} chatKey={chat.loaded ? chat.key : null} onSave={save} onReset={reset} />
            ) : panel === "skills" ? (
              <SkillsPanel cwd={info?.cwd ?? ""} chatKey={chat.loaded ? chat.key : null} settingsLoading={loading && !payload} settings={settings} onSave={save} onReset={reset} onSaveSkillMode={saveSkillMode} />
            ) : panel === "mcp" ? (
              <McpPanel key={chat.state?.sessionId ?? "pending"} chatKey={chat.key} sessionId={chat.state?.sessionId} cwd={info?.cwd ?? ""} projectPath={info?.projectPath} onRestart={onRestart} />
            ) : panel === "commands" ? (
              <CommandsPanel
                commands={chat.commands ?? []} refreshCommands={onRefreshState} chatKey={chat.loaded?chat.key:null}
                settings={settings}
                onSave={save}
                onReset={reset}
                onRun={(name) => onRunCommand(`/${name} `)}
              />
            ) : panel === "all" ? (
              <div className="settings-stack">
                <div className="settings-card settings-card-row">
                  <label htmlFor="modified-only">{tr("Show only settings saved in global settings.json")}</label>
                  <Switch id="modified-only" checked={modifiedOnly} onCheckedChange={setModifiedOnly}/>
                </div>
                <PreferenceSources chatKey={chat.loaded ? chat.key : null} settings={settings} />
                {modifiedOnly && !settings.some(s => s.explicit)
                  ? <Empty title={tr("No global overrides")}>{tr("Turn off the filter to see defaults.")}</Empty>
                  : <ConfigList settings={modifiedOnly ? settings.filter(s => s.explicit) : settings} onSave={save} onReset={reset} />}
              </div>
            ) : panel === "config" ? (
              <RawConfigPanel
                cfg={cfg}
                raw={raw}
                setRaw={setRaw}
                saving={savingCfg}
                setCfg={setCfg}
                setSaving={setSavingCfg}
                onSaved={value => { onConfigSaved(value); setSettingsRevision(count => count + 1); }}
                onErr={setErr}
              />
            ) : panel === "about" ? (
              <AboutPanel />
            ) : tab ? (
              <div className="settings-stack">
                {panel === "appearance" && <AppearancePanel />}
                {panel === "interaction" && <BusyDeliverySetting />}
                {panel === "shell" && <section className="settings-card settings-card-stack command-execution">
                  <h2 className="settings-heading-title">{tr("How commands run")}</h2>
                  <p className="text-sm text-muted-foreground">{tr("Commands run in the project folder as your user. Leave the shell path empty to use the system shell. The prefix runs before every agent command.")}</p>
                  <div className="flex flex-wrap items-center gap-2 text-sm"><code className="rounded-lg bg-secondary px-3 py-2">{String(settings.find(s=>s.key==="shellPath")?.value||tr("System shell"))}</code> →
                  {settings.find(s=>s.key==="shellCommandPrefix")?.value ? <><code className="rounded-lg bg-secondary px-3 py-2 break-all">{String(settings.find(s=>s.key==="shellCommandPrefix")?.value)}</code> → </>:null}
                  <span>{tr("Agent command")}</span></div>
                </section>}

                {panel === "shell" ? <>
                  <ConfigList settings={tabSettings.filter(s=>s.key==="shellPath"||s.key==="shellCommandPrefix")} onSave={save} onReset={reset}/>
                  <details className="settings-card"><summary className="cursor-pointer py-2 text-sm">{tr("Package and CLI commands")}</summary>
                    <ConfigList settings={tabSettings.filter(s=>s.key!=="shellPath"&&s.key!=="shellCommandPrefix")} onSave={save} onReset={reset}/>
                  </details>
                </> : panel === "appearance" ? <details className="harness-display-settings"><summary className="cursor-pointer py-3 text-[13px] text-muted-foreground">{tr("Harness display settings")}</summary>{preview ? <Empty>{tr("Available when a local Pi runtime is connected.")}</Empty> : <ConfigList settings={tabSettings} onSave={save} onReset={reset} hideAdvanced />}</details> : <ConfigList settings={tabSettings} onSave={save} onReset={reset} hideAdvanced />}
              </div>
            ) : (
              <Empty title={tr("No options for this section")}>{tr("Choose another section or search for a setting by name.")}</Empty>
            )}
            </Suspense></ErrorBoundary></PageTransition>
            </SkeletonReveal>
            </div>
          </div>
        </ScrollArea>
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */

type PreferenceSource = { key: string; project?: string | boolean; current?: string | boolean };

function PreferenceSources({ chatKey, settings }: { chatKey?: string | null; settings: Setting[] }) {
  const [values, setValues] = useState<PreferenceSource[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    setValues([]);
    setMessage("");
    if (!chatKey) return;
    let active = true;
    post("/api/cmd", { key: chatKey, cmd: { type: "get_session_preferences" } })
      .then(result => {
        if (!active) return;
        if (result.ok) setValues(result.data);
        else setMessage(result.error || tr("Couldn’t load session settings."));
      })
      .catch(error => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, [chatKey]);
  return <details className="settings-card">
    <summary className="cursor-pointer text-sm font-medium">{tr("Compare active settings")}</summary>
    <p className="setting-description my-3">{tr("These global defaults can be overridden by trusted projects or a session. Restart the session to apply startup changes. A dash means no value was reported.")}</p>
    {message && <Notice error={message}/>}
    {!chatKey && <p className="setting-description">{tr("Open a chat to compare its model and behavior settings.")}</p>}
    {!!values.length && <div className="overflow-auto"><table className="w-full text-left text-xs">
      <thead><tr>{["Setting", "Global", "Project", "Active"].map(name => <th className="p-2" key={name}>{tr(name)}</th>)}</tr></thead>
      <tbody>{values.map(row => {
        const setting = settings.find(s => s.key === row.key);
        return <tr key={row.key}><td className="p-2">{tr(setting?.ui?.label ?? row.key)}</td>
          <td className="p-2">{setting?.explicit ? String(setting.value) : tr("Default")}</td>
          <td className="p-2">{String(row.project ?? "—")}</td><td className="p-2">{String(row.current ?? "—")}</td>
        </tr>;
      })}</tbody>
    </table></div>}
  </details>;
}

function PresetSettings({onApplied,pending}:{onApplied:()=>void;pending:boolean}){
  const state=usePiPresets(onApplied);
  return <section className="settings-card settings-card-stack"><PiPresets state={state}/>{pending && <p role="status">{tr("This session will reload when the current turn finishes.")}</p>}</section>;
}

function FlagsPanel({
  flagDraft,
  setFlagDraft,
  onSave,
}: {
  flagDraft: string;
  setFlagDraft: (v: string) => void;
  onSave: () => void;
}) {
  return (
    <div className="settings-card-stack">
      <p className="max-w-[70ch] text-[12.5px] leading-relaxed text-muted-foreground">
        {tr("Extra launch arguments passed to the Pi SDK session when it starts. Quote paths or values containing spaces. Changing them restarts the current session (the transcript stays on disk).")}
      </p>
      <Textarea
        value={flagDraft}
        onChange={(e) => setFlagDraft(e.target.value)}
        rows={4}
        spellCheck={false}
        placeholder={tr("--tools read,bash,edit,write")}
        className="resize-y font-mono text-[12.5px]"
      />
      <Btn tone="primary" onClick={onSave}>
        {tr("save & restart session")}
      </Btn>
      <div className="space-y-1 settings-card font-mono text-xs text-muted-foreground">
        {[
          "--tools read,bash,edit,write",
          "--no-tools / --no-mcp / --no-skills / --no-extensions",
          "--thinking off|low|medium|high|xhigh|max",
          "--no-session",
          "--model openai/gpt-5.2  --provider <id>",
        ].map((l) => (
          <div key={l}>{l}</div>
        ))}
      </div>
    </div>
  );
}

function ProvidersPanel({
  chatKey,
  providers,
  onCredentialsChanged,
  loading,
  error,
  settings,
  onSave,
  onReset,
}: {
  chatKey?: string;
  providers: LoginProvider[];
  onCredentialsChanged: () => void;
  loading:boolean;
  error:string;
  settings: Setting[];
  onSave: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
}) {
  const [filter,setFilter]=useState("");
  const visible = providers.filter(p => `${p.name} ${p.id} ${p.oauth ? p.loginLabel : ""} ${p.extension ? "extension" : ""} ${p.authenticated ? "configured" : ""} ${p.accounts?.map(account => account.name).join(" ") ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <div className="settings-card-stack"><SettingsHeading title={tr("Provider accounts")}/><div className="settings-toolbar"><SettingsFilter value={filter} onChange={e=>setFilter(e.target.value)} aria-label={tr("Filter providers")} placeholder={tr("Find a provider…")}/>
      <Button variant="outline" size="sm" disabled={loading} onClick={onCredentialsChanged}><RotateCcw className="size-4"/>{tr("Refresh accounts")}</Button>
      </div>
      <p className="setting-description">{tr("Pi reports configured credentials and registered models. Refresh reads this local state without sending a model request.")}</p>
      <SkeletonReveal loading={loading} skeleton={<ProviderSkeleton/>} label={tr("Loading provider accounts")}><div className={filter.trim()?"provider-results":"provider-grid"}>
        {visible.map((p) => (
          <ProviderAccounts key={p.id} provider={p} chatKey={chatKey} onCredentialsChanged={onCredentialsChanged} />
        ))}
        <Notice error={error} title={tr("Couldn’t load providers")} retry={onCredentialsChanged}/>
        {!loading && !error && !visible.length && (filter.trim() ?
          <Empty search title={tr("No matching providers")} action={{label: "Clear search", onClick: () => setFilter("")}}>{tr("Search by provider name or ID.")}</Empty> :
          <Empty title={tr("No provider accounts yet")}>{tr("Use Add provider for a custom API endpoint, or install a provider extension.")}</Empty>)}
      </div></SkeletonReveal>
      <p className="text-xs text-muted-foreground">
        {tr("Pi keeps active credentials in")} <span className="font-mono">auth.json</span>. {tr("Saved inactive accounts live alongside it in")} <span className="font-mono">gui-provider-accounts.json</span>. {tr("Keep both files private. Environment credentials are managed outside Oh My GUI.")}
      </p>
      <ConfigList settings={settings} onSave={onSave} onReset={onReset} hideAdvanced />
    </div>
  );
}

const rawNumberNotice = "This number can’t be safely written by the form. Use JSON to preserve its precision.";

function RawConfigPanel({
  cfg,
  raw,
  setRaw,
  saving,
  setCfg,
  setSaving,
  onSaved,
  onErr,
}: {
  cfg: any;
  raw: string;
  setRaw: (v: string) => void;
  saving: boolean;
  setCfg: (c: any) => void;
  setSaving: (v: boolean) => void;
  onSaved: (c: any) => void;
  onErr: (e: string | null) => void;
}) {
  const [mode, setMode] = useState<"form" | "json">("form");
  const [discard, setDiscard] = useState(false);
  useEffect(() => setDiscard(false), [raw]);
  const { draft, rawNumbers } = useMemo(() => {
    try {
      const value = raw.trim() ? JSON.parse(raw) : {};
      if (value && !Array.isArray(value) && typeof value === "object") {
        return { draft: value, rawNumbers: requiresRawNumbers(raw) };
      }
    } catch { /* Invalid drafts can still be repaired in the JSON editor. */ }
    return { draft: null, rawNumbers: false };
  }, [raw]);
  // When the user repairs a number in JSON, stay in that editor instead of
  // switching back to Form as soon as the draft happens to be safe again.
  useEffect(() => { if (rawNumbers) setMode("json"); }, [rawNumbers]);
  async function saveConfig(next: { text?: string; data?: any }) {
    if (rawNumbers && next.text === undefined) return;
    setSaving(true);
    onErr(null);
    try {
      const res = await put("/api/config", { ...next, revision: cfg?.revision });
      onSaved(res);
      setCfg(res);
      setRaw(res.text);
    } catch (e: any) {
      onErr(String(e?.message ?? e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <span className="truncate font-mono text-xs text-muted-foreground">{cfg?.path}</span>
        <ToggleGroup
          type="single"
          value={rawNumbers ? "json" : mode}
          onValueChange={(v) => v && !rawNumbers && setMode(v as "form" | "json")}
          variant="outline"
          size="sm"
          className="ml-auto"
        >
          <ToggleGroupItem value="form" disabled={rawNumbers} className="px-2 text-xs">
            {tr("form")}
          </ToggleGroupItem>
          <ToggleGroupItem value="json" className="px-2 text-xs">
            {tr("JSON")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {rawNumbers && <p role="status" className="text-xs text-muted-foreground">{tr(rawNumberNotice)}</p>}
      {mode === "json" || rawNumbers || !draft ? (
        <>
          <Textarea
            aria-label={tr("Settings JSON")}
            value={raw}
            disabled={saving}
            onChange={(e) => setRaw(e.target.value)}
            rows={22}
            spellCheck={false}
            className="resize-y font-mono text-[12.5px] leading-relaxed"
          />
          <div className="flex gap-2">
            <Btn tone="primary" onClick={() => saveConfig({ text: raw })} disabled={saving || !cfg?.revision}>
              {saving ? tr("saving…") : tr("Save JSON")}
            </Btn>
            <Btn disabled={saving} onClick={() => setRaw(cfg?.text ?? "")}>{tr("revert")}</Btn>
          </div>
        </>
      ) : (
        <>
          <fieldset disabled={saving}><ConfigTree value={draft} onChange={(data) => setRaw(JSON.stringify(data, null, 2) + "\n")} /></fieldset>
          <Btn tone="primary" onClick={() => saveConfig({ data: draft })} disabled={saving || !cfg?.revision}>
            {saving ? tr("saving…") : tr("save settings")}
          </Btn>
        </>
      )}
      <Btn disabled={saving} onClick={async () => {
        if (raw !== cfg?.text && !discard) { setDiscard(true); return; }
        setDiscard(false);
        try {
          setSaving(true);
          const fresh = await get("/api/config");
          setCfg(fresh);
          setRaw(fresh.text);
          onErr(null);
        } catch (error) { onErr((error as Error).message); }
        finally { setSaving(false); }
      }}>{tr(discard ? "Discard edits and reload" : "Reload from disk")}</Btn>
      <p className="text-xs text-muted-foreground">
        {tr("This is the raw")} <span className="font-mono">settings.json</span> {tr("file. The typed settings above write to the same file.")}
      </p>
    </div>
  );
}

function AboutPanel() {
  const credits = [
    ["shadcn/ui","Accessible interface primitives","https://ui.shadcn.com/"],
    ["Rare UI","Chat, themes, tasks, code, and project components","https://www.rareui.com/"],
    ["23rd","Interactive shader backgrounds","https://www.23rd.dev/"],
    ["React Bits · David Haz","Ambient background renderers · locally captured previews","https://reactbits.dev/"],
    ["Transitions.dev","Loading and reveal motion","https://transitions.dev/library.html"],
    ["Lucide","Workspace icon set","https://lucide.dev/"],
    ["Phosphor","Workspace icon set","https://phosphoricons.com/"],
    ["Tabler","Workspace icon set · MIT","https://tabler.io/icons"],
    ["Heroicons","Workspace icon set · MIT","https://heroicons.com/"],
    ["Remix Icon","Workspace icon set · Apache 2.0","https://remixicon.com/"],
    ["Bootstrap Icons","Workspace icon set · MIT","https://icons.getbootstrap.com/"],
    ["Lobe Icons","AI provider marks","https://github.com/lobehub/lobe-icons"],
    ["Material Icon Theme","File type icons","https://github.com/material-extensions/vscode-material-icon-theme"],
    ["Unslop · Damir Sokolovsky","Interface review workflow · CC BY 4.0","https://github.com/heydamir/unslop"]
  ];
  return (
    <section className="font-sans">
      {isDesktopHost() && <div className="settings-card mb-5 flex items-center justify-between gap-4">
        <div><h2 className="text-sm font-medium">{tr("Getting started")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{tr("Review your Pi tools, theme, notifications and provider setup.")}</p></div>
        <Button variant="outline" onClick={() => window.dispatchEvent(new Event("omp:open-setup"))}>{tr("Open setup")}</Button>
      </div>}
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="settings-heading-title">{tr("Credits")}</h2>
        <AppVersion compact />
      </div>
      <p className="mb-4 mt-2 text-sm text-muted-foreground">{tr("The libraries and creators behind this workspace.")}</p>
      <div className="settings-card settings-card-list divide-y divide-border">
        {credits.map(([name, description, url]) => (
          <a key={name} href={url} target="_blank" rel="noreferrer" className="flex flex-wrap items-center justify-between gap-2 py-4 text-[13px] hover:text-foreground">
            <span className="font-medium text-foreground">{name}</span>
            <span className="text-xs text-muted-foreground">{localMessage(description)}</span>
          </a>
        ))}
      </div>
    </section>
  );
}

function ConfigTree({ value, onChange, path = "" }: { value: any; onChange: (v: any) => void; path?: string }) {
  if (value === null || typeof value !== "object") {
    return <PrimitiveInput label={path || tr("Value")} value={value} onChange={onChange} />;
  }
  const isArray = Array.isArray(value);
  const replace = (key: string, next: unknown) =>
    onChange(isArray ? value.map((item, index) => String(index) === key ? next : item) : { ...value, [key]: next });
  const remove = (key: string) => {
    if (isArray) onChange(value.filter((_, index) => String(index) !== key));
    else onChange(Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)));
  };
  const pathFor = (key: string) => path ? (isArray ? `${path}[${key}]` : `${path}.${key}`) : key;
  return (
    <div className={`space-y-1.5 ${path ? "border-l border-border pl-3" : ""}`}>
      {Object.entries(value).map(([k, v]) => (
        <div key={k} className="settings-card">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[12px] text-fog-300">{k}</span>
            <span className="text-xs text-muted-foreground">
              {Array.isArray(v) ? `array(${v.length})` : v === null ? tr("null") : typeof v}
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label={tr("Remove") + " " + pathFor(k)}
              onClick={() => remove(k)}
              className="ml-auto h-6 px-1.5 text-xs font-normal text-muted-foreground hover:text-destructive"
            >
              {tr("remove")}
            </Button>
          </div>
          <div className="mt-1.5">
            {v !== null && typeof v === "object" ? (
              <ConfigTree value={v} path={pathFor(k)} onChange={(nv) => replace(k, nv)} />
            ) : (
              <PrimitiveInput label={pathFor(k)} value={v} onChange={(nv) => replace(k, nv)} />
            )}
          </div>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          if (isArray) { onChange([...value, ""]); return; }
          const key = prompt(tr("New key name"));
          if (!key || Object.hasOwn(value, key)) return;
          onChange({ ...value, [key]: "" });
        }}
        className="h-7 border-dashed text-xs font-normal"
      >
        {tr(isArray ? "+ add item" : "+ add key")}
      </Button>
    </div>
  );
}

function PrimitiveInput({ label, value, onChange }: { label: string; value: any; onChange: (v: any) => void }) {
  const [unsafe, setUnsafe] = useState(false);
  if (typeof value === "boolean") {
    return (
      <Button
        variant={value ? "default" : "outline"}
        size="sm"
        aria-label={label}
        aria-pressed={value}
        onClick={() => onChange(!value)}
        className="h-6 px-2 text-xs font-mono"
      >
        {String(value)}
      </Button>
    );
  }
  if (typeof value === "number") {
    return (
      <>
        <Input
          aria-label={label}
          aria-invalid={unsafe || undefined}
          type="number"
          value={value}
          onChange={(e) => {
            const text = e.target.value;
            const rejected = e.target.validity.badInput || (!!text && unsafeJsonNumber(text));
            setUnsafe(rejected);
            if (!rejected) onChange(Number(text));
          }}
          className="h-7 w-40 font-mono text-[12px]"
        />
        {unsafe && <p role="alert" className="mt-1 text-xs text-destructive">{tr(rawNumberNotice)}</p>}
      </>
    );
  }
  return (
    <Input
      aria-label={label}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      className="h-7 font-mono text-[12px]"
    />
  );
}
