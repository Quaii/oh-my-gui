import { useEffect, useRef, useState } from "react";
import { AlarmClock, Bell, ChevronRight, Copy, Pause, Trash2 } from "lucide-react";
import { tr } from "@/lib/language";
import { get, post } from "@/lib/api";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Switch } from "./ui/switch";
import { scheduledSteps } from "../../../shared/activity";
import { StepEditor, WorkflowLibrary } from "./WorkflowLibrary";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { sidebarProjectForSession } from "@/lib/sessionmeta";
import type { BoardObjective, ActivityLog, Schedule } from "../../../shared/activity";
import type { SessionSummary } from "../../../server/src/sessions";

const endpoint = "/api/activity";
const events = { "turn-complete": "Turn finished", "turn-failed": "Turn failed", permission: "Approval requested", question: "Question asked" };
const states = { scheduled: "Scheduled", sent: "Submitted", review: "Review needed", paused: "Paused", starting: "Check chat before retrying" };
const frequencies = ["Once", "Daily", "Weekly"];

function needsConsent(s: Schedule) {
  return !!s.requested && !s.automatic && s.state === "scheduled";
}

export function ScheduleTask({ chatKey, sessionId, provider, model }: {
  chatKey: string; sessionId: string; provider?: string; model?: string;
}) {
  const [tasks,setTasks] = useState<Schedule[]>([]);
  const [editing,setEditing] = useState<Schedule>();
  function edit(item?: Schedule) {
    setEditing(item);
    setSteps(item ? scheduledSteps(item) : []);
    setTask(item?.prompt ?? "");
    const date = item && new Date(item.at);
    setWhen(date && item && item.at > Date.now()
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16) : "");
    setRepeat(String(item?.every ?? 0));
    setAutomatic(false);
    setMessage("");
  }
  async function refresh() {
    setBusy(true);
    try { setTasks((await get<ActivityLog>(endpoint)).schedules.filter(s => s.session === sessionId)); }
    catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }
  const [steps, setSteps] = useState<string[]>([]);
  const [task, setTask] = useState("");
  const [when, setWhen] = useState("");
  const [repeat, setRepeat] = useState("0");
  const [automatic, setAutomatic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function schedule() {
    setBusy(true);
    setMessage("");
    try {
      const log = await post<ActivityLog>(endpoint, { action: editing ? "edit" : "add",
        id: editing?.id, revision: editing?.revision, model, provider, key: chatKey, session: sessionId, prompt: task, steps,
        automatic, every: Number(repeat), at: new Date(when).getTime() });
      setTasks(log.schedules.filter(s => s.session === sessionId));
      edit();
      setMessage(tr("Scheduled. Manage tasks in Home → Activity."));
    } catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }
  return <details className="rounded-xl bg-secondary p-3 text-sm"
    onToggle={e => { if (e.currentTarget.open && !busy) void refresh(); }}>
    <summary className="cursor-pointer font-medium">{tr("Schedule a task")}</summary>
    <div className="mt-3 grid gap-3">
      {!!tasks.length && <div className="max-h-44 overflow-auto rounded-lg bg-background p-1">
        {tasks.map(s => <button key={s.id} disabled={busy || !!editing || s.state === "starting" || !!task || !!when}
          className="flex w-full items-center gap-2 rounded-lg p-2 text-left enabled:hover:bg-secondary"
          onClick={() => edit(s)}>
          <span className="min-w-0 flex-1"><span className="block truncate">{s.prompt}</span>
            <small className="text-muted-foreground">{new Date(s.at).toLocaleString()} · {tr(needsConsent(s) ? "Authorization needed" : s.state === "starting" && s.automatic ? "Running workflow" : states[s.state])}</small>
          </span>
          {s.state !== "starting" && <span className="text-xs">{tr("Edit")}</span>}
        </button>)}
      </div>}
      {!editing && (task || when) && tasks.length > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit()}>{tr("Clear draft")}</Button>}
      {editing && <div className="flex items-center justify-between gap-2">
        <strong>{tr("Edit task")}</strong>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit()}>{tr("Cancel")}</Button>
      </div>}
      {editing?.requested === 1 && <p className="break-all text-xs text-muted-foreground">
        {tr("Previously scheduled with")} {editing.provider}/{editing.model}. {tr("Authorize again below or save as a one-time reminder.")}
      </p>}
      <div className="flex justify-end">
        <WorkflowLibrary target="task" disabled={busy || !!steps.length} text={task} onInsert={(value, extra) => {
          setSteps(extra ?? []);
          setTask(value);
          setAutomatic(false);
          setMessage("");
        }}/>
      </div>
      <StepEditor steps={[task,...steps]} disabled={busy} change={([first,...next]) => {
        setTask(first); setSteps(next); setAutomatic(false);
      }}/>
      <div className="flex flex-wrap gap-2">
        <Input type="datetime-local" value={when} aria-label={tr("Local time")} className="min-w-48 flex-1"
          onChange={e => setWhen(e.target.value)} disabled={busy}/>
        <Select value={automatic ? repeat : "0"} onValueChange={setRepeat} disabled={busy || !automatic}>
          <SelectTrigger aria-label={tr("Repeat")}><SelectValue/></SelectTrigger>
          <SelectContent>{["0","1","7"].map((n,i) => <SelectItem key={n} value={n}>{tr(frequencies[i])}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <label className="flex items-center justify-between gap-3">{tr("Run automatically in a read-only subagent")}
        <Switch checked={automatic} onCheckedChange={setAutomatic} disabled={busy || !model || !provider}/></label>
      {automatic && <p className="break-all text-xs">{provider}/{model}</p>}
      <p className="text-xs leading-relaxed text-muted-foreground">{tr(automatic
        ? "Uses this model and may incur costs. Requires the same trusted chat to stay loaded and idle. Missed runs, restarts or changes require review. The agent shares project files."
        : "Adds a reminder in Home → Activity. Nothing is sent. Task text is saved locally.")}</p>
      <div className="flex items-center justify-between gap-2">
        <span role="status" className="text-xs">{message}</span>
        <Button size="sm" onClick={schedule} disabled={busy || !task.trim() || !when || steps.some(v => !v.trim())}>
          <AlarmClock/>{tr(automatic ? "Authorize run" : "Save reminder")}
        </Button>
      </div>
    </div>
  </details>;
}

type Project = { id: string; path: string; name: string };
export function ActivityCenter({projects, sessions, onSession}: {projects: Project[]; sessions: SessionSummary[]; onSession: (s:SessionSummary) => void}) {
  const [log, setLog] = useState<ActivityLog>();
  const [error,setError] = useState("");
  const [open,setOpen] = useState(false);
  const [confirm,setConfirm] = useState("");
  const [busy,setBusy] = useState(false);
  const [copied,setCopied] = useState("");
  const [board, setBoard] = useState<BoardObjective[]>();
  const [project, setProject] = useState("all");
  const [query, setQuery] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  async function loadBoard(goal?: BoardObjective, patch?: Record<string,unknown>) {
    if (busy) return;
    setBusy(true); setError(""); setConfirm("");
    try {
      const result = await post<{items: BoardObjective[]}>(endpoint, goal
        ? {action:"objective", id:goal.id, session:goal.session, revision:goal.revision, ...patch}
        : {action:"board"});
      setBoard(result.items);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const version = useRef(0);
  useEffect(() => {
    let cancelled = false;
    async function read() {
      if (busy || document.hidden) return;
      const request = ++version.current;
      try {
        const result = await get<ActivityLog>(endpoint);
        if (!cancelled && request === version.current) setLog(result);
      } catch (e) { if (!cancelled) setError((e as Error).message); }
    }
    void read();
    const timer = window.setInterval(read, open ? 5000 : 30000);
    return () => { cancelled = true; clearInterval(timer); };
  },[open,busy]);
  async function update(action: string,id?:string) {
    setError("");
    if ((action === "remove" || action === "clear") && confirm !== (id || action)) {
      setConfirm(id || action); return;
    }
    setBusy(true); setConfirm(""); ++version.current;
    try { setLog(await post<ActivityLog>(endpoint,{ action, id, revision: log?.schedules.find(s => s.id === id)?.revision })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const due = log?.schedules.filter(s => needsConsent(s) || s.state === "review" || (s.state === "starting" && !s.automatic)).length || 0;
  const byId = new Map(sessions.map(s => [s.id,s]));
  const show = (s:SessionSummary) => {setOpen(false); onSession(s);};
  const folders = new Map<string, Project | undefined>();
  const projectFor = (id: string) => {
    const chat = byId.get(id);
    if (chat && !folders.has(id)) folders.set(id,sidebarProjectForSession(chat, projects));
    return folders.get(id);
  };
  const matches = (id: string, text: string) => {
    const folder = projectFor(id);
    return (project === "all" || project === folder?.id || (!folder && project === "other")) &&
      [text,folder?.name,byId.get(id)?.name].join(" ").toLowerCase().includes(query.trim().toLowerCase());
  };
  const schedules = log?.schedules.filter(s => matches(s.session,[s.prompt,...scheduledSteps(s)].join(" ")) &&
    (!attentionOnly || needsConsent(s) || s.state === "review" || (s.state === "starting" && !s.automatic)));
  return <Dialog open={open} onOpenChange={v => {
    setOpen(v); setConfirm(""); setError(""); setBoard(undefined); setQuery(""); setProject("all"); setAttentionOnly(false);
  }}>
    <DialogTrigger asChild><Button variant="secondary"><Bell/>{tr("Activity")}{due > 0 && " · " + due}</Button></DialogTrigger>
    <DialogContent className={board ? "sm:max-w-4xl" : "sm:max-w-xl"}>
      <DialogHeader>
        <DialogTitle>{tr("Activity")}</DialogTitle>
        <DialogDescription>{tr("Objectives, scheduled tasks and recent events from saved chats on this device.")}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Input type="search" className="min-w-36 flex-1" value={query} onChange={event => setQuery(event.target.value)}
          aria-label={tr("Find tasks")} placeholder={tr("Find tasks…")}/>
        <Select value={project} onValueChange={setProject}>
          <SelectTrigger aria-label={tr("Project")} className="max-w-52 truncate"><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tr("All projects")}</SelectItem>
            {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            <SelectItem value="other">{tr("Other chats")}</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="secondary" disabled={busy} onClick={() => board ? setBoard(undefined) : void loadBoard()}>
          {tr(board ? "Overview" : "Task board")}
        </Button>
      </div>
      {board && <section className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{tr("Task board")}</h3>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => loadBoard()}>{tr("Refresh")}</Button>
        </div>
        {!board.length && <p className="text-sm text-muted-foreground">{tr("Create an objective in a saved chat to track it here.")}</p>}
        <div className="grid gap-3 md:grid-cols-3">
          {(["active","paused","done"] as const).map(status => {
            const goals = board.filter(goal => goal.status === status && matches(goal.session, goal.title));
            return <div key={status} className="min-w-0 rounded-xl bg-secondary p-2">
              <h4 className="p-2 text-sm font-medium">{tr(status === "done" ? "Done" : status === "active" ? "Active" : "Paused")} · {goals.length}</h4>
              <div className="grid max-h-80 gap-2 overflow-auto">
                {goals.map(goal => {
                  const chat = byId.get(goal.session);
                  const pending = goal.criteria.filter(item => !item.done).length;
                  return <article key={goal.id} className="grid min-w-0 gap-2 rounded-lg bg-background p-3 text-sm">
                    <button className="grid min-w-0 gap-1 text-left enabled:hover:underline" disabled={!chat || busy} onClick={() => chat && show(chat)}>
                      <span className="truncate text-xs text-muted-foreground">{projectFor(goal.session)?.name ?? chat?.cwd ?? tr("Chat unavailable")}</span>
                      <strong className="break-words">{goal.title}</strong>
                    </button>
                    {!!goal.criteria.length && <details>
                      <summary className="cursor-pointer text-xs text-muted-foreground">{tr("Criteria")} · {goal.criteria.length-pending}/{goal.criteria.length}</summary>
                      {goal.criteria.map(item => <label key={item.line} className="mt-2 flex items-start gap-2">
                        <input type="checkbox" className="mt-1" disabled={busy} checked={item.done}
                          onChange={event => loadBoard(goal,{line:item.line,done:event.target.checked})}/>
                        <span className="min-w-0 break-words">{item.label}</span>
                      </label>)}
                    </details>}
                    <Select value={goal.status} disabled={busy} onValueChange={status => loadBoard(goal,{status})}>
                      <SelectTrigger className="h-8 text-xs" aria-label={tr("Status")}><SelectValue/></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">{tr("Active")}</SelectItem>
                        <SelectItem value="paused">{tr("Paused")}</SelectItem>
                        <SelectItem value="done" disabled={pending > 0}>{tr("Done")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </article>;
                })}
              </div>
            </div>;
          })}
        </div>
      </section>}
      {!board && !!log?.objectives.length && <section className="grid gap-2">
        <h3 className="text-sm font-medium">{tr("Recent open objectives")}</h3>
        <div className="max-h-44 overflow-auto">
          {log.objectives.filter(goal => matches(goal.session, goal.title)).map(goal => {
            const chat = byId.get(goal.session);
            return <button key={goal.id} disabled={!chat} onClick={() => chat && show(chat)}
              className="flex w-full items-center gap-2 rounded-xl p-2 text-left text-sm enabled:hover:bg-secondary disabled:opacity-70">
              <span className="min-w-0 flex-1"><span className="block truncate">{goal.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{chat ? chat.name || chat.preview || chat.cwd : tr("Chat unavailable")}</span>
              </span>
              <span className="text-xs text-muted-foreground">{tr(goal.status === "active" ? "Active" : "Paused")}</span>
              {chat && <ChevronRight className="size-4"/>}
            </button>;
          })}
        </div>
      </section>}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{tr("Scheduled tasks")}</h3>
        <Button variant={attentionOnly ? "secondary" : "ghost"} size="sm" aria-pressed={attentionOnly}
          onClick={() => setAttentionOnly(!attentionOnly)}>{tr("Needs review")} · {due}</Button>
        <WorkflowLibrary/>
      </div>
      {!log?.schedules.length && <p className="text-sm text-muted-foreground">{tr("Use the conversation menu in a saved project chat to schedule a task.")}</p>}
      {!!log?.schedules.length && !schedules?.length && <p className="text-sm text-muted-foreground">{tr("No matching schedules.")}</p>}
      {schedules?.map(s => {
        const runs = log?.runs?.filter(run => run.id === s.id) ?? [];
        const parent = byId.get(s.session), child = s.child && byId.get(s.child);
        return <article key={s.id} className="grid min-w-0 gap-2 rounded-xl bg-secondary p-3 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <strong>{tr(needsConsent(s) ? "Authorization needed" : s.state === "starting" && s.automatic ? "Running workflow" : states[s.state])}</strong>
            <time className="text-xs text-muted-foreground">{new Date(s.at).toLocaleString()}</time>
          </div>
          <div className="max-h-36 select-text overflow-auto whitespace-pre-wrap break-words">
            {[s.prompt,...scheduledSteps(s)].map((value,i) => <p key={i} className="mb-1 last:mb-0">
              {s.steps && <strong>{i+1}. </strong>}{value}
            </p>)}
          </div>
          {s.steps && s.state === "starting" && s.automatic && <div className="flex flex-wrap items-center justify-between gap-2">
            <small>{tr("Step")} {(s.step ?? 0)+1} / {1+scheduledSteps(s).length} · {tr("Stop the active run in Subagents.")}</small>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => update("pause",s.id)}>{tr("Stop remaining steps")}</Button>
          </div>}
          <small className="truncate text-muted-foreground">{s.requested ? tr(frequencies[s.every === 7 ? 2 : s.every]) + " · " + s.model : tr("Manual review")} · {parent?.name || parent?.cwd}</small>
          {!!runs.length && <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">{tr("Run history")} · {runs.length}</summary>
            <div className="max-h-36 overflow-auto">
              {runs.map((run,i) => {
                const child = run.child && byId.get(run.child);
                return <button key={i} className="flex w-full items-center justify-between gap-2 py-1 text-left text-xs enabled:hover:underline"
                  disabled={!child} onClick={() => child && show(child)}>
                  <time>{new Date(run.at).toLocaleString()}</time>
                  {tr(run.outcome === "completed" ? "Completed" : run.outcome === "submitted" ? "Submitted" : run.outcome === "review" ? "Review needed" : "Reminder")}
                  {child && <ChevronRight className="size-3"/>}
                </button>;
              })}
            </div>
          </details>}
          {parent && <small className="text-muted-foreground">{tr("Edit or authorize in the chat menu under Schedule a task.")}</small>}
          <div className="flex flex-wrap items-center gap-1">
            {parent && <Button variant="ghost" size="sm" onClick={() => show(parent)}>{tr("Open chat")}</Button>}
            {child && <Button variant="outline" size="sm" onClick={() => show(child)}>{tr("Open run")}</Button>}
            <Button size="sm" variant="ghost" onClick={async () => {
              try {await navigator.clipboard.writeText([s.prompt,...scheduledSteps(s)].join("\n\n")); setCopied(s.id);}
              catch {setError(tr("Clipboard unavailable. Select the task text to copy it."));}
            }}><Copy/>{tr(copied === s.id ? "Copied" : "Copy")}</Button>
            {s.state === "starting" && !s.automatic && <Button size="sm" disabled={busy} variant="outline" onClick={() => update("pause",s.id)}>{tr("Pause to review")}</Button>}
            {s.state === "scheduled" && <Button size="sm" disabled={busy} variant="ghost" onClick={() => update("pause",s.id)}><Pause/>{tr("Pause")}</Button>}
            {s.state === "paused" && <Button size="sm" disabled={busy} variant="ghost" onClick={() => update("resume",s.id)}>{tr("Resume as reminder")}</Button>}
            <Button size="sm" variant="ghost" disabled={busy} className="ml-auto" aria-label={tr("Remove task")} onClick={() => update("remove",s.id)}>
              <Trash2/>{confirm === s.id && tr("Remove task")}
            </Button>
          </div>
        </article>;
      })}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{tr("Notification history")}</h3>
        {!!log?.events.length && <Button size="sm" variant="ghost" disabled={busy} onClick={() => update("clear")}>{tr(confirm === "clear" ? "Confirm clear" : "Clear history")}</Button>}
      </div>
      <div className="max-h-72 overflow-auto">
        {!log?.events.length && <p className="text-sm text-muted-foreground">{tr("No recent events.")}</p>}
        {log?.events.map((event,i) => {
          const chat = byId.get(event.session);
          return <button key={i} disabled={!chat} onClick={() => chat && show(chat)}
            className="flex w-full items-center gap-2 rounded-xl p-2 text-left text-sm enabled:hover:bg-secondary disabled:opacity-70">
            <span className="min-w-0 flex-1"><span className="block">{tr(events[event.kind])}</span>
              <span className="block truncate text-xs text-muted-foreground">{chat ? chat.name || chat.preview || chat.cwd : tr("Chat unavailable")}</span>
            </span>
            <time className="text-xs text-muted-foreground">{new Date(event.at).toLocaleString()}</time>
            {chat && <ChevronRight className="size-4"/>}
          </button>;
        })}
      </div>
    </DialogContent>
  </Dialog>;
}
