import { QueueRecovery } from "./QueueRecovery";
import { ImportHandoff } from "./ChatHandoff";
import {tr} from "@/lib/language";
import { Notice, Empty } from "@/components/ui/feedback";
import { useEffect, useRef } from "react";
import { Activity, ArrowUpRight, FolderOpen, FolderPlus, MessageSquare, Plus, RefreshCw } from "lucide-react";
import { ActivityCenter } from "./ActivityCenter";
import { Button } from "@/components/ui/button";
import { WorkSkeleton } from "@/components/ui/loading-shapes";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getSessionMeta, sidebarProjectForSession } from "@/lib/sessionmeta";
import type { SessionSummary } from "../../../server/src/sessions";
import type { overviewWork } from "../../../server/src/overview";
import { useRemote } from "./settings/ManagementShared";

type Project = { id: string; name: string; path: string; createdAt?: string };
type OverviewWork = NonNullable<Awaited<ReturnType<typeof overviewWork>>[number]>;
type Work = Omit<OverviewWork, "running"> & { running: boolean };

type Props = {
  projects: Project[];
  sessions: SessionSummary[];
  runningPaths: ReadonlySet<string>;
  waitingPaths: Readonly<Record<string, string>>;
  activePath: string | null;
  running: boolean;
  onProject: (path: string) => void;
  onProjectChat: (path: string) => void;
  onSession: (session: SessionSummary) => void;
  onCreate: () => void;
  onNewChat: () => void;
};

const titleOf = (session: SessionSummary) => session.name || session.preview || tr("Untitled chat");

export function HomeOverview({ projects, sessions, runningPaths, waitingPaths, activePath, running, onProject, onProjectChat, onSession, onCreate, onNewChat }: Props) {
  const { data, loading, error, refresh } = useRemote<{ work: Work[] }>("/api/overview");
  const runningSignature = JSON.stringify([[...runningPaths].sort(), running ? activePath : null]);
  const lastRunning = useRef(runningSignature);
  useEffect(() => {
    if (lastRunning.current === runningSignature) return;
    lastRunning.current = runningSignature;
    refresh();
  }, [runningSignature, refresh]);

  const projectOf = (session: SessionSummary) => sidebarProjectForSession(session, projects);
  const recentSessions = sessions.filter(session => !getSessionMeta(session.path).archived);
  const work = new Map((data?.work ?? []).filter(item => !getSessionMeta(item.session.path).archived)
    .map(item => [item.session.path, item]));
  for (const session of recentSessions) {
    const isRunning = session.path === activePath ? running : runningPaths.has(session.path);
    const waiting = waitingPaths[session.path];
    if (!isRunning && !waiting) continue;
    const item = work.get(session.path);
    if (item && !isRunning) continue;
    work.set(session.path, item ? { ...item, running: true } : {
      session, title: "", running: isRunning,
    });
  }
  const priority = [...work.values()].sort((a, b) =>
    Number(!!waitingPaths[b.session.path]) - Number(!!waitingPaths[a.session.path]) || Number(b.running) - Number(a.running)
    || b.session.updatedAt.localeCompare(a.session.updatedAt));
  const available = recentSessions.filter(session => !work.has(session.path))
    .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const pinned=available.filter(s=>getSessionMeta(s.path).pinned);
  const unpinned = available.filter(s => !getSessionMeta(s.path).pinned);
  const resume = !priority.length && !loading && !error ? unpinned[0] : undefined;
  const recent = unpinned.slice(resume ? 1 : 0, 8);
  const updated = resume && Date.parse(resume.updatedAt);

  const plurals = new Intl.PluralRules(document.documentElement.lang);
  function chatCount(count: number) {
    const category = plurals.select(count);
    const unit = category === "one" ? tr("chat") : category === "few" ? tr("chats (few)") : tr("chats");
    return `${count.toLocaleString(document.documentElement.lang)} ${unit}`;
  }
  const projectsWithActivity = new Map(projects.map(project => [project.id, {
    project, count: 0, latest: Date.parse(project.createdAt ?? "") || 0,
  }]));
  for (const session of recentSessions) {
    const project = projectOf(session);
    const entry = project && projectsWithActivity.get(project.id);
    if (!entry) continue;
    entry.count++;
    entry.latest = Math.max(entry.latest, Date.parse(session.updatedAt) || 0);
  }
  const recentProjects = [...projectsWithActivity.values()].sort((a, b) => b.latest - a.latest).slice(0, 5);

  return <div className="home-dashboard">
    <header className="home-heading">
      <h1>{tr("Workspace")}</h1>
      <div className="flex flex-wrap gap-2">
        <QueueRecovery sessions={sessions} onSession={onSession}/>
        {sessions.some(session => !!session.id) && <ImportHandoff sessions={sessions} onSession={onSession}/>}
        <ActivityCenter sessions={sessions} onSession={onSession}/>
        <Button onClick={onNewChat}><Plus className="size-4" /> {tr("New chat")}</Button>
      </div>
    </header>
    <div className="home-layout">
      <div className="home-side">
      {!!(priority.length||loading||error)&&<section className="home-section" aria-labelledby="home-work-title">
        <div className="home-section-heading">
          <h2 id="home-work-title">{tr("Continue work")}</h2>
          <Tooltip><TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={refresh} disabled={loading} aria-label={tr("Refresh work overview")}>
              <RefreshCw className="size-3.5" />
            </Button>
          </TooltipTrigger><TooltipContent>{tr("Refresh overview")}</TooltipContent></Tooltip>
        </div>
        <div className="home-work-list">
          {priority.map(item => {
            const { session } = item;
            const waiting = waitingPaths[session.path];
            return <button key={session.path} type="button" className="home-work-card" onClick={() => onSession(session)}>
              <span className="home-work-heading">
                <Activity className="size-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate font-semibold">{titleOf(session)}</span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
              </span>
              <span className="home-work-meta">
                <span>{projectOf(session)?.name ?? tr("Workspace")}</span>
                <span className="text-primary">{waiting === "permission" ? tr("Needs approval") : waiting ? tr("Needs an answer") : item.running ? tr("Running") : tr("Unfinished")}</span>
              </span>
            </button>;
          })}
          {loading && !priority.length && <div aria-busy="true"><WorkSkeleton/></div>}
          {!loading && <Notice title={tr("Couldn’t load your work overview")} error={error} retry={refresh}/>}
        </div>
      </section>}
      {resume && <section className="home-section">
        <h2 className="home-section-heading">{tr("Continue work")}</h2>
        <button type="button" className="home-work-card" onClick={() => onSession(resume)}>
          <span className="home-work-heading">
            <MessageSquare className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate font-semibold">{titleOf(resume)}</span>
            <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
          </span>
          {resume.name && resume.preview && resume.name !== resume.preview &&
            <span className="line-clamp-2 text-sm wrap-anywhere">{resume.preview}</span>}
          <span className="home-work-meta">
            <span>{projectOf(resume)?.name ?? tr("Workspace")}</span>
            {updated !== undefined && Number.isFinite(updated) &&
              <time dateTime={resume.updatedAt}>{new Intl.DateTimeFormat(document.documentElement.lang, {dateStyle:"medium", timeStyle:"short"}).format(updated)}</time>}
          </span>
        </button>
      </section>}
      {pinned.length>0&&<section className="home-section">
        <h2 className="home-section-heading">{tr("Pinned")}</h2><div className="home-list-card">
          {pinned.map(session=><button key={session.path} className="home-list-row" onClick={()=>onSession(session)}><MessageSquare className="size-4 shrink-0"/><span className="truncate">{titleOf(session)}</span><ArrowUpRight className="ml-auto size-4 shrink-0"/></button>)}
        </div>
      </section>}
        {((!recentSessions.length && !priority.length && !loading) || recent.length > 0)&&<section className="home-section" aria-labelledby="home-recent-title">
          <div className="home-section-heading"><h2 id="home-recent-title">{tr("Recent chats")}</h2></div>
          <div className="home-list-card">
            {recent.map(session => <button key={session.path} type="button" className="home-list-row items-start" onClick={() => onSession(session)}>
              <MessageSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{titleOf(session)}</span>
                <span className="mt-1 block truncate text-xs text-muted-foreground">{projectOf(session)?.name ?? tr("Workspace")}</span>
                {session.name && session.preview && session.preview !== session.name && <span className="mt-1 line-clamp-2 text-xs text-muted-foreground">{session.preview}</span>}
              </span>
              <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            </button>)}
            {!recent.length && <Empty compact title={tr("No chats yet")}>{tr("Start a chat to see it here.")}</Empty>}
          </div>
        </section>}
      </div>
        <section className="home-section home-projects" aria-labelledby="home-project-title">
          <div className="home-section-heading"><h2 id="home-project-title">{tr("Projects")}</h2>
            {!!recentProjects.length && <Button variant="ghost" size="sm" onClick={onCreate}><FolderPlus className="size-4" /> {tr("New project")}</Button>}
          </div>
          <div className="home-list-card">
            {recentProjects.map(({ project, count }) => <div className="home-project-row" key={project.id}>
              <button type="button" className="home-list-row" onClick={() => onProject(project.path)}>
                <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-medium">{project.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{chatCount(count)}</span>
              </button>
              <Tooltip><TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" onClick={() => onProjectChat(project.path)} aria-label={`${tr("New chat")} · ${project.name}`}>
                  <Plus className="size-4" />
                </Button>
              </TooltipTrigger><TooltipContent>{tr("New project chat")}</TooltipContent></Tooltip>
            </div>)}
            {!recentProjects.length && <Empty compact title={tr("No projects yet")} action={{label:"New project",onClick:onCreate}}>{tr("Choose a folder to keep related chats together.")}</Empty>}
          </div>
        </section>

    </div>
  </div>;
}
