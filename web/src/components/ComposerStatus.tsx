import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Activity, Circle, CircleCheck, CircleDot, Files, FoldVertical, ListChecks, LoaderCircle } from "lucide-react";
import { tr } from "@/lib/language";
import type { ChatState } from "../lib/store";
import { SummaryContent } from "./Message";
import { ChangeTotals, FileReport } from "./FilesChanged";
import type { FileChange } from "../lib/file-changes";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

type Task = { id: number; subject: string; status: "pending" | "in_progress" | "completed" };
export type ComposerReports = {
  files?: FileChange[];
  turnStart: number;
  cwd: string;
  projectRoot: string;
  compact: number;
  summary: string;
};
type Panel = "tasks" | "files" | "summary";

function TaskList({ tasks, running }: { tasks: Task[]; running: boolean }) {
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
      const Icon = done ? CircleCheck : active ? running ? LoaderCircle : CircleDot : Circle;
      return <li key={task.id} className="composer-task" data-status={task.status}>
        <Icon aria-hidden className={active && running ? "motion-safe:animate-spin" : undefined} />
        <span className="sr-only">{tr(done ? "Done" : active ? "In progress" : "Pending")}</span>
        <span className="min-w-0 flex-1">{task.subject}</span>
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
  const tasks: Task[] = chat.state?.tasks ?? [];
  const completed = tasks.filter(task => task.status === "completed").length;
  const current = tasks.find(task => task.status === "in_progress");
  const done = completed === tasks.length;
  const busy = chat.state?.isCompacting || chat.state?.isRetrying;
  const blocked = chat.dialogs.length > 0 || !!chat.state?.toolPolicy?.proposal;
  useLayoutEffect(() => {
    if (blocked || (open === "tasks" && !tasks.length) || (open === "files" && !files?.length) ||
      (open === "summary" && !summary)) setOpen(null);
  }, [open, blocked, tasks.length, files?.length, summary]);
  if (blocked || (!tasks.length && !busy && !files?.length && !summary)) return null;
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
      <TaskList tasks={tasks} running={running} />
    </StatusButton>}
    {!!files?.length && <StatusButton {...state("files")} label={tr("Files changed")} icon={<Files/>}
      count={String(files.length)} hint={tr("Latest turn with file changes")}>
      <div key={reports.turnStart} className="files-changed-card">
        <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs font-medium text-muted-foreground">
          {tr("Latest turn with file changes")}<ChangeTotals files={files} />
        </div>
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
