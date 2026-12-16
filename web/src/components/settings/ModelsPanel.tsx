import { localMessage, tr } from "@/lib/language";
import { Empty } from "../ui/feedback";
import { ModelsSkeleton,CustomProvidersSkeleton } from "@/components/ui/loading-shapes";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { del, put, post } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useRemote, Notice, ModelPicker } from "./ManagementShared";
import { SettingsHeading } from "./SettingsHeading";
import { ProviderIcon } from "../ProviderIcon";
import { Plus, Server } from "lucide-react";
import type { Project } from "../../../../shared/control";
import type { Setting } from "@/lib/settings";

const LEVELS = ["inherit", "off", "minimal", "low", "medium", "high", "xhigh", "max"];
export function ThinkingPicker({ value, onChange, label = "Thinking level" }: { value: string; onChange: (value: string) => void; label?: string }) {
  return <Select value={value} onValueChange={onChange}><SelectTrigger aria-label={localMessage(label)} className="h-9 w-32"><SelectValue /></SelectTrigger><SelectContent>{LEVELS.map(level => <SelectItem value={level} key={level}>{level === "inherit" ? tr("Inherit") : level}</SelectItem>)}</SelectContent></Select>;
}
export function ProjectModels({ models, cwd }: {
  models: import("@/lib/model-visibility").ChatPickerModel[];
  cwd?: string;
}) {
  const { data, setData, error, refresh } = useRemote<{projects: Project[]}>("/api/projects");
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState("");
  const projects = data?.projects ?? [];
  const project = projects.find(p => p.id === picked) ?? projects.find(p => p.path === cwd) ?? projects[0];
  const target = project?.chatModel;

  async function save(model: Project["chatModel"] | null) {
    if (busy || !project) return;
    setBusy(true);
    setFailure("");
    setStatus("");
    try {
      setData(await put<{projects: Project[]}>("/api/projects/chat-model", {
        id: project.id, expected: target ?? null, model,
      }));
      setStatus(model ? tr("Saved for new project chats.") : tr("New chats will use Pi’s default."));
    } catch (reason) { setFailure((reason as Error).message); }
    finally { setBusy(false); }
  }

  return <section className="settings-card-stack">
    <SettingsHeading title={tr("Project defaults")} description={tr("Choose the starting model for new chats in a project. Launch flags take priority and routing can change the model later.")}/>
    <Notice error={failure || error} text={status} retry={() => { setFailure(""); refresh(); }}/>
    {!error && <div className="settings-card space-y-3">
      {!project ? <p className="text-sm text-muted-foreground">{tr(data ? "Open a project folder to set its starting model." : "Loading projects…")}</p> :
        <fieldset disabled={busy} className="grid min-w-0 items-center gap-3 md:grid-cols-2">
          <Select value={project.id} disabled={busy} onValueChange={id => {setPicked(id); setFailure(""); setStatus("");}}>
            <SelectTrigger aria-label={tr("Project")} className="w-full truncate" title={project.path}><SelectValue/></SelectTrigger>
            <SelectContent>{projects.map(row => <SelectItem key={row.id} value={row.id} title={row.path}>{row.name}</SelectItem>)}</SelectContent>
          </Select>
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1"><ModelPicker label={tr("Starting model")} models={models}
              provider={target?.provider ?? ""} modelId={target?.modelId ?? ""}
              onChange={(provider, modelId) => void save({ provider, modelId })}/></div>
            {target && <Button variant="ghost" size="sm" onClick={() => void save(null)}>{tr("Reset")}</Button>}
          </div>
          <p className="truncate text-xs text-muted-foreground" title={project.path}>{project.path}</p>
          <p className="break-all text-xs text-muted-foreground">{busy ? tr("Saving…") :
            !target ? tr("Pi default") : models.some(m => m.id === target.modelId && m.provider === target.provider)
              ? target.provider + " / " + target.modelId : tr("Unavailable in this catalog. Pi chooses a fallback if missing at launch.")}</p>
        </fieldset>}
    </div>}
  </section>;
}

export function ModelRolesPanel({ models, settings, settingsLoading=false, onSave }: {
  models: import("@/lib/model-visibility").ChatPickerModel[];
  settings: Setting[];
  settingsLoading?: boolean;
  onSave: (key: string, value: unknown) => Promise<boolean>;
}) {
  const roleSetting = settings.find(setting => setting.key === "modelRoles.smol");
  const savedValue = typeof roleSetting?.value === "string" ? roleSetting.value : "";
  const [smol, setSmol] = useState(savedValue);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => setSmol(savedValue), [savedValue]);
  const match = smol.match(/:(inherit|off|minimal|low|medium|high|xhigh|max)$/);
  const base = match ? smol.slice(0, -match[0].length) : smol;
  const slash = base.indexOf("/");
  const value = { provider: slash >= 0 ? base.slice(0, slash) : "",
    modelId: slash >= 0 ? base.slice(slash + 1) : "", thinking: match?.[1] || "inherit" };
  function choose(provider: string, modelId: string, thinking = value.thinking) {
    if (busy) return;
    setSmol(modelId ? `${provider}/${modelId}${thinking === "inherit" ? "" : ":" + thinking}` : "");
    setSaved(false);
  }
  return <section className="settings-card-stack">
    <SettingsHeading title={tr("Follow-up suggestions")} description={tr("Choose the model that suggests what to ask next. This leaves your chat model unchanged.")} />
    <Notice text={saved ? "Saved. New suggestion requests use this model." : ""} />
    <SkeletonReveal loading={settingsLoading} skeleton={<ModelsSkeleton />} label={tr("Loading available models")}>
      <fieldset disabled={busy} className="settings-stack min-w-0">
        <div className="settings-card settings-card-list divide-y divide-border">
          <div className="grid gap-3 py-4 lg:grid-cols-[100px_minmax(0,1fr)_128px]">
            <Label>{tr("Model")}</Label>
            <div className="flex min-w-0 gap-2">
              <div className="min-w-0 flex-1"><ModelPicker models={models} {...value}
                label={tr("Suggestion model")} onChange={choose} /></div>
              {smol && <Button variant="ghost" size="sm" onClick={() => choose("", "")}>{tr("Reset")}</Button>}
            </div>
            <ThinkingPicker value={value.thinking} label={tr("Suggestion thinking level")}
              onChange={thinking => { if (value.modelId) choose(value.provider, value.modelId, thinking); }} />
          </div>
        </div>
        <Button className="self-start" disabled={busy || smol === savedValue} onClick={async () => {
          setBusy(true);
          try { setSaved(await onSave("modelRoles.smol", smol || null)); }
          finally { setBusy(false); }
        }}>{busy ? tr("Saving…") : tr("Save")}</Button>
      </fieldset>
    </SkeletonReveal>
  </section>;
}

const newProvider = () => ({ id: "", originalId: "", baseUrl: "", api: "openai-completions", auth: "apiKey", apiKey: "", apiKeyConfigured: false, models: [] as any[] });
const providerName=(name:string)=>name.trim().replace(/\s+/g,"-");
const protocols=[
 ["OpenAI compatible","openai-completions","openai"],
 ["Anthropic compatible","anthropic-messages","anthropic"],
 ["Gemini compatible","google-generative-ai","google"]
];
const presets=[
  ["LM Studio","lm-studio","http://127.0.0.1:1234/v1","openai-completions"],
  ["Ollama","ollama","http://127.0.0.1:11434/v1","openai-completions"],
  ["OpenAI","openai","https://api.openai.com/v1","openai-responses"],
  ["Anthropic","anthropic","https://api.anthropic.com","anthropic-messages"],
  ["Gemini","google","https://generativelanguage.googleapis.com/v1beta","google-generative-ai"],
  ["OpenRouter","openrouter","https://openrouter.ai/api/v1","openai-completions"]
];
function Catalog({draft,change}:{draft:any;change:(models:any[],automatic?:boolean)=>void}){
  const mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const [results,setResults]=useState<any[]>([]);
  const [query,setQuery]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(false);
  const registered=new Set(draft.models.map((m:any)=>m.id));
  const matches=results.filter(m=>(m.name+" "+m.id).toLowerCase().includes(query.trim().toLowerCase()));
  const available=matches.filter(m=>!registered.has(m.id));
  const [shown, setShown] = useState(50);
  const [more, setMore] = useState(false);
  const timer=useRef<number|undefined>(undefined);
  // Connection edits remount this catalog. Saved keys are resolved by the server only for the original URL and protocol.
  useEffect(()=>{

    if(!["openai-completions","openai-responses","anthropic-messages","google-generative-ai","mistral-conversations"].includes(draft.api))return;
    let url:URL;try{url=new URL(draft.baseUrl)}catch{return;}
    if(!["https:","http:"].includes(url.protocol))return;
    const key=draft.apiKey?.trim();
    if(key && (/^[A-Z][A-Z0-9_]*$/.test(key)||key.startsWith("!")))return;
    timer.current=window.setTimeout(()=>void load(true),450);
    return ()=>window.clearTimeout(timer.current);
  },[]);
  async function load(automatic=false){
    window.clearTimeout(timer.current);
    setBusy(true);setError("");setQuery("");setLoaded(false);setShown(50);setMore(false);
    try{
      const {id,originalId,baseUrl,api,auth,apiKey}=draft;
      const publicLookup=automatic && !draft.apiKeyConfigured && !apiKey?.trim() && auth==="apiKey";
      const {models,more}=await post("/api/model-config/discover",{id,originalId,baseUrl:baseUrl.trim(),api,auth:publicLookup?'none':auth,apiKey});
      if(!mounted.current)return;
      setResults(models);setLoaded(true);setMore(!!more);
      const additions=models.filter((m:any)=>!registered.has(m.id));
      if(!originalId && !draft.models.length)change(additions,true);
    }catch(e){if(!mounted.current)return;
      if(automatic && draft.auth==="apiKey" && !draft.apiKey?.trim() && !draft.apiKeyConfigured){setError("No public catalog. Enter your API key to connect.");return;}setError(e instanceof Error?e.message:"Unable to load models.");}
    finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-xl bg-secondary/50 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-sm font-medium">{tr("Model catalog")}</h3>
        <p className="text-xs text-muted-foreground">{loaded?tr("Catalog reachable") + " · " + results.length+" available · "+draft.models.length+" selected":tr("Models load automatically when you enter the endpoint and any required key.")}</p></div>
      {busy?<span role="status" className="text-xs">{tr("Loading models…")}</span>:<Button size="sm" variant="outline" disabled={!draft.baseUrl?.trim()} onClick={()=>void load()}>{loaded?tr("Refresh"):tr("Check catalog")}</Button>}
    </div>
    <Notice error={error}/>
    <p className="text-xs text-muted-foreground">{tr("Checks model discovery only. No chat prompt is sent.")}</p>
    {more && <p role="status" className="text-xs text-muted-foreground">{tr("This provider returned only part of its catalog. You can add missing models manually.")}</p>}
    {loaded && <>
      <div className="flex items-center gap-2">
        <Input aria-label={tr("Filter models")} placeholder={tr("Search models")} value={query} onChange={e=>{setQuery(e.target.value);setShown(50);}}/>
        <Button size="sm" variant="ghost" disabled={!available.length} onClick={()=>change([...draft.models,...available])}>{tr("Add matching")}</Button>
      </div>

      <div className="max-h-52 overflow-y-auto">
        {matches.slice(0,shown).map(m=><label key={m.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-background/50">
          <input type="checkbox" checked={registered.has(m.id)}
            onChange={e=>change(e.target.checked?[...draft.models,m]:draft.models.filter((row:any)=>row.id!==m.id))}/>
          <span className="min-w-0 flex-1 truncate text-sm" title={m.id}>{m.name}</span>
          {m.contextWindow && <span className="text-xs text-muted-foreground">{m.contextWindow.toLocaleString()} {tr("context")}</span>}
        </label>)}
        {matches.length > shown && <Button variant="ghost" size="sm" onClick={()=>setShown(n=>n+50)}>{tr("Load more")}</Button>}
        {!matches.length && <Empty compact search title={tr("No matching models")} action={query.trim() ? {label:"Clear search", onClick:()=>setQuery("")} : undefined}>{tr("Check the model ID or add a model manually.")}</Empty>}
      </div>
    </>}
  </section>;
}
const priceFields = [
  ["input", "Input"], ["output", "Output"], ["cacheRead", "Cache read"], ["cacheWrite", "Cache write"],
] as const;

function ModelPricing({ cost, onChange }: { cost?: Record<string, number> | null; onChange: (value: object | null) => void }) {
  return <section className="space-y-2">
    <label className="flex items-center justify-between text-xs">
      {tr("Custom pricing")}
      <Switch checked={!!cost} onCheckedChange={enabled => onChange(enabled ? {} : null)} aria-label={tr("Custom pricing")} />
    </label>
    {cost && <>
      <p className="text-xs text-muted-foreground">{tr("USD per million tokens. Enter zero for free categories. Provider-reported totals take precedence.")}</p>
      <div className="grid grid-cols-2 gap-3">
        {priceFields.map(([key, label]) => <label key={key} className="text-xs text-muted-foreground">
          {tr(label)}
          <Input className="mt-1" type="number" step="any" min={0} required placeholder="0.00"
            value={cost[key] ?? ""} onChange={event => onChange({ ...cost, [key]: event.target.value === "" ? undefined : event.target.valueAsNumber })}/>
        </label>)}
      </div>
    </>}
  </section>;
}

export function CustomProvidersPanel({ onRestart, actionHost }: { onRestart: () => void; actionHost?: HTMLElement | null }) {
  const providerOpener = useRef<HTMLButtonElement | null>(null);
  const { data, loading, error, setData, refresh } = useRemote("/api/model-config");
  const [draft, setDraft] = useState<any>(null); const [busy, setBusy] = useState(false); const [failure, setFailure] = useState(""); const [notice, setNotice] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [connection,setConnection]=useState(0);
  const [modelPage,setModelPage]=useState(0);
  const pageSize = 25;
  const pages = Math.ceil((draft?.models.length || 0) / pageSize);
  const page = Math.max(0, Math.min(modelPage, pages - 1));
  useEffect(() => { if (!draft) setModelPage(0); }, [draft]);
  const autoModels=useRef(new Set<any>());
  const connect=(patch:any)=>{
    const next={...draft,...patch};
    if(patch.baseUrl!==undefined && patch.baseUrl!==draft.baseUrl && (draft.apiKeyConfigured || draft.apiKey && draft.baseUrl)){
      next.apiKey="";next.apiKeyConfigured=false;
    }
    if(!draft.originalId && !patch.models)next.models=draft.models.filter((m:any)=>!autoModels.current.has(m));
    autoModels.current.clear();
    setConnection(v=>v+1);setDraft(next);
  };
  const hasModels = draft && draft.models.length > 0;
  async function save() {
    setBusy(true); setFailure("");
    try { setData(await put("/api/model-config", {...draft,id:providerName(draft.id),baseUrl:draft.baseUrl.trim(),models:draft.models.map((m:any)=>({...m,id:m.id.trim(),name:m.name?.trim()||m.id.trim()}))})); setDraft(null); setNotice("Provider saved. Restart the session to refresh its model catalog."); } catch (e: any) { setFailure(e.message); } finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true);
    setFailure("");
    try {
      setData(await del(`/api/model-config?${new URLSearchParams({ provider: draft.originalId, version: draft.version })}`));
      setConfirmRemove(false);
      setDraft(null);
      setNotice("Provider removed from Pi. Restart the session to refresh its model catalog.");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not remove this provider.");
    } finally {
      setBusy(false);
    }
  }
  const addProvider = <Button type="button" variant="outline" size="sm" onClick={event => {
    providerOpener.current = event.currentTarget;
    setDraft(newProvider()); setFailure("");
  }}><Plus className="size-4" />{tr("Add provider")}</Button>;
  return <section className="settings-card-stack">{actionHost && createPortal(addProvider, actionHost)}<SettingsHeading title={tr("Custom API providers")} description={tr("Connect an API endpoint. Saved keys stay on this device.")} action={!actionHost ? addProvider : undefined} /><Notice error={error} text={notice} retry={refresh} /><SkeletonReveal loading={loading} skeleton={<CustomProvidersSkeleton/>} label={tr("Loading provider configuration")}><div className="settings-card-stack">{data?.providers.map((p: any) => <button key={p.id} onClick={event => { providerOpener.current = event.currentTarget; setDraft({ ...p, originalId: p.id, models: [...p.models], apiKey: "" }); setFailure(""); }} className="settings-card settings-card-action flex w-full items-center gap-3 text-left transition-colors"><ProviderIcon provider={p.id} website={p.baseUrl} className="size-6" /><div className="min-w-0 flex-1"><span className="block text-sm font-medium">{p.id}</span><span className="mt-1 block truncate text-xs text-muted-foreground">{p.baseUrl}</span></div><span className="text-xs text-muted-foreground">{p.models.length} {tr("models")}</span></button>)}</div>{data && !error && !data.providers.length && <Empty title={tr("No custom providers")}>{tr("Use Add provider to connect a local model server or another API endpoint.")}</Empty>}{notice && <Button variant="outline" size="sm" className="mt-4" onClick={onRestart}>{tr("Restart session")}</Button>}</SkeletonReveal>
    <Dialog open={!!draft} onOpenChange={v => { if (!v && !busy) { setConfirmRemove(false); setDraft(null); } }}><DialogContent className="provider-config-dialog max-h-[85vh] max-w-2xl overflow-y-auto overflow-x-hidden" onCloseAutoFocus={event => {
      const opener = providerOpener.current;
      providerOpener.current = null;
      if (opener?.isConnected && opener.getClientRects().length) {
        event.preventDefault();
        opener.focus({ preventScroll: true });
      }
    }}><DialogHeader><DialogTitle>{confirmRemove ? tr("Remove provider?") : draft?.originalId ? tr("Edit provider") : tr("Add provider")}</DialogTitle><DialogDescription>{confirmRemove ? `Remove ${draft?.originalId} and its model registrations from Pi. Files stored by the provider stay on disk.` : tr("Choose the protocol your endpoint supports. Review the detected models before saving.")}</DialogDescription></DialogHeader><Notice error={failure} />{confirmRemove ? <DialogFooter>
      <Button variant="outline" autoFocus disabled={busy} onClick={() => { setConfirmRemove(false); setFailure(""); }}>{tr("Cancel")}</Button>
      <Button variant="destructive" disabled={busy} onClick={remove}>{busy ? tr("Removing…") : tr("Remove provider")}</Button>
    </DialogFooter> : draft && <fieldset disabled={busy} className="min-w-0 space-y-5">
      {!draft.originalId && <><Label>{tr("Compatible with")}</Label>
      <div className="grid gap-2 sm:grid-cols-3">{protocols.map(([label,api,icon])=>
        <Button key={api} variant={draft.api===api || (icon==="openai" && draft.api==="openai-responses")?"default":"outline"}
          onClick={()=>connect({api})}><ProviderIcon provider={icon}/>{localMessage(label)}</Button>)}</div>
      <details className="provider-presets"><summary className="cursor-pointer text-sm text-muted-foreground">{tr("Use a provider preset")}</summary>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">{presets.map(([label,id,baseUrl,api])=>
        <Button key={id} size="sm" variant={draft.baseUrl===baseUrl?"secondary":"outline"} onClick={()=>connect({...newProvider(),id,baseUrl,api,auth:baseUrl.startsWith("https:")?"apiKey":"none"})}>
          <ProviderIcon provider={id}/>{localMessage(label)}
        </Button>)}</div></details></>}
      <label className="block space-y-2 text-[13px] font-medium">{tr("Provider name")}<Input disabled={!!draft.originalId} value={draft.id} onChange={e => setDraft({...draft,id:e.target.value})} placeholder={tr("My provider")} /></label>
      <label className="block space-y-2 text-[13px] font-medium">{tr("Base URL")}<Input value={draft.baseUrl} onChange={e => connect({baseUrl:e.target.value})} placeholder="http://127.0.0.1:1234/v1" /></label>
      <div className="grid gap-4 sm:grid-cols-2"><div><Label className="mb-2">{tr("API protocol")}</Label><Select value={draft.api} onValueChange={api => connect({api})}><SelectTrigger aria-label={tr("API protocol")}><SelectValue /></SelectTrigger><SelectContent>{data?.apis.map((api: string) => <SelectItem key={api} value={api}>{api}</SelectItem>)}</SelectContent></Select></div><div><Label className="mb-2">{tr("Authentication")}</Label><Select value={draft.auth} onValueChange={auth => connect({auth,apiKey:""})}><SelectTrigger aria-label={tr("Provider authentication")}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">{tr("None — local endpoint")}</SelectItem><SelectItem value="apiKey">{tr("API key / environment variable")}</SelectItem></SelectContent></Select></div></div>
      {draft.auth === "apiKey" && <label className="block space-y-2 text-[13px] font-medium">{tr("API key or environment variable name")}<Input type="password" autoComplete="new-password" value={draft.apiKey} onChange={e => connect({apiKey:e.target.value})} placeholder={draft.apiKeyConfigured ? tr("Leave blank to keep the saved key") : tr("MY_PROVIDER_API_KEY")} /></label>}
      <Catalog key={connection} draft={draft} change={(models,automatic)=>{if(automatic)autoModels.current=new Set(models);setDraft((current:any)=>current && current.models===draft.models?{...current,models}:current);}}/>
      <section><div className="mb-3 flex items-center justify-between"><Label>{tr("Selected models (")}{draft.models.length})</Label><Button variant="outline" size="sm" onClick={() => {setModelPage(Math.floor(draft.models.length / pageSize));setDraft({ ...draft, models: [...draft.models, { id: "", name: "", contextWindow: 128000, maxTokens: 16384, reasoning: false, input: ["text"] }] });}}><Plus className="size-3" />{tr("Add manually")}</Button></div>
        {pages > 1 && <div className="mb-3 flex items-center justify-between gap-2 text-xs">
          <Button size="sm" variant="ghost" disabled={!page} onClick={()=>setModelPage(page-1)}>{tr("Previous")}</Button>
          <span>{page + 1} / {pages}</span>
          <Button size="sm" variant="ghost" disabled={page + 1 >= pages} onClick={()=>setModelPage(page+1)}>{tr("Next")}</Button>
        </div>}
        {draft.models.slice(page*pageSize,(page+1)*pageSize).map((m: any, offset: number) => {
          const i = page*pageSize + offset;
          return <details key={i} className="mb-2 space-y-3 rounded-xl bg-secondary/50 p-3" ref={el=>{if(el&&!m.id)el.open=true;}}><summary className="cursor-pointer truncate text-sm">{m.name||m.id||tr("New model")}</summary><Input aria-label={`Model ${i + 1} ID`} value={m.id} onChange={e => setDraft({ ...draft, models: draft.models.map((x: any, j: number) => j === i ? { ...x, id: e.target.value, name: !x.name || x.name===x.id ? e.target.value : x.name } : x) })} placeholder={tr("Model ID, e.g. qwen3-coder")} /><Input aria-label={tr("Display name")} placeholder={tr("Display name")} value={m.name||""} onChange={e=>setDraft({...draft,models:draft.models.map((x:any,j:number)=>i===j?{...x,name:e.target.value}:x)})}/><div className="grid grid-cols-2 gap-3">{["contextWindow", "maxTokens"].map(k => <label key={k} className="text-xs text-muted-foreground">{k === "contextWindow" ? tr("Context window") : tr("Max output tokens")}<Input className="mt-1" type="number" min={1} placeholder={tr("Pi default")} value={m[k] || ""} onChange={e => setDraft({ ...draft, models: draft.models.map((x: any, j: number) => j === i ? { ...x, [k]: e.target.value ? Number(e.target.value) : undefined } : x) })} /></label>)}</div><label className="flex items-center justify-between text-xs">{tr("Supports thinking")}<Switch checked={!!m.reasoning} onCheckedChange={v => setDraft({ ...draft, models: draft.models.map((x: any, j: number) => j === i ? { ...x, reasoning: v } : x) })} aria-label={`Model ${i + 1} supports thinking`} /></label>
          <label className="flex items-center justify-between text-xs">{tr("Accepts images")}
            <Switch checked={!!m.input?.includes("image")} onCheckedChange={v => setDraft({ ...draft, models: draft.models.map((x: any, j: number) => j === i ? { ...x, input: v ? ["text","image"] : ["text"] } : x) })} aria-label={`Model ${i + 1} accepts images`}/>
          </label>
          <ModelPricing cost={m.cost} onChange={cost => setDraft({ ...draft, models: draft.models.map((x: any, j: number) => i === j ? { ...x, cost } : x) })}/>
          <Button variant="ghost" size="sm" onClick={() => setDraft({ ...draft, models: draft.models.filter((_: any, j: number) => j !== i) })}>{tr("Remove model")}</Button></details>;})}</section>
      {!draft.originalId && data?.providers.some((p:any)=>p.id===providerName(draft.id)) && <Notice error="This provider name is taken. Edit the existing provider or choose another name."/>}
      {!hasModels && draft.originalId && <p className="text-xs text-muted-foreground">{tr("To remove the last model, remove the provider.")}</p>}
      <DialogFooter className="sm:justify-between">
        {draft.originalId && <Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => { setFailure(""); setConfirmRemove(true); }}>{tr("Remove provider")}</Button>}
        <Button className="sm:ml-auto" onClick={save} disabled={busy || (draft.auth==="apiKey" && !draft.apiKeyConfigured && !draft.apiKey?.trim()) || !providerName(draft.id) || !draft.baseUrl.trim() || !hasModels || draft.models.some((m:any)=>!m.id.trim()) || (!draft.originalId && data?.providers.some((p:any)=>p.id===providerName(draft.id)))}>{busy ? tr("Saving…") : tr("Save provider")}</Button>
      </DialogFooter>
    </fieldset>}</DialogContent></Dialog>
  </section>;
}
