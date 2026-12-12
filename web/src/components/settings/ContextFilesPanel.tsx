import { Maximize2 } from "lucide-react";
import { SettingsFilter } from "./SettingsHeading";
import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { useEffect, useState } from "react";
import { get, put } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog,DialogContent,DialogTitle,DialogDescription } from "@/components/ui/dialog";
import { SkeletonReveal, SettingsSkeleton } from "@/components/ui/skeleton-reveal";
import { useRemote, Notice } from "./ManagementShared";
import { post } from "@/lib/api";
import { Badge } from "@/components/ui/badge";

type ContextCatalog = {
  agentsFiles: { path: string; name: string; bytes: number }[];
  systemPromptSource: string | null;
  appendSystemPromptSources: string[];
  promptTemplates: { name: string; description: string; argumentHint?: string; filePath: string; scope: string; origin: string; source: string }[];
  diagnostics: any[];
};

export default function ContextFilesPanel({ cwd, onRestart, chatKey, flags, setFlags }: { flags:string[]; setFlags:(flags:string[])=>void; cwd: string; onRestart: () => void; chatKey?: string | null }) {
  const [query,setQuery]=useState("");
  const loadingOptions=[
    {label:"Load personal and project rules",flags:["--no-context-files","-nc"]},
    {label:"Load prompt templates",flags:["--no-prompt-templates","-np"]}
  ];
  const [expanded,setExpanded]=useState(false);
  const { data, loading, error, setData } = useRemote(`/api/context?cwd=${encodeURIComponent(cwd)}`);
  const [catalog, setCatalog] = useState<ContextCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  useEffect(() => {
    if (!chatKey) { setCatalog(null); return; }
    let active = true;
    post("/api/cmd", { key: chatKey, cmd: { type: "get_context_catalog" } })
      .then(result => { if (active) { if (result.ok) setCatalog(result.data); else setCatalogError(result.error || "Could not read the loaded context."); } })
      .catch(e => active && setCatalogError(e.message));
    return () => { active = false; };
  }, [chatKey]);
  const [id, setId] = useState(""); const [text, setText] = useState(""); const [original, setOriginal] = useState("");
  const [fileLoading, setFileLoading] = useState(false); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState(""); const [failure, setFailure] = useState("");
  useEffect(() => { if (data?.files?.length && !id) setId(data.files[0].id); }, [data]);
  useEffect(() => {
    if (!id) return; let active = true; setFileLoading(true); setFailure("");setText("");setOriginal("");
    get(`/api/context/file?cwd=${encodeURIComponent(cwd)}&id=${encodeURIComponent(id)}`).then(result => { if (active) { setText(result.text); setOriginal(result.text); } }).catch(e => active && setFailure(e.message)).finally(() => active && setFileLoading(false));
    return () => { active = false; };
  }, [id, cwd]);
  async function save() {
    setBusy(true); setFailure("");
    try { await put("/api/context/file", { cwd, id, text }); setOriginal(text); setData({...data,files:data.files.map((f:any)=>f.id===id?{...f,exists:true}:f)}); setNotice("Saved with a .bak backup. Restart the session to load the updated context."); } catch (e: any) { setFailure(e.message); } finally { setBusy(false); }
  }
  const unsaved=text!==original;
  async function toggle(file:any,enabled:boolean){
    setBusy(true);setFailure("");setNotice("");
    try{
      const changed=await put("/api/context/file",{cwd,id:file.id,enabled});
      setData({...data,files:data.files.map((item:any)=>item.id===file.id?changed:item)});
      if(id===file.id)setId(changed.id);
      setNotice("Restart the session to apply the prompt change.");
    }catch(e:any){setFailure(e.message)}finally{setBusy(false)}
  }
  const editor=(large:boolean)=><Textarea aria-label="Context file content" value={text} disabled={busy||fileLoading||!id}
    onChange={e=>setText(e.target.value)} spellCheck={false} style={{fieldSizing:"fixed",height:large?"64vh":"12rem",resize:"none",overflowY:"auto"} as React.CSSProperties}
    className="font-mono text-[13px] leading-relaxed"/>;
  const saveButton=<Button disabled={busy||fileLoading||!id||!unsaved} onClick={save}>{busy?"Saving…":"Save file"}</Button>;
  return <section className="settings-stack"><Notice error={error || failure} text={notice} /><SkeletonReveal loading={loading} skeleton={<PanelSkeleton panel="context-files"/>} label="Loading context files"><div className="settings-card settings-card-stack">
    <h2 className="settings-heading-title">Rules and local prompts</h2>
    <p className="text-sm text-muted-foreground">Personal files apply across projects. Project files apply only in the current folder. Restart the session to apply changes.</p>
    {loadingOptions.map(option=><label key={option.label} className="flex items-center justify-between gap-4 text-sm">
      {option.label}
      <Switch checked={!flags.some(f=>option.flags.includes(f))} onCheckedChange={enabled=>{
        const next=flags.filter(f=>!option.flags.includes(f));
        setFlags(enabled?next:[...next,option.flags[0]]);
      }}/>
    </label>)}
    <div className="settings-toolbar flex items-center gap-3">
      <SettingsFilter aria-label="Filter rules and prompts" placeholder="Filter rules and prompts…" value={query} onChange={e=>setQuery(e.target.value)}/>
      <Button size="icon" aria-label="Expand editor" title="Expand editor" disabled={fileLoading||!id} onClick={()=>setExpanded(true)}><Maximize2/></Button>
    </div>
    <div className="max-h-60 overflow-y-auto">
      {data?.files?.filter((file:any)=>file.name.toLowerCase().includes(query.trim().toLowerCase())).map((file:any)=><div key={file.id} className={"flex items-center gap-3 rounded-xl px-3 "+(file.id===id?"bg-secondary":"hover:bg-secondary/50")}>
        <button className="min-w-0 flex-1 truncate py-3 text-left text-sm" disabled={busy||fileLoading||unsaved}
          aria-pressed={file.id===id} onClick={()=>{setId(file.id);setNotice("");}}>
          <span className="mr-3 inline-block w-16 text-xs text-muted-foreground">{file.scope==="user"?"Personal":"Project"}</span>
          {file.name}{!file.exists?" · Create":""}
        </button>
        {file.template && <Switch aria-label={"Enable "+file.name} checked={file.enabled} disabled={busy||fileLoading||unsaved||flags.some(f=>loadingOptions[1].flags.includes(f))} onCheckedChange={v=>toggle(file,v)}/>}
      </div>)}
    </div>
    <div className="flex items-center justify-between gap-3">
      <span className="truncate text-sm font-medium">{data?.files?.find((f:any)=>f.id===id)?.name}{unsaved?" · Unsaved changes":""}</span>

    </div>
    <SkeletonReveal loading={fileLoading} skeleton={<SettingsSkeleton rows={2}/>} label="Reading context file">{editor(false)}</SkeletonReveal>
    <div className="flex flex-wrap gap-2">{saveButton}{unsaved&&<Button variant="ghost" disabled={busy} onClick={()=>setText(original)}>Discard changes</Button>}<Button variant="outline" disabled={busy||unsaved} onClick={onRestart}>Restart session</Button></div>
    <Dialog open={expanded} onOpenChange={setExpanded}><DialogContent className="w-[90vw] sm:max-w-[90vw] max-h-[92vh] overflow-y-auto">
      <DialogTitle>Prompt editor</DialogTitle><DialogDescription>{data?.files?.find((f:any)=>f.id===id)?.path}</DialogDescription>
      {editor(true)}<Notice error={failure} text={notice}/><div className="flex gap-2">{saveButton}<Button variant="secondary" onClick={()=>setExpanded(false)}>Collapse</Button></div>
    </DialogContent></Dialog>
  </div></SkeletonReveal>
  {chatKey && <div className="settings-card settings-card-stack">
    <h2 className="settings-heading-title">Loaded in this session</h2>
    <p className="text-xs leading-relaxed text-muted-foreground">What the live session actually injected, from the SDK resource loader. Ancestor and package files are read-only here; edit them at their path.</p>
    <Notice error={catalogError} />
    {!catalog && !catalogError && <p className="text-xs text-muted-foreground" role="status">Reading loaded context…</p>}
    {catalog && <>
      <div className="divide-y divide-border">
        {catalog.agentsFiles.map(file => <div key={file.path} className="flex flex-wrap items-center gap-2 py-2">
          <span className="min-w-0 flex-1 break-all text-sm">{file.name}</span>
          <Badge variant="secondary">In system context</Badge>
          <span className="w-full break-all text-xs text-muted-foreground">{file.path}</span>
        </div>)}
        {!catalog.agentsFiles.length && <p className="py-2 text-xs text-muted-foreground">No AGENTS.md/CLAUDE.md files loaded.</p>}
      </div>
      {catalog.systemPromptSource && <p className="text-xs text-muted-foreground">System prompt: <span className="break-all">{catalog.systemPromptSource}</span></p>}
      {catalog.appendSystemPromptSources.map(source => <p key={source} className="text-xs text-muted-foreground">Appended: <span className="break-all">{source}</span></p>)}
      {catalog.promptTemplates.length > 0 && <div className="divide-y divide-border">
        {catalog.promptTemplates.map(template => <div key={template.filePath} className="py-2">
          <div className="flex flex-wrap items-center gap-2"><code className="text-sm">/{template.name}</code><Badge variant="outline">{template.origin === "package" ? "Package" : template.scope === "user" ? "User" : "Project"}</Badge>{template.argumentHint && <span className="text-xs text-muted-foreground">{template.argumentHint}</span>}</div>
          {template.description && <p className="mt-1 text-xs text-muted-foreground">{template.description}</p>}
          <p className="mt-1 break-all text-xs text-muted-foreground">{template.filePath}</p>
        </div>)}
      </div>}
    </>}
  </div>}
  </section>;
}
