import { useEffect, useRef, useState } from "react";
import { Bell, ChevronRight, Copy } from "lucide-react";
import { tr } from "@/lib/language";
import { get, post } from "@/lib/api";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { scheduledSteps } from "../../../shared/activity";
import type { ActivityLog } from "../../../shared/activity";
import type { SessionSummary } from "../../../server/src/sessions";

const endpoint = "/api/activity";
const events = { "turn-complete": "Turn finished", "turn-failed": "Turn failed", permission: "Approval requested", question: "Question asked" };
const outcomes = { completed: "Completed", submitted: "Submitted", review: "Review needed", reminder: "Reminder" };

export function ActivityCenter({sessions, onSession}: {sessions: SessionSummary[]; onSession: (s:SessionSummary) => void}) {
  const [log, setLog] = useState<ActivityLog>();
  const [error,setError] = useState("");
  const [open,setOpen] = useState(false);
  const [confirmClear,setConfirmClear] = useState(false);
  const [busy,setBusy] = useState(false);
  const [copied,setCopied] = useState("");
  const version = useRef(0);

  useEffect(() => {
    let cancelled = false;
    async function read() {
      if (!open || busy || document.hidden) return;
      const request = ++version.current;
      try {
        const result = await get<ActivityLog>(endpoint);
        if (!cancelled && request === version.current) setLog(result);
      } catch (e) {
        if (!cancelled && request === version.current) setError((e as Error).message);
      }
    }
    void read();
    const timer = open ? window.setInterval(read, 5000) : undefined;
    return () => { cancelled = true; if (timer !== undefined) clearInterval(timer); };
  },[open,busy]);

  async function clearHistory() {
    if (!confirmClear) { setConfirmClear(true); return; }
    setBusy(true); setConfirmClear(false); setError(""); ++version.current;
    try { setLog(await post<ActivityLog>(endpoint, { action: "clear" })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const byId = new Map(sessions.map(s => [s.id,s]));
  const show = (s:SessionSummary) => {setOpen(false); onSession(s);};

  return <Dialog open={open} onOpenChange={v => {setOpen(v); setConfirmClear(false); setError(""); setCopied("");}}>
    <DialogTrigger asChild><Button variant="secondary"><Bell/>{tr("Activity")}</Button></DialogTrigger>
    <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{tr("Activity")}</DialogTitle>
        <DialogDescription>{tr("Recent events from saved chats on this device.")}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{tr("Notification history")}</h3>
        {!!log?.events.length && <Button size="sm" variant="ghost" disabled={busy} onClick={clearHistory}>
          {tr(confirmClear ? "Confirm clear" : "Clear history")}
        </Button>}
      </div>
      <div className="max-h-72 overflow-auto">
        {!log && !error && <p role="status" className="text-sm text-muted-foreground">{tr("Loading…")}</p>}
        {log && !log.events.length && <p className="text-sm text-muted-foreground">{tr("No recent events.")}</p>}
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
      {!!log?.schedules.length && <details className="space-y-2 border-t pt-3">
        <summary className="cursor-pointer text-sm font-medium">{tr("Archived schedules")}</summary>
        <p className="text-xs text-muted-foreground">{tr("Scheduled workflows are retired. These records are for reference and will not run.")}</p>
        {log.schedules.map(s => {
          const runs = log.runs?.filter(run => run.id === s.id) ?? [];
          const parent = byId.get(s.session), child = s.child ? byId.get(s.child) : undefined;
          const prompt = [s.prompt, ...scheduledSteps(s)];
          return <article key={s.id} className="grid min-w-0 gap-2 rounded-xl bg-secondary p-3 text-sm">
            <time className="text-xs text-muted-foreground">{new Date(s.at).toLocaleString()}</time>
            <div className="max-h-36 select-text overflow-auto whitespace-pre-wrap break-words">
              {prompt.map((value,i) => <p key={i} className="mb-1 last:mb-0">{prompt.length > 1 && <strong>{i+1}. </strong>}{value}</p>)}
            </div>
            {!!runs.length && <details>
              <summary className="cursor-pointer text-xs text-muted-foreground">{tr("Run history")} · {runs.length}</summary>
              <div className="max-h-36 overflow-auto">
                {runs.map((run,i) => {
                  const chat = run.child ? byId.get(run.child) : undefined;
                  return <button key={i} className="flex w-full items-center justify-between gap-2 py-1 text-left text-xs enabled:hover:underline"
                    disabled={!chat} onClick={() => chat && show(chat)}>
                    <time>{new Date(run.at).toLocaleString()}</time>
                    {tr(outcomes[run.outcome])}
                    {chat && <ChevronRight className="size-3"/>}
                  </button>;
                })}
              </div>
            </details>}
            <div className="flex flex-wrap items-center gap-1">
              {parent && <Button variant="ghost" size="sm" onClick={() => show(parent)}>{tr("Open chat")}</Button>}
              {child && <Button variant="outline" size="sm" onClick={() => show(child)}>{tr("Open run")}</Button>}
              <Button size="sm" variant="ghost" onClick={async () => {
                try { await navigator.clipboard.writeText(prompt.join("\n\n")); setCopied(s.id); }
                catch { setError(tr("Clipboard unavailable. Select the task text to copy it.")); }
              }}><Copy/>{tr(copied === s.id ? "Copied" : "Copy")}</Button>
            </div>
          </article>;
        })}
      </details>}
    </DialogContent>
  </Dialog>;
}
