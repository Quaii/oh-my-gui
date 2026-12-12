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
import { PanelSkeleton, ListSkeleton, ProviderSkeleton } from "@/components/ui/loading-shapes";
import { Switch } from "@/components/ui/switch";
import { Brand } from "../components/Brand";
import { Agent, AgentHeader, AgentContent, AgentInstructions, AgentTools, AgentTool } from "@/components/ui/agent";
import { AppearancePanel } from "../components/settings/AppearancePanel";
import { SharedWorkspaceBackground } from "../components/SharedWorkspaceBackground";
import { RuntimePanel } from "../components/settings/RuntimePanel";
import { AppVersion } from '../components/settings/UpdatesPanel';
import { CustomProvidersPanel, ModelRolesPanel } from "../components/settings/ModelsPanel";
import { ChatModelVisibility } from "../components/settings/ChatModelVisibility";
import type { ChatPickerModel } from "../lib/model-visibility";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SkeletonReveal, SettingsSkeleton } from "@/components/ui/skeleton-reveal";
import { api, get, post, put } from "../lib/api";
import { fetchSettings, resetSetting, saveSetting, type Setting, type SettingsPayload } from "../lib/settings";
import { Btn, Empty, Group } from "../components/settings/Controls";
import { ConfigList } from "../components/settings/ConfigList";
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
const UpdatesPanel = lazy(() => import('../components/settings/UpdatesPanel'));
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
  "notifications": "Choose when you want desktop alerts from Oh My GUI.",
  "interaction": "Set how Pi handles messages and interacts with your project.",
  "commands": "Choose which slash commands appear when you type / in chat.",
  "context": "Set how Pi summarizes long chats. The context limit comes from the model you choose.",
  "shell": "Choose which shell runs local commands and how Pi starts it.",
  "extensions": "Browse Pi packages from npm and manage your installations.",
  "network": "Proxy, transport and timeout settings for provider requests.",
  "all": "Launch overrides take priority. Startup settings take effect after restarting the session."
};

const TAB_PANELS: Partial<Record<PanelId, string>> = {
  models: "model",
  providers: "providers",
  interaction: "interaction",
  context: "context",
  shell: "shell",
  network: "network",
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
  onSend: (text: string) => void;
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
  onConfigSaved: noRuntimeAction, onSend: noRuntimeAction, flags: [], setFlags: noRuntimeAction,
  onRestart: noRuntimeAction, info: null, onRefreshState: noRuntimeAction, onRefreshModels: noRuntimeAction,
  chatModels: [], hiddenChatModels: [], onChatModelsVisibilityChange: noRuntimeAction,
};

export function SettingsPage(input: SettingsPageProps | { appearancePreview: true }) {
  const preview = "appearancePreview" in input;
  const props = preview ? appearancePreviewProps : input;
  const { onBack, sidebarCollapsed, onToggleSidebar, chat, config, onConfigSaved, onSend, flags, setFlags, onRestart, info, onRefreshState, onRefreshModels } = props;

  const contentRef=useRef<HTMLDivElement>(null);
  const [selectedPanel,setPanel]=useState<PanelId>(() => preview ? "appearance" : savedSettingsPanel());
  const panel = preview ? "appearance" : selectedPanel;
  useSmoothWheel(contentRef,undefined,panel);
  useEffect(() => {
    if (preview) return;
    const selectSavedPanel = () => setPanel(savedSettingsPanel());
    window.addEventListener('omp:settings-panel', selectSavedPanel);
    return () => window.removeEventListener('omp:settings-panel', selectSavedPanel);
  }, [preview]);
  useEffect(() => {if (!preview) localStorage.setItem("ompfe.settings.panel", panel);contentRef.current?.scrollTo({top:0,behavior:"instant"});}, [panel, preview]);
  const [payload, setPayload] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(!preview);
  const [q, setQ] = useState("");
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
    setCfg(config);
    setRaw(config?.text ?? "");
  }, [config]);

  useEffect(() => {
    if (preview) return;
    setLoading(true);
    fetchSettings()
      .then(setPayload)
      .catch((e) => setErr(String(e?.message ?? e)))
      .finally(() => setLoading(false));
  }, [preview]);

  const refreshProviders = useCallback(async () => {
    if (providerView.current.panel !== "providers") return;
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
      if (lastProviderStatus.current !== undefined && lastProviderStatus.current !== signature) onRefreshModels();
      lastProviderStatus.current = signature;
      setProviders(next);
      setProvidersError("");
    } catch (error) {
      if (!controller.signal.aborted) setProvidersError(error instanceof Error ? error.message : "Could not load providers.");
    } finally {
      if (!controller.signal.aborted) setProvidersLoading(false);
    }
  }, [onRefreshModels]);
  useEffect(() => {
    if (panel !== "providers") return;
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
  }, [panel, refreshProviders]);

  const save = useCallback(async (key: string, value: unknown) => {
    setErr(null);
    try {
      const result = await saveSetting(key, value);
      if (!result.ok) throw new Error(result.message);
      setPayload(current => current && ({ ...current, settings: current.settings.map(setting =>
        setting.key === key ? { ...setting, value, explicit: true } : setting
      ) }));
      setNote(null);
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
      // Reset the local draft of just the failed control.
      setPayload(current => current && ({ ...current, settings: current.settings.map(setting =>
        setting.key === key ? { ...setting } : setting
      ) }));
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
  const tabSettings = useMemo(() => (tab ? settings.filter((s) => s.ui?.tab === tab && !["compaction","retry","retry.provider","branchSummary"].includes(s.key)) : []), [settings, tab]);
  const searching = !preview && q.trim().length > 0;
  const current = ALL_ITEMS.find((i) => i.id === panel)?.label ?? "Settings";
  const pageDescription = searching ? undefined : PAGE_DESCRIPTIONS[panel];
  const usagePage = !searching && panel === "usage";
  const pageHeading = <SettingsHeading level="h1" title={searching ? "Search results" : current} description={pageDescription} />;

  const selectPanel = (id: PanelId) => { if (!preview) transitionUpdate(() => { setPanel(id); setQ(""); }); };

  return (
    <div className="settings-layout relative isolate flex h-full min-h-0 min-w-0 flex-1">
      <SharedWorkspaceBackground/>
      <SettingsNavigation panel={panel} collapsed={sidebarCollapsed} onToggle={onToggleSidebar} onSelect={selectPanel} onBack={onBack} locked={preview}/>

      <main className="settings-main workspace-main relative isolate flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header onMouseDown={dragDesktopWindow} className="settings-floating-toolbar flex items-center">
        <Button
          variant="ghost"
          size="sm"
          disabled={preview}
          onClick={onBack}
          aria-label="Back to workspace"
          className="h-9 shrink-0 gap-2 rounded-xl text-muted-foreground md:hidden"
        >
          <ArrowLeft className="size-4" /><span className="hidden sm:inline">Back to workspace</span>
        </Button>

        <div className="relative hidden w-full max-w-[300px] min-w-0 md:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            disabled={preview}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search settings…"
            aria-label="Search settings"
            className="h-9 rounded-xl border-0 bg-secondary/65 pl-8 text-[13px] shadow-none focus-visible:ring-2 focus-visible:ring-foreground/15"
          />
        </div>

        {/* mobile section picker */}
        <div className="ml-auto md:hidden">
          <SettingsMobileNavigation panel={panel} onSelect={selectPanel} locked={preview} />
        </div>

        <div className="flex shrink-0 items-center gap-1.5 md:ml-auto">
          <Button variant="ghost" onClick={onRestart} disabled={preview} aria-label="Restart session" className="restart-session-button h-9 rounded-xl"><RotateCcw className="size-3.5 shrink-0"/><span aria-hidden="true">Restart session</span></Button>
        </div>
        <DesktopWindowControls/>
      </header>
      {(note || err) && (
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-1.5">
          {note && <span className="truncate text-[11.5px] text-ok">{note}</span>}
          {err && (
            <span className="truncate text-[11.5px] text-destructive" title={err}>
              {err}
            </span>
          )}
        </div>
      )}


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
                  placeholder="Search settings…"
                  aria-label="Search settings"
                  className="h-8 pl-8 text-[12px]"
                />
              </div>
            </div>
            {!usagePage && pageHeading}

            <SkeletonReveal loading={loading && !payload && (searching || ["all", "interaction", "network", "shell", "context"].includes(panel))} skeleton={<PanelSkeleton panel={searching?"all":panel}/>} label="Loading settings">
            <PageTransition id={searching?"search":panel} transition="fade" duration={160}>
            <ErrorBoundary key={panel}><Suspense fallback={<>{usagePage && pageHeading}<PanelSkeleton panel={panel}/></>}>
            {searching ? (
              <ConfigList settings={settings} query={q} onSave={save} onReset={reset} />
            ) : panel === "runtime" ? (<RuntimePanel chatKey={chat.loaded ? chat.key : null}><details className="settings-card"><summary className="cursor-pointer py-3 text-sm">Launch configuration</summary><FlagsPanel flagDraft={flagDraft} setFlagDraft={setFlagDraft} onSave={() => { try { setFlags(validateGuiLaunchArgs(parseLaunchArgs(flagDraft))); onRestart(); } catch (error:any) { setErr(error.message); } }} /></details></RuntimePanel>
            ) : panel === "updates" ? (<UpdatesPanel/>
            ) : panel === "native" ? (<NativeManager cwd={info?.cwd || ''}/>
            ) : panel === "usage" ? (<UsagePanel title={current} description={pageDescription} />
            ) : panel === "routing" ? (<RoutingPanel chatKey={chat.loaded ? chat.key : null} />
            ) : panel === "extensions" ? (<ExtensionsPanel cwd={info?.cwd || ""} projectPath={info?.projectPath} onRestart={onRestart} />
            ) : panel === "context-files" ? (<ContextFilesPanel flags={flags} setFlags={next=>{setFlags(next);setFlagDraft(formatLaunchArgs(next))}} cwd={info?.cwd || ""} onRestart={onRestart} chatKey={chat.loaded ? chat.key : null} />
            ) : panel === "capabilities" ? (<CapabilitiesPanel chatKey={chat.loaded ? chat.key : null} />
            ) : panel === "models" ? (<div className="settings-stack"><ChatModelVisibility models={props.chatModels} hidden={props.hiddenChatModels} onChange={props.onChatModelsVisibilityChange}/><ModelRolesPanel settingsLoading={loading && !payload} chatKey={chat.loaded ? chat.key : null} settings={settings} onSave={save} /><ConfigList settings={tabSettings.filter(s=>s.key!=="modelRoles")} onSave={save} onReset={reset} /></div>
            ) : panel === "notifications" ? (isDesktopHost() ? <DesktopNotificationSettings/> : <div className="settings-card">Notification controls are available in the desktop app.</div>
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
              <div className="settings-stack"><RuntimeOutput outputs={[]} links={chat.authLinks} /><CustomProvidersPanel onRestart={onRestart} /><ProvidersPanel
                key={chat.key}
              providers={providers}
              onCredentialsChanged={() => { void refreshProviders(); onRefreshModels(); }}
                loading={providersLoading}
                error={providersError}
                settings={settings.filter((s) => s.ui?.tab === "providers")}
                onSave={save}
                onReset={reset}
              /></div>
            ) : panel === "tools" ? (
              <ToolsPanel settingsLoading={loading && !payload} settings={settings} chatKey={chat.loaded ? chat.key : null} onSave={save} onReset={reset} />
            ) : panel === "skills" ? (
              <SkillsPanel cwd={info?.cwd ?? ""} settingsLoading={loading && !payload} settings={settings} onSave={save} onReset={reset} />
            ) : panel === "mcp" ? (
              <McpPanel cwd={info?.cwd ?? ""} projectPath={info?.projectPath} onRestart={onRestart} />
            ) : panel === "commands" ? (
              <CommandsPanel
                commands={chat.commands ?? []} refreshCommands={onRefreshState} chatKey={chat.loaded?chat.key:null}
                settings={settings}
                onSave={save}
                onReset={reset}
                onRun={(name) => {
                  onBack();
                  onSend(`/${name} `);
                }}
              />
            ) : panel === "all" ? (
              <ConfigList settings={settings} onSave={save} onReset={reset} />
            ) : panel === "config" ? (
              <RawConfigPanel
                cfg={cfg}
                raw={raw}
                setRaw={setRaw}
                saving={savingCfg}
                setCfg={setCfg}
                setSaving={setSavingCfg}
                onSaved={onConfigSaved}
                onErr={setErr}
              />
            ) : panel === "about" ? (
              <AboutPanel />
            ) : tab ? (
              <div className="settings-stack">
                {panel === "appearance" && <AppearancePanel />}

                {panel === "appearance" ? <details className="harness-display-settings"><summary className="cursor-pointer py-3 text-[13px] text-muted-foreground">Harness display settings</summary>{preview ? <Empty>Available when a local Pi runtime is connected.</Empty> : <ConfigList settings={tabSettings} onSave={save} onReset={reset} hideAdvanced />}</details> : <ConfigList settings={tabSettings} onSave={save} onReset={reset} hideAdvanced />}
              </div>
            ) : (
              <Empty>Nothing here.</Empty>
            )}
            </Suspense></ErrorBoundary></PageTransition>
            </SkeletonReveal>
          </div>
        </ScrollArea>
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function PresetSettings({onApplied,pending}:{onApplied:()=>void;pending:boolean}){
  const state=usePiPresets(onApplied);
  return <section className="settings-card settings-card-stack"><PiPresets state={state}/>{pending && <p role="status">This session will reload when the current turn finishes.</p>}</section>;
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
        Extra launch arguments passed to the Pi SDK session when it starts. Quote paths or values containing spaces.
        Changing them restarts the current session (the transcript stays on disk).
      </p>
      <Textarea
        value={flagDraft}
        onChange={(e) => setFlagDraft(e.target.value)}
        rows={4}
        spellCheck={false}
        placeholder="--approval-mode write --no-lsp --tools read,bash,edit,write"
        className="resize-y font-mono text-[12.5px]"
      />
      <Btn tone="primary" onClick={onSave}>
        save &amp; restart session
      </Btn>
      <div className="space-y-1 settings-card font-mono text-[11.5px] text-muted-foreground">
        {[
          "--approval-mode always-ask|always-ask-cached|write|yolo",
          "--auto-approve",
          "--tools read,bash,edit,write",
          "--no-tools / --no-lsp / --no-skills / --no-extensions",
          "--thinking off|low|medium|high|xhigh|max",
          "--advisor  (passive review runtime)",
          "--plan-yolo / --prewalk",
          "--max-cost 5 / --max-time 30m",
          "--session-dir <path> / --no-session",
          "--model openai/gpt-5.2  --provider <id>",
        ].map((l) => (
          <div key={l}>{l}</div>
        ))}
      </div>
    </div>
  );
}

function ProvidersPanel({
  providers,
  onCredentialsChanged,
  loading,
  error,
  settings,
  onSave,
  onReset,
}: {
  providers: LoginProvider[];
  onCredentialsChanged: () => void;
  loading:boolean;
  error:string;
  settings: Setting[];
  onSave: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
}) {
  const [filter,setFilter]=useState("");
  return (
    <div className="settings-card-stack"><SettingsHeading title="Provider accounts"/><div className="settings-toolbar"><SettingsFilter value={filter} onChange={e=>setFilter(e.target.value)} aria-label="Filter providers" placeholder="Find a provider…"/></div>
      <SkeletonReveal loading={loading} skeleton={<ProviderSkeleton/>} label="Loading provider accounts"><div className="settings-card-stack">
        {providers.filter(p=>`${p.name} ${p.id}`.toLowerCase().includes(filter.toLowerCase())).map((p) => (
          <ProviderAccounts key={p.id} provider={p} onCredentialsChanged={onCredentialsChanged} />
        ))}
        {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{!loading&&!error&&providers.length===0&&<Empty>No providers available.</Empty>}
      </div></SkeletonReveal>
      <p className="text-[11px] text-muted-foreground">
        Provider auth lives in <span className="font-mono">~/.pi/agent/auth.json</span>. Keep it private; environment credentials are managed outside the GUI.
      </p>
      <ConfigList settings={settings} onSave={onSave} onReset={onReset} hideAdvanced />
    </div>
  );
}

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
  const [mode, setMode] = useState<"form" | "yaml">("form");
  async function saveConfig(next: { text?: string; data?: any }) {
    setSaving(true);
    onErr(null);
    try {
      const res = await put("/api/config", next);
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
        <span className="truncate font-mono text-[11.5px] text-muted-foreground">{cfg?.path}</span>
        <ToggleGroup
          type="single"
          value={mode}
          onValueChange={(v) => v && setMode(v as "form" | "yaml")}
          variant="outline"
          size="sm"
          className="ml-auto"
        >
          <ToggleGroupItem value="form" className="px-2 text-[11.5px]">
            form
          </ToggleGroupItem>
          <ToggleGroupItem value="yaml" className="px-2 text-[11.5px]">
            yaml
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {mode === "yaml" ? (
        <>
          <Textarea
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            rows={22}
            spellCheck={false}
            className="resize-y font-mono text-[12.5px] leading-relaxed"
          />
          <div className="flex gap-2">
            <Btn tone="primary" onClick={() => saveConfig({ text: raw })} disabled={saving}>
              {saving ? "saving…" : "save yaml"}
            </Btn>
            <Btn onClick={() => setRaw(cfg?.text ?? "")}>revert</Btn>
          </div>
        </>
      ) : (
        <>
          <ConfigTree value={cfg?.data ?? {}} onChange={(data) => setCfg({ ...cfg, data })} />
          <Btn tone="primary" onClick={() => saveConfig({ data: cfg?.data ?? {} })} disabled={saving}>
            {saving ? "saving…" : "save settings"}
          </Btn>
        </>
      )}
      <p className="text-[11px] text-muted-foreground">
        This is the raw <span className="font-mono">settings.json</span> file. The typed settings above write to the same file.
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
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="settings-heading-title">Credits</h2>
        <AppVersion compact />
      </div>
      <p className="mb-4 mt-2 text-sm text-muted-foreground">The libraries and creators behind this workspace.</p>
      <div className="settings-card settings-card-list divide-y divide-border">
        {credits.map(([name, description, url]) => (
          <a key={name} href={url} target="_blank" rel="noreferrer" className="flex flex-wrap items-center justify-between gap-2 py-4 text-[13px] hover:text-foreground">
            <span className="font-medium text-foreground">{name}</span>
            <span className="text-xs text-muted-foreground">{description}</span>
          </a>
        ))}
      </div>
    </section>
  );
}

function ConfigTree({ value, onChange, path = "" }: { value: any; onChange: (v: any) => void; path?: string }) {
  if (value === null || typeof value !== "object") {
    return <PrimitiveInput value={value} onChange={onChange} />;
  }
  const isArray = Array.isArray(value);
  return (
    <div className={`space-y-1.5 ${path ? "border-l border-border pl-3" : ""}`}>
      {Object.entries(value).map(([k, v]) => (
        <div key={k} className="settings-card">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[12px] text-fog-300">{k}</span>
            <span className="text-[10.5px] text-muted-foreground">
              {Array.isArray(v) ? `array(${v.length})` : v === null ? "null" : typeof v}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const next = { ...value };
                delete next[k];
                onChange(next);
              }}
              className="ml-auto h-6 px-1.5 text-[10.5px] font-normal text-muted-foreground hover:text-destructive"
            >
              remove
            </Button>
          </div>
          <div className="mt-1.5">
            {v !== null && typeof v === "object" ? (
              <ConfigTree value={v} path={`${path}.${k}`} onChange={(nv) => onChange({ ...value, [k]: nv })} />
            ) : (
              <PrimitiveInput value={v} onChange={(nv) => onChange({ ...value, [k]: nv })} />
            )}
          </div>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          const key = prompt("New key name");
          if (!key) return;
          onChange({ ...value, [key]: isArray ? [] : "" });
        }}
        className="h-7 border-dashed text-[11px] font-normal"
      >
        + add key
      </Button>
    </div>
  );
}

function PrimitiveInput({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  if (typeof value === "boolean") {
    return (
      <Button
        variant={value ? "default" : "outline"}
        size="sm"
        onClick={() => onChange(!value)}
        className="h-6 px-2 text-[11px] font-mono"
      >
        {String(value)}
      </Button>
    );
  }
  if (typeof value === "number") {
    return (
      <Input
        type="number"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-7 w-40 font-mono text-[12px]"
      />
    );
  }
  if (Array.isArray(value)) {
    return (
      <Textarea
        value={value.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join("\n")}
        onChange={(e) => onChange(e.target.value.split("\n").filter(Boolean))}
        rows={Math.min(6, Math.max(2, value.length))}
        className="resize-y font-mono text-[12px]"
      />
    );
  }
  return (
    <Input
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      className="h-7 font-mono text-[12px]"
    />
  );
}
