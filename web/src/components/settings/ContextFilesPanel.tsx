import { localMessage, tr } from "@/lib/language";
import { Empty } from "../ui/feedback";
import { Maximize2 } from "lucide-react";
import { SettingsFilter } from "./SettingsHeading";
import { EditorSkeleton, PanelSkeleton } from "@/components/ui/loading-shapes";
import { useEffect, useState } from "react";
import { get, put } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog,DialogContent,DialogTitle,DialogDescription } from "@/components/ui/dialog";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { useRemote, Notice } from "./ManagementShared";
import { post } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { contextDrafts } from "@/lib/context-drafts";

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
  const { data, loading, error, setData, refresh } = useRemote(`/api/context?cwd=${encodeURIComponent(cwd)}`);
  const [catalog, setCatalog] = useState<ContextCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [revision, retryCatalog] = useState(0);
  useEffect(() => {
    setCatalogError("");
    setCatalog(null);
    if (!chatKey) { setCatalog(null); return; }
    let active = true;
    post("/api/cmd", { key: chatKey, cmd: { type: "get_context_catalog" } })
      .then(result => { if (active) { if (result.ok) setCatalog(result.data); else setCatalogError(result.error || "Could not read the loaded context."); } })
      .catch(e => active && setCatalogError(e.message));
    return () => { active = false; };
  }, [chatKey, revision]);
  type ProjectContext = { notes: {title:string; content:string}[]; hooks: {source:string; events:string[]}[] };
  const [context,setContext] = useState<ProjectContext>();
  const [contextError,setContextError] = useState("");
  useEffect(()=>{
    let active = true;
    setContext(undefined);
    setContextError("");
    if (chatKey && cwd) post<ProjectContext>("/api/project-context",{key:chatKey,cwd})
      .then(result=>{ if(active) setContext(result); })
      .catch(error=>{ if(active) setContextError(error.message); });
    return ()=>{ active=false; };
  },[chatKey,cwd,revision]);
  const memory = cwd && data?.files?.find((file:any)=>file.scope==="project" && file.memory);
  const [id, setId] = useState(() => contextDrafts.get(cwd)?.id ?? "");
  const [text, setText] = useState(""); const [original, setOriginal] = useState(""); const [version, setVersion] = useState<string>();
  const [fileLoading, setFileLoading] = useState(false); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState(""); const [failure, setFailure] = useState("");
  const [verifiedBaseline, setVerifiedBaseline] = useState(false);
  const [fileRevision, reloadFile] = useState(0);
  useEffect(() => { if (data?.files?.length && !id) setId(memory?.id ?? data.files[0].id); }, [data, id, memory]);
  useEffect(() => {
    if (!id) return;
    let active = true;
    const candidate = contextDrafts.get(cwd);
    const draft = candidate?.id === id ? candidate : undefined;
    setFileLoading(true); setFailure(""); setVerifiedBaseline(false);
    setText(draft?.text ?? ""); setOriginal(draft?.original ?? ""); setVersion(draft?.version);
    get(`/api/context/file?cwd=${encodeURIComponent(cwd)}&id=${encodeURIComponent(id)}`).then(result => {
      if (!active) return;
      if (draft) {
        setVerifiedBaseline(result.version === draft.version);
        if (result.version !== draft.version) setFailure(tr("This file changed on disk. Copy your unsaved draft before discarding it to reload the file."));
      } else {
        setText(result.text); setOriginal(result.text); setVersion(result.version); setVerifiedBaseline(true);
      }
    }).catch(e => active && setFailure(e.message)).finally(() => active && setFileLoading(false));
    return () => { active = false; };
  }, [id, cwd, fileRevision]);
  // Native textarea's value is LF-normalized. Preserve the file's uniform CRLF style.
  const uniformCrLf = original.includes("\r\n") && !/[\r\n]/.test(original.replace(/\r\n/g, ""));
  function editText(value: string) {
    const next = uniformCrLf ? value.replace(/\n/g, "\r\n") : value;
    setText(next);
    if (!id || !version) return;
    if (next === original) contextDrafts.delete(cwd);
    else contextDrafts.set(cwd, { id, text: next, original, version });
  }
  function discard() {
    contextDrafts.delete(cwd);
    setText(original);
    if (!verifiedBaseline) { setFileLoading(true); reloadFile(n => n + 1); }
  }
  async function save() {
    if (!verifiedBaseline || fileLoading || busy || !id || !version || !data?.files) return;
    const draft = contextDrafts.get(cwd);
    setBusy(true); setFailure("");
    try {
      const saved = await put("/api/context/file", { cwd, id, text, version });
      if (draft && contextDrafts.get(cwd) === draft) contextDrafts.delete(cwd);
      setText(saved.text); setOriginal(saved.text); setVersion(saved.version);
      refresh();
      setNotice("Saved with a .bak backup. Restart the session to load the updated context.");
    } catch (e: any) { setFailure(e.message); } finally { setBusy(false); }
  }
  const unsaved=text!==original;
  const [creating,setCreating]=useState(false);
  const [role,setRole]=useState("");
  const [persona,setPersona]=useState("");
  const [scope,setScope]=useState("user");
  async function addRole(){
    setBusy(true);setFailure("");setNotice("");
    try {
      const result=await post("/api/context/role",{cwd,scope,name:role,persona});
      setData(result);setId(result.id||"");setCreating(false);
      setNotice("Role saved. Restart your session, then type /role-"+role+" followed by your task.");
      setRole("");setPersona("");
    }catch(error){setFailure(error instanceof Error?error.message:"Couldn’t create role.");}
    finally{setBusy(false);}
  }
  async function toggle(file:any,enabled:boolean){
    setBusy(true);setFailure("");setNotice("");
    try{
      const changed=await put("/api/context/file",{cwd,id:file.id,enabled});
      setData({...data,files:data.files.map((item:any)=>item.id===file.id?changed:item)});
      if(id===file.id)setId(changed.id);
      setNotice("Restart the session to apply the prompt change.");
    }catch(e:any){setFailure(e.message)}finally{setBusy(false)}
  }
  const editor=(large:boolean)=><Textarea aria-label={tr("Context file content")} value={uniformCrLf ? text.replace(/\r\n/g, "\n") : text} disabled={busy||fileLoading||!id}
    onChange={e=>editText(e.target.value)} spellCheck={false} style={{fieldSizing:"fixed",height:large?"64vh":"12rem",resize:"none",overflowY:"auto"} as React.CSSProperties}
    className="font-mono text-[13px] leading-relaxed"/>;
  const saveButton=<Button disabled={busy||fileLoading||!id||!version||!unsaved||!verifiedBaseline} onClick={save}>{busy?tr("Saving…"):tr("Save file")}</Button>;
  const matches = data?.files?.filter((file:any)=>file.name.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const showEditor = !!id && (unsaved || matches.some((file:any) => file.id === id));
  if (error && !data) return <Notice title={tr("Couldn’t load rules and prompts")} error={error} retry={refresh}/>;
  return <section className="settings-stack"><Notice error={error || failure} text={notice} /><SkeletonReveal loading={loading} skeleton={<PanelSkeleton panel="context-files"/>} label={tr("Loading context files")}><div className="settings-card settings-card-stack">
    <div className="flex items-center justify-between gap-2"><h2 className="settings-heading-title">{tr("Roles, prompts & rules")}</h2>
      <Button variant="outline" size="sm" disabled={busy||unsaved} onClick={()=>setCreating(true)}>{tr("New role")}</Button></div>
    <Dialog open={creating} onOpenChange={v=>{if(!busy)setCreating(v);}}><DialogContent>
      <DialogTitle>{tr("New role")}</DialogTitle><DialogDescription>{tr("Save a reusable persona as a Pi slash command. It only applies when you invoke it.")}</DialogDescription>
      <label className="grid gap-2 text-sm">{tr("Role name")}<input className="rounded-lg bg-secondary px-3 py-2" placeholder="reviewer" value={role} maxLength={40} onChange={e=>setRole(e.target.value.toLowerCase().replace(/\s+/g,"-"))}/></label>
      <p className="text-xs text-muted-foreground">/role-{role||"reviewer"} {tr("· Use lowercase letters, digits and hyphens. Start with a letter.")}</p>
      <label className="grid gap-2 text-sm">{tr("Instructions")}<Textarea rows={6} maxLength={12000} value={persona} onChange={e=>setPersona(e.target.value)} placeholder={tr("Review the changes for regressions and explain each finding.")}/></label>
      <div className="flex gap-4 text-sm">{["user","project"].map(v=><label key={v} className="flex items-center gap-2"><input type="radio" name="role-scope" checked={scope===v} onChange={()=>setScope(v)} disabled={v==="project"&&!cwd}/>{v==="user"?tr("All projects"):tr("This project")}</label>)}</div>
      <Notice error={failure}/>
      <Button disabled={busy||!persona.trim()||!/^[a-z][a-z0-9-]{0,39}$/.test(role)} onClick={addRole}>{tr("Create role")}</Button>
    </DialogContent></Dialog>
    <p className="text-sm text-muted-foreground">{tr("Rules apply automatically. Type /role-name to use a role for one task. Personal files apply across projects. Project files apply here only.")}</p>
    {loadingOptions.map(option=><label key={option.label} className="flex items-center justify-between gap-4 text-sm">
      {localMessage(option.label)}
      <Switch checked={!flags.some(f=>option.flags.includes(f))} onCheckedChange={enabled=>{
        const next=flags.filter(f=>!option.flags.includes(f));
        setFlags(enabled?next:[...next,option.flags[0]]);
      }}/>
    </label>)}
    {memory && <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-sm font-medium">{tr("Project memory")} · {memory.name}</h3>
        <p className="text-xs text-muted-foreground">{flags.some(f=>loadingOptions[0].flags.includes(f))
          ? tr("Enable personal and project rules to load these instructions.")
          : tr("Save project conventions here. Pi reads them in trusted sessions after a restart. This file may be shared through Git.")}</p>
      </div>
      {id!==memory.id && <Button variant="outline" size="sm" disabled={busy||fileLoading||unsaved}
        onClick={()=>{setQuery("");setNotice("");setId(memory.id);}}>{tr("Edit instructions")}</Button>}
    </div>}
    <Notice error={contextError} retry={()=>retryCatalog(n=>n+1)}/>
    <div className="settings-toolbar flex items-center gap-3">
      <SettingsFilter aria-label={tr("Filter rules and prompts")} placeholder={tr("Filter rules and prompts…")} value={query} onChange={e=>setQuery(e.target.value)}/>
      {showEditor && <Button variant="outline" size="icon" aria-label={tr("Expand editor")} title={tr("Expand editor")} disabled={fileLoading} onClick={()=>setExpanded(true)}><Maximize2/></Button>}
    </div>
    <div className="max-h-60 overflow-y-auto">
      {data && !matches.length && (query.trim()
        ? <Empty compact search title={tr("No matching files")} action={{label:"Clear search",onClick:()=>setQuery("")}}>{tr("Try another file name.")}</Empty>
        : <Empty compact title={tr("No prompts or rules available")}>{tr("Open a project to see its local instructions.")}</Empty>)}
      {matches.map((file:any)=><div key={file.id} className={"flex items-center gap-3 rounded-xl px-3 "+(file.id===id?"bg-secondary":"hover:bg-secondary/50")}>
        <button className="min-w-0 flex-1 truncate py-3 text-left text-sm" disabled={busy||fileLoading||unsaved}
          aria-pressed={file.id===id} onClick={()=>{setId(file.id);setNotice("");}}>
          <span className="mr-3 inline-block w-16 text-xs text-muted-foreground">{file.scope==="user"?tr("Personal"):tr("Project")}</span>
          {file.template?"/"+file.name.split(/[\\/]/).pop()?.replace(/\.md$/,""):file.name}{!file.exists?tr(" · Create"):""}
        </button>
        {file.template && <Switch aria-label={tr("Enable")+" · "+file.name} checked={file.enabled} disabled={busy||fileLoading||unsaved||flags.some(f=>loadingOptions[1].flags.includes(f))} onCheckedChange={v=>toggle(file,v)}/>}
      </div>)}
    </div>
    {showEditor && <>
    <div className="flex items-center justify-between gap-3">
      <span className="truncate text-sm font-medium">{data?.files?.find((f:any)=>f.id===id)?.name}{unsaved?tr(" · Unsaved changes"):""}</span>

    </div>
    {memory && id===memory.id && !!context?.notes.length && <details className="text-sm">
      <summary className="cursor-pointer">{tr("Review previous local notes")} ({context.notes.length})</summary>
      <p className="my-2 text-xs text-muted-foreground">{tr("Adding a note only changes your draft. Remove private details before saving.")}</p>
      {context.notes.map((note,index)=>{
        const content=note.content.trim().replace(/\r\n/g,"\n");
        const draft=text.replace(/\r\n/g,"\n");
        const included=draft.includes(content);
        return <div key={index} className="space-y-2 border-t py-3">
          <h4 className="font-medium break-words">{note.title}</h4>
          <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words">{note.content}</p>
          <Button size="sm" variant="outline" disabled={included||busy||fileLoading||!verifiedBaseline}
            onClick={()=>editText(draft+(draft&&!draft.endsWith("\n")?"\n":"")+(draft?"\n":"")+"## "+note.title.replace(/[\r\n]+/g," ")+"\n\n"+content+"\n")}>
            {included?tr("Already included"):tr("Add to draft")}
          </Button>
        </div>;
      })}
    </details>}
    <SkeletonReveal loading={fileLoading} skeleton={<EditorSkeleton/>} label={tr("Reading context file")}>{editor(false)}</SkeletonReveal>
    <div className="flex flex-wrap gap-2">{saveButton}{unsaved&&<Button variant="ghost" disabled={busy} onClick={discard}>{tr("Discard changes")}</Button>}<Button variant="outline" disabled={busy||unsaved} onClick={onRestart}>{tr("Restart session")}</Button></div>
    <Dialog open={expanded} onOpenChange={setExpanded}><DialogContent className="w-[90vw] sm:max-w-[90vw] max-h-[92vh] overflow-y-auto">
      <DialogTitle>{tr("Prompt editor")}</DialogTitle><DialogDescription>{data?.files?.find((f:any)=>f.id===id)?.path}</DialogDescription>
      {editor(true)}<Notice error={failure} text={notice}/><div className="flex gap-2">{saveButton}<Button variant="secondary" onClick={()=>setExpanded(false)}>{tr("Collapse")}</Button></div>
    </DialogContent></Dialog>
    </>}
  </div></SkeletonReveal>
  {chatKey && <div className="settings-card settings-card-stack">
    <h2 className="settings-heading-title">{tr("Loaded in this session")}</h2>
    <p className="text-xs leading-relaxed text-muted-foreground">{tr("What the live session actually injected, from the SDK resource loader. Ancestor and package files are read-only here; edit them at their path.")}</p>
    <Notice title={tr("Couldn’t load session context")} error={catalogError} retry={()=>retryCatalog(n=>n+1)}/>
    {!catalog && !catalogError && <p className="text-xs text-muted-foreground" role="status">{tr("Reading loaded context…")}</p>}
    {context && <details className="text-sm">
      <summary className="cursor-pointer">{tr("Registered Pi hooks")} ({context.hooks.length})</summary>
      {context.hooks.map(hook=><div key={hook.source} className="py-2 break-all">{hook.source}<p className="text-xs text-muted-foreground">{hook.events.join(", ")}</p></div>)}
    </details>}
    {catalog && <>
      <div className="divide-y divide-border">
        {catalog.agentsFiles.map(file => <div key={file.path} className="flex flex-wrap items-center gap-2 py-2">
          <span className="min-w-0 flex-1 break-all text-sm">{file.name}</span>
          <Badge variant="secondary">{tr("In system context")}</Badge>
          <span className="w-full break-all text-xs text-muted-foreground">{file.path}</span>
        </div>)}
        {!catalog.agentsFiles.length && <Empty compact title={tr("No instruction files loaded")}>{tr("Add AGENTS.md to your project, then restart the session to load it.")}</Empty>}
      </div>
      {catalog.systemPromptSource && <p className="text-xs text-muted-foreground">{tr("System prompt:")} <span className="break-all">{catalog.systemPromptSource}</span></p>}
      {catalog.appendSystemPromptSources.map(source => <p key={source} className="text-xs text-muted-foreground">{tr("Appended:")} <span className="break-all">{source}</span></p>)}
      {catalog.promptTemplates.length > 0 && <div className="divide-y divide-border">
        {catalog.promptTemplates.map(template => <div key={template.filePath} className="py-2">
          <div className="flex flex-wrap items-center gap-2"><code className="text-sm">/{template.name}</code><Badge variant="outline">{template.origin === "package" ? tr("Package") : template.scope === "user" ? tr("User") : tr("Project")}</Badge>{template.argumentHint && <span className="text-xs text-muted-foreground">{template.argumentHint}</span>}</div>
          {template.description && <p className="mt-1 text-xs text-muted-foreground">{template.description}</p>}
          <p className="mt-1 break-all text-xs text-muted-foreground">{template.filePath}</p>
        </div>)}
      </div>}
    </>}
  </div>}
  </section>;
}
