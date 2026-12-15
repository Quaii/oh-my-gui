import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, ArrowUpRight, Circle, CircleCheck, CircleDot, Files, FoldVertical, ListChecks, LoaderCircle, NotepadText, Terminal, UsersRound } from "lucide-react";
import { tr } from "@/lib/language";
import type { ChatState } from "../lib/store";
import { SummaryContent } from "./Message";
import { ChangeTotals, FileReport } from "./FilesChanged";
import type { FileChange } from "../lib/file-changes";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Button } from "./ui/button";
import { DelegatedWork } from "./DelegatedWork";

type Task = { id: number; subject: string; status: "pending" | "in_progress" | "completed" };
export type ComposerReports = {
  files?: FileChange[];
  turnStart: number;
  cwd: string;
  projectRoot: string;
  compact: number;
  summary: string;
};
type Panel = "tasks" | "files" | "summary" | "plans" | "workers";

function historyLinks(messages: ChatState["messages"]) {
  const plans: { title: string; steps: string[]; prompt: number }[] = [];
  const tasks = new Map<number, { subject: string; status: string; prompt: number }>();
  let prompt = -1;
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === "user") prompt = index;
    if (message.role !== "toolResult" || message.isError) continue;
    const details = message.details;
    if (message.toolName === "submit_plan" && typeof details?.title === "string" &&
        Array.isArray(details.steps) && details.steps.every((step: unknown) => typeof step === "string")) {
      plans.push({ title: details.title, steps: details.steps, prompt });
    }
    if (message.toolName === "todo" && Array.isArray(details?.tasks)) {
      for (const task of details.tasks) {
        if (!Number.isSafeInteger(task?.id) || typeof task.subject !== "string") continue;
        const previous = tasks.get(task.id);
        if (previous?.status !== task.status || previous?.subject !== task.subject)
          tasks.set(task.id, { subject: task.subject, status: task.status, prompt });
      }
    }
  }
  return { tasks, plans: plans.reverse() };
}

function JumpToTurn({ index }: { index: number }) {
  if (index < 0) return null;
  return <Button size="icon-xs" variant="ghost" title={tr("Show original request")}
    aria-label={tr("Show original request")} onClick={() => {
      const target = document.getElementById("msg-" + index);
      target?.scrollIntoView({ block: "center", behavior: "instant" });
    }}><ArrowUpRight/></Button>;
}

function TaskList({ tasks, running, links }: { tasks: Task[]; running: boolean; links: ReturnType<typeof historyLinks>["tasks"] }) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    // Limit automatic scrolling to the popover and leave the reader alone after opening.
    const node = list.current;
    const target = node?.querySelector<HTMLElement>('[data-status="in_progress"]') ??
      node?.querySelector<HTMLElement>('[data-status="pending"]') ?? node?.lastElementChild;
    const viewport = node?.parentElement;
    if (viewport && target) {
      const frame = requestAnimationFrame(() => {
        const offset = target.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
        if (offset + target.clientHeight > viewport.clientHeight || offset < 0)
          viewport.scrollTop += offset - 8;
      });
      return () => cancelAnimationFrame(frame);
    }
  }, []);
  return <ul ref={list} aria-label={tr("Tasks")}>
    {tasks.map(task => {
      const done = task.status === "completed";
      const active = task.status === "in_progress";
      const link = links.get(task.id);
      const Icon = done ? CircleCheck : active ? running ? LoaderCircle : CircleDot : Circle;
      return <li key={task.id} className="composer-task" data-status={task.status}>
        <Icon aria-hidden className={active && running ? "motion-safe:animate-spin" : undefined} />
        <span className="sr-only">{tr(done ? "Done" : active ? "In progress" : "Pending")}</span>
        <span className="min-w-0 flex-1">{task.subject}</span>
        {link && link.status === task.status && link.subject === task.subject && <JumpToTurn index={link.prompt}/>}
      </li>;
    })}
  </ul>;
}

function StatusButton({ panel, label, icon, count, children, hint, open, onOpen }: {
  panel: Panel; label: string; icon: ReactNode; count?: string; children: ReactNode;
  hint?: string; open: boolean; onOpen: (next: boolean) => void;
}) {
  return <Popover open={open} onOpenChange={onOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="composer-status-toggle" data-panel={panel}
        aria-label={[label, count, hint].filter(Boolean).join(" · ")} title={hint || label}>
        {icon}<span className="truncate">{label}</span>
        {count && <span className="shrink-0 tabular-nums text-muted-foreground">{count}</span>}
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="center" collisionPadding={12} sideOffset={8}
      className="composer-status-popover" data-panel={panel} aria-label={label}>
      {children}
    </PopoverContent>
  </Popover>;
}

export function ComposerStatus({ chat, running, reports }: {
  chat: ChatState; running: boolean; reports: ComposerReports;
}) {
  const [open, setOpen] = useState<Panel | null>(null);
  const { files, summary } = reports;
  const links = useMemo(() => historyLinks(chat.messages), [chat.messages]);
  const workers = Object.values(chat.tools).filter(tool => !tool.endedAt && ["delegate_task", "subagent"].includes(tool.name));
  const jobs = chat.state?.backgroundJobs ?? 0;
  const tasks: Task[] = chat.state?.tasks ?? [];
  const completed = tasks.filter(task => task.status === "completed").length;
  const current = tasks.find(task => task.status === "in_progress");
  const done = completed === tasks.length;
  const busy = chat.state?.isCompacting || chat.state?.isRetrying;
  const blocked = chat.dialogs.length > 0 || !!chat.state?.toolPolicy?.proposal;
  useLayoutEffect(() => {
    if (blocked || (open === "plans" && !links.plans.length) || (open === "workers" && !workers.length) ||
      (open === "tasks" && !tasks.length) || (open === "files" && !files?.length) ||
      (open === "summary" && !summary)) setOpen(null);
  }, [open, blocked, tasks.length, files?.length, summary, links.plans.length, workers.length]);
  if (blocked || (!tasks.length && !busy && !files?.length && !summary && !links.plans.length && !workers.length && !jobs)) return null;
  function state(panel: Panel) {
    return { panel, open: open === panel, onOpen: (next: boolean) =>
      setOpen(previous => next ? panel : previous === panel ? null : previous) };
  }
  return <section aria-label={tr("Chat status")} className="composer-status">
    {busy && <span role="status" className="composer-status-toggle">
      <Activity />{tr(chat.state?.isCompacting ? "Compacting" : "Retrying")}
    </span>}
    {tasks.length > 0 && <StatusButton {...state("tasks")}
      label={tr(done ? "Tasks complete" : current && running ? "In progress" : "Tasks")}
      icon={done ? <CircleCheck className="text-[var(--ok)]"/> : <ListChecks/>}
      count={completed + "/" + tasks.length} hint={current?.subject}>
      <div className="px-2 py-1">
        <p className="mb-1.5 text-xs text-muted-foreground">{completed}/{tasks.length} {tr("completed")}</p>
        <div role="progressbar" aria-label={tr("Tasks")} aria-valuenow={completed} aria-valuemax={tasks.length}
          className="h-1 overflow-hidden rounded-full bg-secondary">
          <div className="h-full bg-primary motion-safe:transition-[width]" style={{ width: completed / tasks.length * 100 + "%" }}/>
        </div>
      </div>
      <TaskList tasks={tasks} running={running} links={links.tasks} />
    </StatusButton>}
    {!!workers.length && <StatusButton {...state("workers")} label={tr("Delegated work")} icon={<UsersRound/>}>
      {workers.map(run => <DelegatedWork key={run.id} run={run} running text="" compact/>)}
    </StatusButton>}
    {jobs > 0 && <button className="composer-status-toggle" type="button" aria-label={tr("Open running jobs")}
      onClick={() => window.dispatchEvent(new Event("omp:open-jobs"))}>
      <Terminal/><span className="truncate">{tr("Jobs")}</span>{jobs}
    </button>}
    {!!links.plans.length && <StatusButton {...state("plans")} label={tr("Plans")} icon={<NotepadText/>}
      count={String(links.plans.length)} hint={tr("Submitted plans in this branch")}>
      <p className="px-2 py-1 text-xs text-muted-foreground">{tr("Plan history · Read only")}</p>
      {links.plans.map((plan, index) => <details key={links.plans.length - index} className="rounded-lg px-2 py-1" open={index === 0}>
        <summary className="cursor-pointer font-medium">{plan.title}</summary>
        <ol className="my-2 list-decimal space-y-1 pl-5 text-sm">{plan.steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{tr("Proposal")} {links.plans.length - index}</span><JumpToTurn index={plan.prompt}/>
        </div>
      </details>)}
    </StatusButton>}
    {!!files?.length && <StatusButton {...state("files")} label={tr("Files changed")} icon={<Files/>}
      count={String(files.length)} hint={tr("Latest turn with file changes")}>
      <div key={reports.turnStart} className="files-changed-card">
        <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs font-medium text-muted-foreground">
          {tr("Latest turn with file changes")}<ChangeTotals files={files} />
        </div>
        <p className="mb-2 px-2 text-xs text-muted-foreground">{tr("Includes tracked file tools. Shell and extension changes may be missing.")}</p>
        <FileReport files={files} cwd={reports.cwd} projectRoot={reports.projectRoot} />
      </div>
    </StatusButton>}
    {!!summary && <StatusButton {...state("summary")} label={tr("Summary")} icon={<FoldVertical/>}
      hint={tr("Compaction summary")}>
      <div key={reports.compact} className="px-2 py-1">
        <div className="mb-2 text-xs font-medium text-muted-foreground">{tr("Compaction summary")}</div>
        <SummaryContent text={summary} />
      </div>
    </StatusButton>}
  </section>;
}
