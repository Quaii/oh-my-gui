import { tr, localMessage } from "@/lib/language";
import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { useEffect, useState } from "react";
import type { RoutingConfig } from "../../../../shared/control";
import { Canvas, CanvasNode, CanvasNodeHeader, CanvasNodeTitle, CanvasNodeDescription, CanvasNodeContent, CanvasEdge, CanvasConnection, CanvasControls } from "@/components/ui/canvas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { ThinkingPicker } from "./ModelsPanel";
import { ModelPicker, Notice, useRemote } from "./ManagementShared";
import { post, put } from "@/lib/api";

export default function RoutingPanel({ chatKey }: { chatKey: string | null }) {
  const control = useRemote<{routing: RoutingConfig; routingVersion: string}>("/api/control", true);
  const catalog = useRemote(chatKey ? `/api/models?key=${encodeURIComponent(chatKey)}` : null);
  const [routing, setRouting] = useState<RoutingConfig | null>(null);
  const [routingVersion, setRoutingVersion] = useState("");
  const [error, setError] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  const [test, setTest] = useState("");
  useEffect(() => {
    if (!control.data) return;
    setRouting(structuredClone(control.data.routing));
    setRoutingVersion(control.data.routingVersion);
  }, [control.data]);
  const update = (change: Partial<RoutingConfig>) => { setRouting(r => r ? { ...r, ...change } : r); setNote(""); };
  const position = (id: string, point: {x: number; y: number}) => setRouting(r => r ? { ...r, positions: { ...r.positions, [id]: point } } : r);
  async function save() {
    if (!routing || !routingVersion || busy || control.loading) return;
    setBusy(true); setError(""); setNote("");
    try {
      const result = await put<{routingVersion: string}>("/api/control", { routing, routingVersion });
      // Keep any local edits made during the request; only advance their saved baseline.
      setRoutingVersion(result.routingVersion);
      setNote("Routing saved. It applies to the next idle-session prompt.");
    } catch (e: any) {
      setError(e.message);
    } finally { setBusy(false); }
  }
  return <div className="settings-stack"><p className="text-sm leading-relaxed text-muted-foreground">{tr("Classify each new request, then send it to a model. This is a web-host workflow using Pi’s native model selection. Queued messages keep the current model.")}</p>{!chatKey && <p className="settings-status">{tr("Open a chat to choose routing models.")}</p>}<Notice error={error || control.error || catalog.error} text={note} retry={error ? undefined : () => { if (control.error) control.refresh(); if (catalog.error) catalog.refresh(); }}/><SkeletonReveal loading={control.loading || (!!chatKey && catalog.loading) || (!!control.data && !routing)} skeleton={<PanelSkeleton panel="routing"/>} label={tr("Loading routing editor")}>{routing && <div className="settings-stack">
    <div className="settings-card flex items-center justify-between gap-4"><div><p className="text-sm font-medium">{tr("Enable classifier routing")}</p><p className="mt-1 text-xs text-muted-foreground">{tr("Each classification makes a separate model request and contributes to usage.")}</p></div><Switch checked={routing.enabled} onCheckedChange={enabled => update({enabled})} aria-label={tr("Enable classifier routing")} /></div>
    <Canvas className="routing-board settings-card settings-card-flush h-[570px] min-h-[400px]" onConnect={({source,target}) => { if (!routing.branches.some(b => b.id === source) || !routing.targets.some(t => t.id === target)) return; update({branches:routing.branches.map(b=>b.id===source?{...b,target}:b)}); }}>
      <CanvasNode id="classifier" position={routing.positions?.classifier || {x:0,y:204}} onPositionChange={p=>position("classifier",p)} handles={{source:false,target:false}} className="w-[240px] gap-0 py-0"><CanvasNodeHeader><CanvasNodeTitle>{tr("Request classifier")}</CanvasNodeTitle><CanvasNodeDescription>{tr("Prompt → route ID")}</CanvasNodeDescription></CanvasNodeHeader><CanvasNodeContent><ModelPicker models={catalog.data?.models || []} {...routing.classifier} label={tr("Canvas classifier model")} onChange={(provider,modelId)=>update({classifier:{...routing.classifier,provider,modelId}})}/></CanvasNodeContent></CanvasNode>
      {routing.branches.map((b,i)=><CanvasNode key={b.id} id={b.id} position={routing.positions?.[b.id] || {x:296,y:i*184+46}} onPositionChange={p=>position(b.id,p)} handles={{source:true,target:false}} className="w-[180px] gap-0 py-0"><CanvasNodeHeader><CanvasNodeTitle>{b.label}</CanvasNodeTitle><CanvasNodeDescription>{tr("Route:")} {b.id}</CanvasNodeDescription></CanvasNodeHeader></CanvasNode>)}
      {routing.targets.map((t,i)=><CanvasNode key={t.id} id={t.id} position={routing.positions?.[t.id] || {x:532,y:i*184}} onPositionChange={p=>position(t.id,p)} handles={{source:false,target:true}} className="w-[280px] gap-0 py-0"><CanvasNodeHeader><CanvasNodeTitle>{t.modelId || `Model ${i+1}`}</CanvasNodeTitle><CanvasNodeDescription>{t.provider || tr("Not configured")}</CanvasNodeDescription></CanvasNodeHeader><CanvasNodeContent><div className="grid min-w-0 gap-1"><ModelPicker models={catalog.data?.models || []} {...t} label={`Canvas model ${i+1}`} onChange={(provider,modelId)=>update({targets:routing.targets.map(x=>x.id===t.id?{...x,provider,modelId}:x)})}/><ThinkingPicker value={t.thinking || "inherit"} label={`Canvas model ${i+1} thinking`} onChange={thinking=>update({targets:routing.targets.map(x=>x.id===t.id?{...x,thinking}:x)})}/></div></CanvasNodeContent></CanvasNode>)}
      {routing.branches.map(b=><CanvasEdge key={`class-${b.id}`} source="classifier" target={b.id} />)}{routing.branches.filter(b=>b.target).map(b=><CanvasEdge key={b.id} source={b.id} target={b.target} />)}<CanvasConnection /><CanvasControls />
    </Canvas>
    <p className="text-xs text-muted-foreground">{tr("Drag nodes, pan the board, or draw from a route’s output to a model’s input. Keyboard controls are available when the canvas is focused.")}</p>
    <section className="settings-card settings-card-stack"><h2 className="settings-heading-title">{tr("Classifier")}</h2><ModelPicker models={catalog.data?.models || []} {...routing.classifier} label={tr("Classifier model")} onChange={(provider,modelId)=>update({classifier:{...routing.classifier,provider,modelId}})} /><label className="grid gap-3 text-sm">{tr("Classification prompt")}<Textarea rows={4} value={routing.classifier.prompt} onChange={e=>update({classifier:{...routing.classifier,prompt:e.target.value}})} /></label><p className="text-xs text-muted-foreground">{tr("The host appends the valid route IDs and requires a JSON route response. Classifier tools and extensions are disabled.")}</p></section>
    <div className="settings-card-stack">{routing.targets.map((t,i)=><section key={t.id} className="settings-card settings-card-stack"><h2 className="settings-heading-title">{tr("Model")} {i+1}</h2><ModelPicker models={catalog.data?.models || []} {...t} label={`Routing model ${i+1}`} onChange={(provider,modelId)=>update({targets:routing.targets.map(x=>x.id===t.id?{...x,provider,modelId}:x)})} /><ThinkingPicker value={t.thinking || "inherit"} label={`Routing model ${i+1} thinking`} onChange={thinking=>update({targets:routing.targets.map(x=>x.id===t.id?{...x,thinking}:x)})} /></section>)}</div>
    <div className="flex flex-wrap gap-3"><Button disabled={busy || control.loading || !routingVersion} onClick={save}>{busy?tr("Working…"):tr("Save routing")}</Button>{error && <Button variant="outline" disabled={busy || control.loading} onClick={() => {setError("");setNote("");control.refresh();}}>{tr("Discard routing draft and reload")}</Button>}<Button variant="outline" disabled={routing.targets.length>=12} onClick={()=>{const id=`target-${Date.now()}`; update({targets:[...routing.targets,{id,provider:"",modelId:""}]});}}>{tr("Add model node")}</Button><Button variant="outline" disabled={routing.branches.length>=12} onClick={()=>{const id=`route-${Date.now()}`;update({branches:[...routing.branches,{id,label:`Route ${routing.branches.length+1}`,target:routing.targets[0]?.id || ""}]});}}>{tr("Add route")}</Button></div>
    <section className="settings-card settings-card-stack"><h2 className="settings-heading-title">{tr("Route conditions")}</h2>{routing.branches.map(b=><div key={b.id} className="flex items-center gap-3"><code className="w-14 shrink-0 break-words sm:w-20 text-xs text-muted-foreground">{b.id}</code><Input aria-label={`Label for ${b.id}`} value={b.label} onChange={e=>update({branches:routing.branches.map(x=>x.id===b.id?{...x,label:e.target.value}:x)})} /><Button variant="ghost" size="sm" disabled={routing.branches.length<=1} onClick={()=>update({branches:routing.branches.filter(x=>x.id!==b.id)})}>{tr("Remove")}</Button></div>)}</section>
    <section className="settings-card settings-card-stack"><h2 className="settings-heading-title">{tr("Automation")}</h2>
      <div className="flex items-center justify-between gap-4"><div><p className="text-sm font-medium">{tr("Classify every request")}</p><p className="mt-1 text-xs text-muted-foreground">{tr("Off classifies only the first prompt of a session; later prompts keep the selected model.")}</p></div><Switch checked={routing.classifyEachMessage !== false} onCheckedChange={v => update({ classifyEachMessage: v })} aria-label={tr("Classify every request")} /></div>
      {([["fallback", "Classifier fallback", "Used when classification fails. Without it, a failed classification fails the prompt."], ["afterEdit", "After an edit", "Switch to this model after a successful edit or write tool call."], ["retryOn", "On provider retry", "Switch to this model when an automatic provider retry starts."]] as const).map(([field, label, description]) => {
        const target = routing[field];
        return <div key={field} className="space-y-2 rounded-xl border border-border p-4"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-medium">{localMessage(label)}</p><p className="mt-1 text-xs text-muted-foreground">{localMessage(description)}</p></div>{target && <Button variant="ghost" size="sm" onClick={() => update({ [field]: null })}>{tr("Clear")}</Button>}</div><ModelPicker models={catalog.data?.models || []} provider={target?.provider || ""} modelId={target?.modelId || ""} label={`${label} model`} onChange={(provider, modelId) => update({ [field]: { id: field, provider, modelId, thinking: target?.thinking || "inherit" } })} /><ThinkingPicker value={target?.thinking || "inherit"} label={`${label} thinking`} onChange={thinking => update({ [field]: { id: field, provider: target?.provider || "", modelId: target?.modelId || "", thinking } })} /></div>;
      })}
    </section>
    <section className="settings-card settings-card-stack"><h2 className="settings-heading-title">{tr("Test a request")}</h2><Textarea value={test} onChange={e=>setTest(e.target.value)} placeholder={tr("A request to classify without sending it to the chat…")} /><Button variant="outline" disabled={busy || !test.trim()} onClick={async()=>{setBusy(true);setError("");try{const r=await post("/api/routing/preview",{key:chatKey,routing,message:test});setNote(`Route: ${r.branch.label} → ${r.target.provider}/${r.target.modelId} (${(r.durationMs/1000).toFixed(1)}s)`);}catch(e:any){setError(e.message);}finally{setBusy(false);}}}>{tr("Classify only")}</Button></section>
  </div>}</SkeletonReveal></div>;
}
