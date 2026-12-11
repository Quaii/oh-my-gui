import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { useEffect, useState } from "react";
import { get, put } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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

export default function ContextFilesPanel({ cwd, onRestart, chatKey }: { cwd: string; onRestart: () => void; chatKey?: string | null }) {
  const { data, loading, error } = useRemote(`/api/context?cwd=${encodeURIComponent(cwd)}`);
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
    if (!id) return; let active = true; setFileLoading(true); setFailure("");
    get(`/api/context/file?cwd=${encodeURIComponent(cwd)}&id=${encodeURIComponent(id)}`).then(result => { if (active) { setText(result.text); setOriginal(result.text); } }).catch(e => active && setFailure(e.message)).finally(() => active && setFileLoading(false));
    return () => { active = false; };
  }, [id, cwd]);
  async function save() {
    setBusy(true); setFailure("");
    try { await put("/api/context/file", { cwd, id, text }); setOriginal(text); setNotice("Saved with a .bak backup. Restart the session to load the updated context."); } catch (e: any) { setFailure(e.message); } finally { setBusy(false); }
  }
  return <section className="settings-stack"><Notice error={error || failure} text={notice} /><SkeletonReveal loading={loading} skeleton={<PanelSkeleton panel="context-files"/>} label="Loading context files"><div className="settings-card settings-card-stack">
    <div className="flex flex-wrap items-center gap-3"><Select value={id} onValueChange={setId}><SelectTrigger className="w-full max-w-sm" aria-label="Context or prompt file"><SelectValue placeholder="Choose a context file" /></SelectTrigger><SelectContent>{data?.files?.map((f: any) => <SelectItem key={f.id} value={f.id}>{f.scope === "user" ? "User" : "Project"} · {f.name}{f.exists ? "" : " (create)"}</SelectItem>)}</SelectContent></Select><span className="text-xs text-muted-foreground">{text !== original ? "Unsaved changes" : "Saved"}</span></div>
    <SkeletonReveal loading={fileLoading} skeleton={<PanelSkeleton panel="context-files"/>} label="Reading context file"><Textarea aria-label="Context file content" value={text} onChange={e => setText(e.target.value)} rows={16} spellCheck={false} className="min-h-80 resize-y font-mono text-[12px] leading-relaxed" /></SkeletonReveal>
    <div className="flex gap-2"><Button disabled={busy || fileLoading || !id || text === original} onClick={save}>{busy ? "Saving…" : "Save file"}</Button><Button variant="outline" onClick={onRestart}>Restart session</Button></div>
    <p className="text-xs leading-relaxed text-muted-foreground">Pi discovers these user and project files (AGENTS.md, CLAUDE.md) and prompt templates according to your context settings.</p>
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
