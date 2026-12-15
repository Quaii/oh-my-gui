import { useState } from "react";
import { tr } from "@/lib/language";
import { post } from "@/lib/api";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { objectiveCriteria, changeCriterion } from "../../../../shared/activity";
import type { NotebookEntry, NotebookSnapshot } from "../../../../shared/activity";

const labels = { active: "Active", paused: "Paused", done: "Completed", saved: "Saved", pinned: "Pinned" };
const statuses = { objective: ["active","paused","done"], memory: ["saved","pinned"] } as const;

export function ProjectNotebook({chatKey,sessionId}:{chatKey:string;sessionId:string}) {
  const [snapshot,setSnapshot] = useState<NotebookSnapshot>();
  const [draft,setDraft] = useState<NotebookEntry>();
  const [confirm,setConfirm] = useState(false);
  const [query,setQuery] = useState("");
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const project = snapshot?.project;
  function edit(entry?: NotebookEntry) {
    setDraft(entry);
    setConfirm(false);
    setMessage("");
  }
  async function load(action: "read" | "save" | "delete" = "read") {
    if (busy) return;
    if (action === "delete" && !confirm) { setConfirm(true); return; }
    setBusy(true);
    setMessage("");
    try {
      const result = await post<NotebookSnapshot>("/api/notebook", {
        key:chatKey, sessionId, action, projectId:project?.id, ...(action === "read" ? {} : draft)
      });
      setSnapshot(result);
      edit();
      if (action !== "read") {
        setQuery("");
        setMessage(tr(action === "save" ? "Saved on this device." : "Entry removed."));
      }
    } catch (e) {setMessage((e as Error).message);}
    finally {setBusy(false);}
  }
  function attach(item: NotebookEntry) {
    const event = new CustomEvent("omp:composer-context",{cancelable:true, detail:{
      chatKey, text:[item.title,item.content].filter(Boolean).join("\n\n"),
      label:tr(item.kind === "memory" ? "Project memory" : "Objective") + " · " + item.title
    }});
    setMessage(tr(!window.dispatchEvent(event) ? "Attached to draft." : "Check the attachment limit or finish editing first."));
  }
  function list(kind: NotebookEntry["kind"]) {
    if (!snapshot) return null;
    const goal = kind === "objective";
    const title = goal ? tr("Chat objectives") : tr("Project memory");
    if (goal ? !snapshot.objectivesEnabled : !project) return <p className="text-xs text-muted-foreground">
      {tr(goal ? "Save a parent chat to track objectives." : "Open a trusted project to use shared memory.")}
    </p>;
    const editable = goal || project?.editable;
    const entries = snapshot.entries.filter(item => item.kind === kind &&
      (item.title + " " + item.content).toLowerCase().includes(query.trim().toLowerCase()));
    return <section className="grid min-w-0 gap-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="truncate font-medium">{title} · {goal ? entries.length : project?.name}</h4>
        {editable && <Button size="sm" variant="outline" disabled={busy || !!draft} onClick={() =>
          edit({kind,id:"",revision:0,updated:0,title:"",content:"",status:statuses[kind][0]})}>
          {tr(goal ? "New objective" : "New memory")}
        </Button>}
      </div>
      {draft?.kind === kind ? <div className="grid gap-2 rounded-xl bg-background p-3">
        <Input aria-label={tr("Title")} maxLength={120} value={draft.title} disabled={busy}
          placeholder={tr(goal ? "What are you working toward?" : "Title")}
          onChange={e => edit({...draft,title:e.target.value})}/>
        <Textarea id={goal ? "objective-details" : undefined} value={draft.content} maxLength={16000} rows={5} disabled={busy}
          aria-label={tr("Details")} placeholder={tr(goal ? "Success criteria, progress and next steps…" : "What should you remember across project chats?")}
          onChange={e => edit({...draft,content:e.target.value})}/>
        {goal && <div className="grid gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{tr("Use one - [ ] line per completion criterion.")}</span>
            <Button size="sm" variant="outline" disabled={busy || draft.content.length > 15965}
              onClick={() => {
                edit({...draft, content: draft.content.trimEnd() + (draft.content.trim() ? "\n" : "") + "- [ ] ", status: draft.status === "done" ? "active" : draft.status});
                requestAnimationFrame(() => {
                  const input = document.getElementById("objective-details") as HTMLTextAreaElement | null;
                  if (input) { input.focus(); input.setSelectionRange(input.value.length,input.value.length); }
                });
              }}>
              {tr("Add criterion")}
            </Button>
          </div>
          {objectiveCriteria(draft.content).map(item => <label key={item.line} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={item.done} disabled={busy} onChange={event =>
              edit({...draft,content:changeCriterion(draft.content,item.line,event.target.checked),status:draft.status === "done" ? "active" : draft.status})}/>
            <span className="break-words">{item.label}</span>
          </label>)}
        </div>}
        <Select value={draft.status} disabled={busy} onValueChange={status => edit({...draft,status:status as NotebookEntry["status"]})}>
          <SelectTrigger aria-label={tr("Status")}><SelectValue/></SelectTrigger>
          <SelectContent>{statuses[kind].map(value => <SelectItem key={value} value={value}>{tr(labels[value])}</SelectItem>)}</SelectContent>
        </Select>
        <div className="flex flex-wrap gap-2">
          {draft.id && <Button size="sm" variant="ghost" disabled={busy} onClick={() => load("delete")}>
            {tr(confirm ? "Confirm deletion" : "Delete")}
          </Button>}
          <Button size="sm" className="ml-auto" variant="ghost" disabled={busy} onClick={() => edit()}>{tr("Cancel")}</Button>
          <Button size="sm" disabled={busy || !draft.title.trim() || (!goal && !draft.content.trim())} onClick={() => load("save")}>{tr("Save")}</Button>
        </div>
      </div> : <div className="max-h-64 space-y-2 overflow-auto">
        {!entries.length && <p className="text-xs text-muted-foreground">{tr(query ? "No matches." : goal ? "Track progress manually in this chat." : "Save reusable notes for this project.")}</p>}
        {entries.map(item => <details className="rounded-lg bg-background p-2" key={item.id}>
          <summary className="cursor-pointer break-words"><span className="mr-2 text-xs text-muted-foreground">{tr(labels[item.status])}</span>{item.title}</summary>
          {item.content && <p className="my-2 select-text whitespace-pre-wrap break-words">{item.content}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <time className="mr-auto text-xs text-muted-foreground">{new Date(item.updated).toLocaleDateString()}</time>
            {editable && <Button size="sm" variant="ghost" disabled={busy || !!draft} onClick={() => edit(item)}>{tr("Edit")}</Button>}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => attach(item)}>{tr("Attach to draft")}</Button>
          </div>
        </details>)}
      </div>}
    </section>;
  }
  return <details className="rounded-xl bg-secondary p-3 text-sm"
    onToggle={e => { if (e.currentTarget.open && !draft) void load(); }}>
    <summary className="cursor-pointer font-medium">{tr("Objectives, project memory & hooks")}</summary>
    <div className="mt-3 grid min-w-0 gap-3">
      <p className="text-xs text-muted-foreground">{tr("Objectives belong to this chat. Memory is shared across this project on this device. Pi only receives entries you attach and send.")}</p>
      <Input type="search" aria-label={tr("Search entries")} placeholder={tr("Search objectives and memory…")} disabled={!!draft} value={query} onChange={e => setQuery(e.target.value)}/>
      {list("objective")}
      {list("memory")}
      <p role="status" className="text-xs text-muted-foreground">{busy ? tr("Working…") : message}</p>
      <div className="flex items-center justify-between">
        <h4 className="font-medium">{tr("Registered Pi hooks")}</h4>
        <Button size="sm" variant="ghost" disabled={busy || !!draft} onClick={() => load()}>{tr("Refresh")}</Button>
      </div>
      <div className="max-h-52 space-y-2 overflow-auto text-xs">
        {snapshot?.hooks.map(({source, events}) => <details className="rounded-lg bg-background p-2" key={source}>
          <summary className="cursor-pointer break-all">{source} · {events.length}</summary>
          <div className="mt-2 flex flex-wrap gap-1">{events.map(event => <code key={event} className="rounded bg-secondary px-1.5 py-1">{event}</code>)}</div>
        </details>)}
        {snapshot && !snapshot.hooks.length && tr("No event handlers registered.")}
      </div>
    </div>
  </details>;
}
