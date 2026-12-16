import { JobOutput } from "./JobOutput";
import { tr } from "@/lib/language";
import { Empty, Notice } from "@/components/ui/feedback";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Files, Layers, CheckCircle2, CircleAlert, LoaderCircle, CircleStop, Square, Terminal } from "lucide-react";
import { Button } from "./ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { Textarea } from "./ui/textarea";
import { post } from "../lib/api";
import type { TurnPreview, JobKind, SessionControls as Controls } from "../../../shared/session-tools";
import type { Feature } from "../../../shared/presets";

const sections = [
  { name: "Files", icon: Files, features: ["history", "diagnostics"] },
  { name: "Jobs", icon: Terminal, features: ["background"] },
  { name: "Context", icon: Layers, features: ["reduction"] },
] as const;
const names = { bash: "Bash", powershell: "PowerShell", model: "Model" };
const dollars = (amount: number) => "$" + amount.toFixed(4);
const note = "text-xs text-muted-foreground";

export function hasSessionControls(features: Feature[]) {
  return sections.some(section => section.features.some(name => features.includes(name)));
}

export function SessionControls({ chatKey, sessionId, count, locked, features, close, showJobs }: {
  showJobs?: boolean;
  chatKey: string; sessionId: string; count: number; locked: boolean; features: Feature[]; close: () => void;
}) {
  const visible = sections.filter(section => section.features.some(name => features.includes(name)));
  const [page, setPage] = useState<string>((count || showJobs) && features.includes("background") ? "Jobs" : visible[0]?.name);
  const [data, setData] = useState<Controls>();
  const [checkpointRefreshNeeded, setCheckpointRefreshNeeded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState("");
  const [turn, setTurn] = useState<TurnPreview>();
  const [rewind, setRewind] = useState(false);
  async function reviewTurn(id: string) {
    setRewind(false);
    sequence.current++;
    setBusy(true);
    setError("");
    setRestore("");
    setTurn(undefined);
    try {
      const result = await post("/api/cmd", { key: chatKey, cmd: { type: "session_controls", sessionId, action: "reviewTurn", turn: id } });
      if (!result.ok) throw Error(result.error);
      setTurn(result.data);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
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
  const [jobFilter, setJobFilter] = useState("all");
  const history = useRef(new Map<string, string[]>());
  const cursor = useRef(new Map<string, number>());
  const [lines, setLines] = useState<Record<string,string>>({});
  const [inputs, setInputs] = useState<Partial<Record<JobKind, string>>>({});
  const sequence = useRef(0);

  async function request(action: string, extra: Record<string, unknown> = {}) {
    const n = ++sequence.current;
    if (action !== "status") { setBusy(true); setMessage(""); }
    try {
      const result = await post<{ ok: boolean; data: Controls | { restoredOnDisk: string[]; rewound: boolean }; error: string }>("/api/cmd", {
        key: chatKey, cmd: { type: "session_controls", sessionId, action, ...extra },
      });
      if (sequence.current !== n) return;
      if (!result.ok) throw new Error(result.error);
      const next = result.data;
      if ("restoredOnDisk" in next) {
        const restored = new Set(next.restoredOnDisk);
        setCheckpointRefreshNeeded(true);
        setData(previous => previous && { ...previous, changes: previous.changes.filter(change => !restored.has(change.id)) });
      } else {
        setCheckpointRefreshNeeded(false);
        setData(next);
      }
      setError("");
      if (action === "restore" || action === "undoTurn") {
        setTurn(undefined);
        setRestore("");
        const rewound = "restoredOnDisk" in next ? next.rewound : !!extra.rewindLeaf;
        setMessage(rewound ? "Restored on disk and rewound the conversation. Editor drafts kept." : "Restored on disk. Editor drafts kept.");
        setPreview(undefined);
      }
      if (action === "shellInput") {
        const id = String(extra.id);
        history.current.set(id, [String(extra.line), ...(history.current.get(id) ?? [])].slice(0, 40));
        cursor.current.delete(id);
        setLines(old => ({ ...old, [id]: "" }));
      }
      if (action === "openShell" || action === "start") setJobFilter("all");
      if (action === "start") setInputs(old => ({ ...old, [String(extra.kind)]: "" }));
    } catch (e) {
      if (sequence.current === n) setError((e as Error).message);
    } finally { if (sequence.current === n) setBusy(false); }
  }

  useEffect(() => {
    void request("status");
    return () => { sequence.current++; };
  }, [chatKey, sessionId]);
  useEffect(() => {
    if (!data || busy || error || (!count && !data.jobs.some(job => !job.ended))) return;
    const timeout = setTimeout(() => void request("status"), page === "Jobs" ? data.jobs.some(job => job.interactive && !job.ended) ? 450 : 1200 : 4000);
    return () => clearTimeout(timeout);
  }, [page, data, busy, error, count]);

  if (!visible.length) return null;
  const selected = kind && data?.kinds.includes(kind) ? kind : data?.kinds[0];
  const running = data?.jobs.filter(job => !job.ended).length ?? 0;
  const previous = data?.recentJobs?.filter(old => !data.jobs.some(job => job.id === old.id)) ?? [];
  const modelJob = selected === "model";
  const runLabel = modelJob ? "Send model request" : "Run command";
  const canStart = selected && !busy && running < 2 && inputs[selected]?.trim();
  const start = () => {
    if (canStart) void request("start", { kind: selected, input: inputs[selected], model: data?.model });
  };

  function attach(title: string, text: string) {
    const event = new CustomEvent("omp:composer-context", { cancelable: true,
      detail: { label: title, text, chatKey },
    });
    if (window.dispatchEvent(event)) setError(tr("Could not attach the output. Check your draft and try again."));
    else close();
  }

  return <div className="session-controls min-w-0">
      <Tabs value={page} className="min-w-0 gap-4" onValueChange={name => {
        setPage(name); setTurn(undefined); setRestore(""); setMessage("");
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
          {checkpointRefreshNeeded && <Notice text={tr("Restored on disk. Refresh the list before using more checkpoints.")}
            action={{ label: tr("Refresh checkpoints"), onClick: () => { if (!busy) void request("status"); } }}/>}
          {!checkpointRefreshNeeded && !data.changes.length && !data.checks.length && (
            !data.persistent && !features.includes("diagnostics")
              ? <Empty compact title={tr("History is off")}>{tr("This chat isn’t recording file checkpoints.")}</Empty>
              : <Empty compact title={tr("No file changes yet")}>{tr("Edits and checks from this chat will appear here.")}</Empty>
          )}
          {!!data.changes.length && <section>
            <h3 className="mb-1 font-medium">{tr("Checkpoints")}</h3>
            <p className={note}>{tr("This chat keeps up to 20 recent file edits. Commands and extensions can change other files. Check Git review for the whole working tree.")}</p>
            <div className="divide-y divide-border">
              {data.changes.map((change, index) => {
                const latest = data.changes.findIndex(c => c.file === change.file) === index;
                const confirming = restore === change.id;
                const first = change.turn && data.changes.findIndex(c => c.turn === change.turn) === index;
                return <div key={change.id} className="space-y-2 py-2">
                  {first && <div className="rounded-xl bg-muted p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">{tr("Turn")} · {new Date(change.created).toLocaleString()}</span>
                      <Button variant="outline" size="xs" disabled={busy || locked || !!running || checkpointRefreshNeeded}
                        onClick={() => turn?.turn === change.turn ? setTurn(undefined) : void reviewTurn(change.turn!)}>
                        {tr(turn?.turn === change.turn ? "Cancel" : "Review turn undo")}
                      </Button>
                    </div>
                    {turn && turn.turn === change.turn && <div className="mt-3 space-y-2">
                      {turn.files.map(file => <div key={file.file}>
                        <span className="break-all">{tr(file.remove ? "Remove" : "Restore")} · {file.file}</span>
                        {file.excerpt && <details className="mt-1">
                          <summary className="cursor-pointer text-xs text-muted-foreground">
                            {tr("Preview first difference")} · {file.excerpt.beforeSize.toLocaleString()} → {file.excerpt.afterSize.toLocaleString()} {tr("bytes")}
                          </summary>
                          <div className="mt-1 grid gap-2 sm:grid-cols-2">
                            {[file.excerpt.current, file.excerpt.restored].map((text, i) => <div key={i} className="min-w-0">
                              <span className={note}>{tr(i ? "After restore" : "On disk")}</span>
                              <pre className="max-h-44 select-text overflow-auto rounded-lg bg-background p-2 text-xs">
                                {text === null ? tr("File removed") : text || tr("Empty file")}
                              </pre>
                            </div>)}
                          </div>
                        </details>}
                        {file.reason && <p className="text-xs text-destructive">{file.reason}</p>}
                      </div>)}
                      <p className={note}>{tr("Only listed files will change. Unsaved editor drafts stay intact.")}</p>
                      {turn.rewindLeaf && <label className="flex items-start gap-2 text-xs">
                        <input type="checkbox" checked={rewind} disabled={busy} onChange={event => setRewind(event.target.checked)}/>
                        {tr("Also return the conversation to before this request. The original turn remains in Pi’s session tree.")}
                      </label>}
                      <p className={note}>{tr("Shell and extension changes may be missing from checkpoints.")} {turn.untracked > 0 && " · " + turn.untracked + " " + tr("untracked actions")}</p>
                      <Button size="sm" variant={turn.files.some(file => file.remove) ? "destructive" : "default"}
                        disabled={locked || busy || !!running || turn.files.some(file => !!file.reason)}
                        onClick={() => void request("undoTurn", { turn: turn.turn, ids: turn.files.flatMap(file => file.ids),
                          rewindLeaf: rewind ? turn.rewindLeaf : undefined, confirm: true })}>
                        {tr(rewind && turn.rewindLeaf ? "Undo changes and rewind chat" : "Undo listed changes")}
                      </Button>
                    </div>}
                  </div>}
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate" title={change.file}>{change.file}</div>
                      <p className={note}>{change.added ? tr("Created") : tr("Edited")} · {new Date(change.created).toLocaleString()}</p>
                    </div>
                    {latest && !confirming && <Button size="sm" variant="outline" disabled={locked || busy || !!running || checkpointRefreshNeeded}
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
                      <Button size="sm" variant={change.added ? "destructive" : "default"} disabled={busy || locked || !!running}
                        onClick={() => void request("restore", { id: change.id, confirm: true })}>{tr(change.added ? "Confirm removal" : "Confirm restore")}</Button>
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
          {data.kinds.includes("bash") && <div className="flex items-center justify-between gap-3">
            <p className={note}>{tr("Interactive Bash keeps the working directory between commands. Text input only. Stop the shell when finished.")}</p>
            <Button size="sm" variant="outline" disabled={busy || running >= 2} onClick={() => void request("openShell")}>
              <Terminal/>{tr("Open shell")}
            </Button>
          </div>}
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
          </div> : <p className={note}>{tr("No job types are available with the current model, permissions and tools.")}</p>}
          {selected && <p className={note}>
            {running >= 2 ? tr("Two jobs are already running.") : modelJob ? tr("Separate model request without chat history or tools. Provider fees may apply.") : tr("Shell changes aren’t covered by checkpoints.")}
          </p>}
          {data.jobs.length > 0 && <p className={note} role="status">{tr("Running")} · {running}
            {"  /  "}{tr("Completed")} · {data.jobs.filter(job => job.status === "completed").length}
            {"  /  "}{tr("Failed")} · {data.jobs.filter(job => job.status === "failed").length}</p>}
          {!!data.jobs.length && <div className="flex flex-wrap gap-1">
            {["all","active","shells","failed"].map(filter => <Button key={filter} size="sm" variant={filter === jobFilter ? "secondary" : "ghost"}
              aria-pressed={filter === jobFilter} onClick={() => setJobFilter(filter)}>{tr(filter[0].toUpperCase() + filter.slice(1))}</Button>)}
          </div>}
          {data.jobs.filter(job => jobFilter === "active" ? !job.ended : jobFilter === "failed" ? job.status === "failed" :
            jobFilter === "shells" ? job.interactive : true).map(job => <div key={job.id} className="flex items-start gap-2 rounded-xl bg-muted p-3">
            <details className="group min-w-0 flex-1" open={job.interactive && !job.ended || undefined}>
              <summary className="flex cursor-pointer items-center gap-2">
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground group-not-open:-rotate-90" />
                {!job.ended ? <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin"/> :
                  job.status === "completed" ? <CheckCircle2 className="size-4 shrink-0 text-emerald-500"/> :
                  job.status === "failed" ? <CircleAlert className="size-4 shrink-0 text-destructive"/> :
                  <CircleStop className="size-4 shrink-0 text-muted-foreground"/>}
                <div className="min-w-0">
                  <div className="truncate text-[13px]" title={job.title}>{job.title}</div>
                  <p className={note + " truncate"}>{job.model ?? names[job.kind]} · {tr(job.status[0].toUpperCase() + job.status.slice(1))} · {new Date(job.started).toLocaleTimeString()}
                    {" · " + Math.max(0, Math.round(((job.ended ?? Date.now()) - job.started) / 1000)) + "s"}
                    {job.agent && " · " + tr("Agent")}
                    {job.exitCode !== undefined && " · " + tr("Exit") + " " + job.exitCode}
                    {job.cost !== undefined && (job.cost > 0 ? " · " + dollars(job.cost) : tr(" · Free or unpriced"))}</p>
                </div>
              </summary>
              <p className="mt-2 whitespace-pre-wrap break-words text-xs">{job.title}{job.title.length === 120 && "…"}</p>
              {job.output.length >= 16000 && <p className={note}>{tr("Showing the last 16,000 characters.")}</p>}
              <JobOutput job={job} attach={attach}/>
              {job.interactive && !job.ended && <form className="mt-2 flex gap-2" onSubmit={event => {
                event.preventDefault();
                if (!busy && lines[job.id]?.trim()) void request("shellInput", {id: job.id, line: lines[job.id]});
              }}>
                <input className="min-w-0 flex-1 rounded-lg bg-secondary px-3 font-mono text-xs" aria-label={tr("Shell input")}
                  value={lines[job.id] || ""} autoComplete="off" spellCheck={false} placeholder={tr("Enter a command…")}
                  maxLength={6000} disabled={busy || !data.kinds.includes("bash")} onKeyDown={event => {
                    if (event.nativeEvent.isComposing || !["ArrowUp","ArrowDown"].includes(event.key)) return;
                    const rows = history.current.get(job.id);
                    const current = cursor.current.get(job.id) ?? -1;
                    if (!rows || (current === -1 && lines[job.id])) return;
                    event.preventDefault();
                    const index = Math.max(-1, Math.min(rows.length - 1, current + (event.key === "ArrowUp" ? 1 : -1)));
                    cursor.current.set(job.id, index);
                    setLines({ ...lines, [job.id]: rows[index] ?? "" });
                  }} onChange={event => { cursor.current.delete(job.id); setLines({...lines, [job.id]:event.target.value}); }}/>
                <Button size="sm" disabled={busy || !lines[job.id]?.trim() || !data.kinds.includes("bash")}>{tr("Send")}</Button>
              </form>}
            </details>
            {!job.ended && <Button size="icon-sm" variant="ghost" aria-label={tr("Stop job")} title={tr("Stop job")} disabled={busy || job.status === "stopping"}
              onClick={() => void request("cancel", { id: job.id })}><Square className="fill-current" /></Button>}
          </div>)}
          {!!previous.length && <details className="rounded-xl bg-muted p-3">
            <summary className="cursor-pointer text-sm">{tr("Earlier jobs")} · {previous.length}</summary>
            <p className={note + " my-2"}>{tr("Only status and timing are saved. Commands and output stay in the live session.")}</p>
            {previous.map(job => <div key={job.id} className="flex flex-wrap justify-between gap-2 py-1 text-xs">
              <span>{names[job.kind]} · {tr(job.status)}{job.exitCode !== undefined ? " · " + tr("Exit") + " " + job.exitCode : ""}</span>
              <time className="text-muted-foreground">{new Date(job.started).toLocaleString()}</time>
            </div>)}
          </details>}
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
      <Notice error={error} retry={() => void request("status")}/>
  </div>;
}
