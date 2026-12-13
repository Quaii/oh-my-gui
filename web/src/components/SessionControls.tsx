import { tr } from "@/lib/language";
import { Empty, Notice } from "@/components/ui/feedback";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Files, Layers, SlidersHorizontal, Square, Terminal } from "lucide-react";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { Textarea } from "./ui/textarea";
import { post } from "../lib/api";
import type { JobKind, SessionControls as Controls } from "../../../shared/session-tools";
import type { Feature } from "../../../shared/presets";

const sections = [
  { name: "Files", icon: Files, features: ["history", "diagnostics"] },
  { name: "Jobs", icon: Terminal, features: ["background"] },
  { name: "Context", icon: Layers, features: ["reduction"] },
] as const;
const names = { bash: "Bash", powershell: "PowerShell", model: "Model" };
const dollars = (amount: number) => "$" + amount.toFixed(4);
const note = "text-xs text-muted-foreground";

export function SessionControls({ chatKey, sessionId, count, locked, features }: {
  chatKey: string; sessionId: string; count: number; locked: boolean; features: Feature[];
}) {
  const visible = sections.filter(section => section.features.some(name => features.includes(name)));
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<string>(visible[0]?.name);
  const [data, setData] = useState<Controls>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState("");
  const [preview, setPreview] = useState<{current: string; restored: string | null}>();
  async function reviewRestore(id: string) {
    const token = ++sequence.current;
    setBusy(true);
    setError("");
    try {
      const result = await post("/api/cmd", { key: chatKey, cmd: { type: "session_controls", sessionId, action: "preview", id } });
      if (!result.ok) throw new Error(result.error);
      if (token !== sequence.current) return;
      setPreview(result.data);
      setRestore(id);
    } catch (e) { if (token === sequence.current) setError((e as Error).message); }
    finally { if (token === sequence.current) setBusy(false); }
  }
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState<JobKind>();
  const [inputs, setInputs] = useState<Partial<Record<JobKind, string>>>({});
  const sequence = useRef(0);

  async function request(action: string, extra: Record<string, unknown> = {}) {
    const n = ++sequence.current;
    if (action !== "status") { setBusy(true); setMessage(""); }
    try {
      const result = await post<{ ok: boolean; data: Controls; error: string }>("/api/cmd", {
        key: chatKey, cmd: { type: "session_controls", sessionId, action, ...extra },
      });
      if (sequence.current !== n) return;
      if (!result.ok) throw new Error(result.error);
      setData(result.data);
      setError("");
      if (action === "restore") {
        setRestore("");
        setMessage("Restored on disk. Editor drafts kept.");
      }
      if (action === "start") setInputs(old => ({ ...old, [String(extra.kind)]: "" }));
    } catch (e) {
      if (sequence.current === n) setError((e as Error).message);
    } finally { if (sequence.current === n) setBusy(false); }
  }

  useEffect(() => {
    if (!open) return;
    void request("status");
    return () => { sequence.current++; };
  }, [open, chatKey, sessionId]);
  useEffect(() => {
    if (!open || !data || busy || error) return;
    const timeout = setTimeout(() => void request("status"), page === "Jobs" ? 1200 : 4000);
    return () => clearTimeout(timeout);
  }, [open, page, data, busy, error]);

  if (!visible.length) return null;
  const selected = kind && data?.kinds.includes(kind) ? kind : data?.kinds[0];
  const running = data?.jobs.filter(job => !job.ended).length ?? 0;
  const modelJob = selected === "model";
  const runLabel = modelJob ? "Send model request" : "Run command";
  const canStart = selected && !busy && running < 2 && inputs[selected]?.trim();
  const start = () => {
    if (canStart) void request("start", { kind: selected, input: inputs[selected], model: data?.model });
  };

  return <Dialog open={open} onOpenChange={next => {
    setOpen(next);
    if (next) {
      setBusy(false); setError(""); setMessage(""); setRestore(""); setData(undefined);
      if (count) setPage("Jobs");
    }
  }}>
    <Tooltip>
      <TooltipTrigger asChild>
        <DialogTrigger asChild>
          <button className="composer-chip" aria-label={tr("Session controls")} type="button">
            <SlidersHorizontal className="size-3.5" />{count > 0 && <span className="text-primary">{count}</span>}
          </button>
        </DialogTrigger>
      </TooltipTrigger>
      <TooltipContent>{tr("Session controls")}</TooltipContent>
    </Tooltip>
    <DialogContent className="session-controls max-h-[80dvh] grid-cols-[minmax(0,1fr)] gap-5 overflow-y-auto sm:max-w-[480px]">
      <DialogHeader>
        <DialogTitle className="text-xl font-medium">{tr("Session controls")}</DialogTitle>
        <DialogDescription className="sr-only">{data?.directory ?? tr("Tools for this chat")}</DialogDescription>
      </DialogHeader>
      <Tabs value={page} className="min-w-0 gap-4" onValueChange={name => {
        setPage(name); setRestore(""); setMessage("");
      }}>
        <TabsList aria-label={tr("Session tools")} className="flex w-full rounded-xl bg-secondary/65 p-1">
          {visible.map(({ name, icon: Icon }) => (
            <TabsTrigger key={name} value={name} disabled={busy} className="gap-2 rounded-lg text-[13px]">
              <Icon />{name}{name === "Jobs" && running > 0 && <span>{running}</span>}
            </TabsTrigger>
          ))}
        </TabsList>
        {!data && !error && <p className={note} role="status">{tr("Loading…")}</p>}
        {data && <TabsContent value="Files" className="space-y-4 text-[13px]">
          {data.notice && <p className={note}>{data.notice}</p>}
          {!data.changes.length && !data.checks.length && (
            !data.persistent && !features.includes("diagnostics")
              ? <Empty compact title={tr("History is off")}>{tr("This chat isn’t recording file checkpoints.")}</Empty>
              : <Empty compact title={tr("No file changes yet")}>{tr("Edits and checks from this chat will appear here.")}</Empty>
          )}
          {!!data.changes.length && <section>
            <h3 className="mb-1 font-medium">{tr("Checkpoints")}</h3>
            <div className="divide-y divide-border">
              {data.changes.map((change, index) => {
                const latest = data.changes.findIndex(c => c.file === change.file) === index;
                const confirming = restore === change.id;
                return <div key={change.id} className="space-y-2 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate" title={change.file}>{change.file}</div>
                      <p className={note}>{change.added ? tr("Created") : tr("Edited")} · {new Date(change.created).toLocaleString()}</p>
                    </div>
                    {latest && !confirming && <Button size="sm" variant="outline" disabled={locked || busy || !!running}
                      onClick={() => void reviewRestore(change.id)}>{tr("Review restore")}</Button>}
                  </div>
                  {confirming && latest && preview && <>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[["On disk", preview.current], ["After restore", preview.restored ?? "File removed"]].map(([label, text]) =>
                        <div className="min-w-0" key={label}>
                          <p className={note}>{label}</p>
                          <pre className="mt-1 max-h-52 overflow-auto rounded-lg bg-muted p-2 text-xs">{text}</pre>
                        </div>)}
                    </div>
                    <p className="break-words">{change.added ? "Remove " + change.file + " from disk?" : "Restore the previous version of " + change.file + " on disk?"}</p>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setRestore("")}>{tr("Cancel")}</Button>
                      <Button size="sm" disabled={busy || locked || !!running} onClick={() => void request("restore", { id: change.id, confirm: true })}>{tr("Confirm restore")}</Button>
                    </div>
                  </>}
                </div>;
              })}
            </div>
          </section>}
          {!!data.checks.length && <section>
            <h3 className="mb-1 font-medium">{tr("Diagnostics")}</h3>
            {data.checks.map(check => <details key={check.file} className="group py-1.5">
              <summary className="flex cursor-pointer items-center gap-2">
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground group-not-open:-rotate-90" />
                <span className="truncate" title={check.file}>{check.file}</span>
                <span className={note + " ml-auto shrink-0"}>{check.messages.length ? check.messages.length + (check.messages.length === 1 ? " issue" : " issues") : tr("Passed")}</span>
              </summary>
              {check.messages.map((line, i) => <p key={i} className={note + " mt-2 break-words leading-relaxed"}>{line}</p>)}
            </details>)}
          </section>}
        </TabsContent>}
        {data && <TabsContent value="Jobs" className="min-w-0 space-y-3">
          {selected ? <div data-slot="prompt-box" className="session-job-input overflow-hidden rounded-3xl border border-transparent">
            <Textarea aria-label={tr("Background task")} value={inputs[selected] ?? ""} maxLength={6000} disabled={busy}
              rows={2} className="min-h-16 max-h-40 resize-none rounded-none bg-transparent px-4 pt-4 shadow-none focus-visible:ring-0"
              placeholder={modelJob ? tr("Describe the task…") : tr("Run a command…")}
              onChange={e => setInputs({ ...inputs, [selected]: e.target.value })}
              onKeyDown={e => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault(); start();
                }
              }} />
            <div className="flex min-w-0 flex-wrap items-center gap-2 px-3 pb-3 pt-1">
              {data.kinds.length > 1 ?
                <Select value={selected} onValueChange={value => setKind(value as JobKind)} disabled={busy}>
                  <SelectTrigger aria-label={tr("Job type")} size="sm" className="shrink-0 bg-transparent px-2 text-xs shadow-none">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>{data.kinds.map(k => <SelectItem key={k} value={k}>{names[k]}</SelectItem>)}</SelectContent>
                </Select> : <span className="px-1 text-xs font-medium">{names[selected]}</span>}
              <span className={note + " min-w-0 truncate"} title={modelJob ? data.model ?? "" : data.directory}>
                {modelJob ? data.model : data.directory.split(/[\\/]/).filter(Boolean).at(-1) || data.directory}
              </span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="icon-sm" className="ml-auto rounded-full bg-foreground text-background hover:bg-foreground/85"
                    disabled={!canStart} aria-label={runLabel} onClick={start}><ArrowUp /></Button>
                </TooltipTrigger>
                <TooltipContent>{runLabel}</TooltipContent>
              </Tooltip>
            </div>
          </div> : <Empty compact title={tr("No background jobs")}>{tr("Tools running in the background will appear here.")}</Empty>}
          {selected && <p className={note}>
            {running >= 2 ? tr("Two jobs are already running.") : modelJob ? tr("One separate request. Provider fees may apply.") : tr("Shell changes aren’t covered by checkpoints.")}
          </p>}
          {data.jobs.map(job => <div key={job.id} className="flex items-start gap-2 border-t pt-3">
            <details className="group min-w-0 flex-1">
              <summary className="flex cursor-pointer items-center gap-2">
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground group-not-open:-rotate-90" />
                <div className="min-w-0">
                  <div className="truncate text-[13px]" title={job.title}>{job.title}</div>
                  <p className={note + " truncate"}>{job.model ?? names[job.kind]} · {job.status} · {new Date(job.started).toLocaleTimeString()}
                    {job.cost !== undefined && (job.cost > 0 ? " · " + dollars(job.cost) : tr(" · Free or unpriced"))}</p>
                </div>
              </summary>
              <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-secondary p-3 text-xs">{job.output || (job.ended ? tr("No output") : tr("Waiting for output…"))}</pre>
            </details>
            {!job.ended && <Button size="icon-sm" variant="ghost" aria-label={tr("Stop job")} title={tr("Stop job")} disabled={busy || job.status === "stopping"}
              onClick={() => void request("cancel", { id: job.id })}><Square className="fill-current" /></Button>}
          </div>)}
        </TabsContent>}
        {data && <TabsContent value="Context">
          <dl className="space-y-3 text-[13px]">
            <div className="flex justify-between"><dt>{tr("Results shortened")}</dt><dd className="tabular-nums">{data.context.reduced}</dd></div>
            <div className="flex justify-between"><dt>{tr("Characters omitted")}</dt><dd className="tabular-nums">{data.context.removed.toLocaleString()}</dd></div>
          </dl>
          <p className={note + " mt-4"}>{tr("Pi can recall the original text from this chat.")}</p>
        </TabsContent>}
      </Tabs>
      {message && <p className={note} role="status">{message}</p>}
      <Notice error={error} retry={!data ? () => void request("status") : undefined}/>
    </DialogContent>
  </Dialog>;
}
