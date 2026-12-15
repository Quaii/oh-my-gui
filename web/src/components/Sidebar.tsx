import {tr} from "@/lib/language";
import { ListFilter, Check } from "lucide-react";
import { Empty } from "@/components/ui/feedback";
import {LayoutMotion} from "./transitions/WorkspaceMotion";
import {transitionUpdate} from "../lib/motion";
import {Collapsible,CollapsibleTrigger,CollapsibleContent} from "@/components/ui/collapsible";
import { SidebarChatsSkeleton } from "@/components/ui/loading-shapes";
import { useEffect, useId, useMemo, useState, useRef, type DragEvent } from "react";
import {useSmoothWheel} from "@/lib/use-smooth-wheel";
import {
  archivedCount,
  getSessionMeta,
  groupSessions,
  setSessionMeta,
  sidebarProjectForSession,
  subscribeSessionMeta,
} from "../lib/sessionmeta";
import { Brand } from "./Brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Archive,
  ArchiveRestore,
  FolderOpen,
  FolderPlus,
  House,
  Link2,
  LoaderCircle,
  MessageCircleQuestion,
  ShieldQuestion,
  MessageSquarePlus,
  MoreHorizontal,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from "./NavigationIcons";

type SidebarProject = { id: string; path: string; name: string };
const CHAT_DRAG_TYPE = "application/x-omp-sidebar-chat";

function activityLabel(waiting?: string) {
  return waiting === "permission" ? tr("Needs approval") : waiting ? tr("Needs an answer") : tr("Running");
}

function ChatActivity({ waiting }: { waiting?: string }) {
  if (!waiting) return <LoaderCircle aria-hidden className="sidebar-chat-running" />;
  const Icon = waiting === "permission" ? ShieldQuestion : MessageCircleQuestion;
  return <Icon aria-hidden className="sidebar-chat-running" style={{ animation: "none", color: "var(--primary)" }} />;
}

export interface SidebarProps {
  loading?:boolean;
  cwd: string;
  sessions: any[];
  activeSessionPath: string | null;
  homeActive?: boolean;
  busy: boolean;
  runningPaths?: ReadonlySet<string>;
  unread?: Readonly<Record<string, string>>;
  waitingPaths?: Readonly<Record<string, string>>;
  connected: boolean;
  collapsed: boolean;
  onNew: () => void;
  onNewProject?: () => void;
  onLeaveProject?:()=>void;
  onNewProjectChat?:(path:string)=>void;
  onHome?: () => void;
  projects?: SidebarProject[];
  onOpen: (s: any) => void;
  onDelete: (s: any) => void;
  onRename: (s: any, name: string) => void;
  onOpenSettings: () => void;
  onChangeCwd: (cwd: string) => void;
  onRefresh: () => void;
  onToggleCollapsed: () => void;
}

const NAV = [
  { label: "Settings", icon: Settings2, key: "settings" as const },
  { label: "Refresh", icon: RefreshCw, key: "refresh" as const },
  { label: "Change directory", icon: FolderOpen, key: "cwd" as const },
];

// Use a short title mark in compact navigation. Repeated titles get a local ordinal.
function chatMark(title: string) {
  const words = title.slice(0, 100).match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = words.length > 1
    ? Array.from(words[0]!)[0] + Array.from(words[1]!)[0]
    : Array.from(words[0] || "#").slice(0, 2).join("");
  return letters.toUpperCase();
}

export function Sidebar(props: SidebarProps) {
  const headingId = useId();
  const scrollRoot=useRef<HTMLElement|null>(null);useSmoothWheel(scrollRoot,'[data-slot=scroll-area-viewport]',props.collapsed);
  const footerRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [filterQuery,setFilterQuery]=useState("");
  const [closedProjects,setClosedProjects]=useState<Record<string,boolean>>({});
  const [cwdOpen, setCwdOpen] = useState(false);
  const [cwdDraft, setCwdDraft] = useState(props.cwd);
  const [renaming, setRenaming] = useState<{ session: any; value: string } | null>(null);
  const [deleting, setDeleting] = useState<any | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [metaVersion, bump] = useState(0);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const [dropProject, setDropProject] = useState<string | null>(null);
  const draggedChat = useRef<{ path: string; cwd?: string } | null>(null);

  useEffect(() => subscribeSessionMeta(() => bump((n) => n + 1)), []);

  const [scope,setScope]=useState<"all"|"running"|"pinned"|"attention"|"waiting"|"failed"|"completed">("all");
  const [collapsed,setCollapsed]=useState<string[]>(()=>{
    try {const saved=JSON.parse(localStorage.getItem("omg.sidebar.groups")||"[]");return Array.isArray(saved)?saved:[];}catch{return [];}
  });
  const expanded=(key:string)=>!!filterQuery.trim() || !collapsed.includes(key);
  function heading(key:string,title:string){
    return <h2 id={headingId+"-"+key}><button type="button" className="sidebar-disclosure" aria-expanded={expanded(key)}
      disabled={!!filterQuery.trim()} onClick={()=>{
        const next=expanded(key)?[...collapsed,key]:collapsed.filter(k=>k!==key);
        setCollapsed(next);
        try{localStorage.setItem("omg.sidebar.groups",JSON.stringify(next));}catch{}
      }}><ChevronRight aria-hidden="true" className="size-3.5"/>{tr(title)}</button></h2>;
  }
  const filtered = useMemo(() => {
    const query = filterQuery.trim().toLowerCase();
    const sessions=props.sessions.filter(session=>scope==="running"?chatRunning(session.path):
      scope==="pinned"?getSessionMeta(session.path).pinned:
      scope==="attention"?!!props.waitingPaths?.[session.path] || !!props.unread?.[session.path]:
      scope==="waiting"?!!props.waitingPaths?.[session.path]:
      scope==="all" || props.unread?.[session.path]===scope);
    return sessions.filter((s) => !query ||
      `${s.name ?? ""} ${s.preview ?? ""} ${s.id} ${s.cwd ?? ""}`.toLowerCase().includes(query)
    );
  }, [props.sessions, filterQuery, scope, metaVersion, props.unread, props.runningPaths, props.waitingPaths, props.busy, props.activeSessionPath]);

  const groups = useMemo(() => groupSessions(filtered, showArchived), [filtered, showArchived, metaVersion]);
  const archived = useMemo(() => archivedCount(props.sessions), [props.sessions, metaVersion]);

  const pinned = groups.find(group => group.label === "Pinned")?.items ?? [];
  const navigation = useMemo(() => {
    const projects = props.projects ?? [];
    const byProject = new Map(projects.map(project => [project.id, { project, sessions: [] as any[] }]));
    const chats = groups.filter(group => group.label !== "Pinned").map(group => ({
      ...group,
      items: group.items.filter(session => {
        const project = sidebarProjectForSession(session, projects);
        if (!project) return true;
        byProject.get(project.id)?.sessions.push(session);
        return false;
      }),
    })).filter(group => group.items.length);
    const query = filterQuery.trim().toLowerCase();
    return {
      chats,
      projects: [...byProject.values()].sort((a,b)=>
        (Date.parse(b.sessions[0]?.updatedAt)||0)-(Date.parse(a.sessions[0]?.updatedAt)||0) ||
        a.project.name.localeCompare(b.project.name)).filter(({ project, sessions }) =>
        sessions.length > 0 || (scope==="all" && (!query || project.name.toLowerCase().includes(query)))),
    };
  }, [groups, props.projects, filterQuery, scope]);

  function moveChat(path: string, projectId: string | null | undefined) {
    setSessionMeta(path, { projectId });
    if (projectId) setClosedProjects(previous => ({ ...previous, [projectId]: false }));
  }

  function chatRunning(path: string) {
    return !!props.waitingPaths?.[path] || (path === props.activeSessionPath ? props.busy : props.runningPaths?.has(path));
  }

  function handleProjectDragOver(event: DragEvent, project: SidebarProject) {
    const chat = draggedChat.current;
    if (!chat || !event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) return;
    event.preventDefault();
    if (sidebarProjectForSession(chat, props.projects ?? [])?.id === project.id) {
      event.dataTransfer.dropEffect = "none";
      setDropProject(null);
      return;
    }
    event.dataTransfer.dropEffect = "move";
    setDropProject(project.id);
  }

  function nav(key: string) {
    if (key === "settings") props.onOpenSettings();
    else if (key === "refresh") props.onRefresh();
    else {
      setCwdDraft(props.cwd);
      setCwdOpen(true);

  if (props.collapsed) props.onToggleCollapsed();
    }
  }

  function renderSession(session: any) {
    const { path } = session;
    const title = session.name || session.preview || session.id || tr("Untitled chat");
    const active = !props.homeActive && path === props.activeSessionPath;
    const running = chatRunning(path);
    const waiting = props.waitingPaths?.[path];
    const meta = getSessionMeta(path);
    const projects = props.projects ?? [];
    const project = sidebarProjectForSession(session, projects);
    const pin = () => setSessionMeta(path, { pinned: !meta.pinned, archived: false });

    return (
      <LayoutMotion key={path}>
        <div className="session-row group" data-active={active} onContextMenu={event => {
          event.preventDefault();
          setMenuPath(path);
        }}>
          <button
            className="session-open"
            aria-current={active ? "page" : undefined}
            onClick={() => props.onOpen(session)}
            draggable
            onDragStart={event => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData(CHAT_DRAG_TYPE, path);
              draggedChat.current = session;
            }}
            onDragEnd={() => {
              draggedChat.current = null;
              setDropProject(null);
            }}
          >
            {running && <span className="sr-only">{activityLabel(waiting)} · </span>}
            {!running && props.unread?.[path] && <span className={props.unread[path] === "failed" ? "text-destructive" : "text-primary"}
              aria-label={tr(props.unread[path] === "failed" ? "Failed" : "New reply")} title={tr(props.unread[path] === "failed" ? "Failed" : "New reply")}>
              {props.unread[path] === "failed" ? "!" : "●"}
            </span>}
            {meta.archived && <Archive className="size-3 shrink-0 text-muted-foreground" aria-label={tr("Archived")} />}
            <span className="truncate" title={waiting ? title + " · " + activityLabel(waiting) : title}>{title}</span>
          </button>
          <div className="session-row-actions">
            {running && <ChatActivity waiting={waiting} />}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="session-row-action"
                  aria-label={meta.pinned ? tr("Unpin chat") : tr("Pin chat")}
                  aria-pressed={!!meta.pinned}
                  onClick={pin}
                >
                  {meta.pinned ? <PinOff className="size-3" /> : <Pin className="size-3" />}
                </button>
              </TooltipTrigger>
              <TooltipContent>{meta.pinned ? tr("Unpin chat") : tr("Pin chat")}</TooltipContent>
            </Tooltip>
            <DropdownMenu open={menuPath === path} onOpenChange={open => setMenuPath(current => open ? path : current === path ? null : current)}>
              <DropdownMenuTrigger asChild>
                <button type="button" className="session-row-action" aria-label={`Actions for ${title}`}>
                  <MoreHorizontal className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="session-actions-menu w-48 rounded-2xl p-1.5">
                <DropdownMenuItem onSelect={() => setRenaming({ session, value: session.name ?? "" })}>
                  <Pencil className="size-3.5" /> {tr("Rename")}
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <FolderOpen className="size-3.5" /> {tr("Move chat")}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuSubContent className="max-h-64 max-w-64 overflow-y-auto" aria-label={tr("Move chat to")}>
                      {projects.map(destination => (
                        <DropdownMenuItem key={destination.id} disabled={destination.id === project?.id} onSelect={() => moveChat(path, destination.id)}>
                          <FolderOpen className="size-3.5" /><span className="truncate">{destination.name}</span>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuItem disabled={!project} onSelect={() => moveChat(path, null)}>{tr("Chats")}</DropdownMenuItem>
                      {meta.projectId !== undefined && <DropdownMenuItem onSelect={() => moveChat(path, undefined)}>{tr("Group by working folder")}</DropdownMenuItem>}
                    </DropdownMenuSubContent>
                  </DropdownMenuPortal>
                </DropdownMenuSub>
                <DropdownMenuItem onSelect={pin}>
                  {meta.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                  {meta.pinned ? tr("Unpin") : tr("Pin to top")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setSessionMeta(path, { archived: !meta.archived, pinned: false })}>
                  {meta.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
                  {meta.archived ? tr("Unarchive") : tr("Archive")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigator.clipboard?.writeText(path).catch(() => {})}>
                  <Link2 className="size-3.5" /> {tr("Copy path")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(session)}>
                  <Trash2 className="size-3.5" /> {tr("Delete…")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </LayoutMotion>
    );
  }

  // Keep the same header and brand mounted when the navigation body changes.
  const toggleLabel = props.collapsed ? "Expand sidebar" : "Collapse sidebar";
  const header = (
    <div className="workspace-sidebar-header" data-collapsed={props.collapsed}>
      <Brand className="workspace-sidebar-mark size-7" />
      <span className="workspace-sidebar-title" aria-hidden={props.collapsed}>Oh My GUI</span>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="workspace-sidebar-toggle"
            onClick={props.onToggleCollapsed}
            aria-label={toggleLabel}
            aria-expanded={!props.collapsed}
          >
            <ChevronsLeft aria-hidden="true" className="workspace-sidebar-chevron size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{toggleLabel}</TooltipContent>
      </Tooltip>
    </div>
  );

  if (props.collapsed) {
    const marks = new Map<string, number>();
    const dateFormat = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" });
    return (
      <aside ref={scrollRoot} className="collapsed-sidebar flex h-full w-full shrink-0 flex-col items-center gap-1 bg-sidebar pb-4">
        {header}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              onClick={props.onNew}
              size="icon"
              variant="ghost"
              className="mt-3 size-10 text-foreground hover:bg-sidebar-accent"
              aria-label={tr("New session")}
            >
              <MessageSquarePlus className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">{tr("New session")}</TooltipContent>
        </Tooltip>

        <div className="mt-3 flex flex-col gap-0.5"><Button variant="ghost" size="icon" onClick={props.onHome} aria-label={tr("Home")} aria-current={props.homeActive ? "page" : undefined} className="sidebar-home-link"><House className="size-4"/></Button><Button variant="ghost" size="icon" onClick={props.onNewProject} aria-label={tr("New project")}><FolderPlus className="size-4"/></Button>
          {NAV.filter(n => n.key !== "settings").map((n) => (
            <Tooltip key={n.key}>
              <TooltipTrigger asChild>
                <button
                  onClick={() => nav(n.key)}
                  className="grid size-9 place-items-center rounded-lg text-muted-foreground transition-colors t-fast hover:bg-sidebar-accent hover:text-fog-100"
                  aria-label={tr(n.label)}
                >
                  <n.icon className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{tr(n.label)}</TooltipContent>
            </Tooltip>
          ))}
        </div>

        <div className="collapsed-chat-list mt-3 min-h-0 w-full flex-1">
          <div className="mx-auto mb-3 h-0.5 w-6 rounded-full bg-foreground/10" />
          <ScrollArea className="h-[calc(100%-14px)]">
            <div className="flex flex-col items-center gap-1 px-2 pb-2">
              {groups.flatMap(group => group.items).map(session => {
                const title = session.name || session.preview || tr("Untitled chat");
                const mark = chatMark(title);
                const timestamp = Date.parse(session.updatedAt);
                const updated = Number.isFinite(timestamp) ? dateFormat.format(timestamp) : "";
                const ordinal = (marks.get(mark) ?? 0) + 1;
                marks.set(mark, ordinal);
                const active = !props.homeActive && props.activeSessionPath === session.path;
                const running = chatRunning(session.path);
                const waiting = props.waitingPaths?.[session.path];
                const status = running ? " · " + activityLabel(waiting) : props.unread?.[session.path] ? " · " + tr(props.unread[session.path] === "failed" ? "Failed" : "New reply") : "";
                return <Tooltip key={session.path}>
                  <TooltipTrigger asChild>
                    <button onClick={() => props.onOpen(session)} aria-label={`${tr("Open chat")} · ${title} ${updated}${status}`} aria-current={active ? "page" : undefined}
                      className={`collapsed-chat relative grid size-10 shrink-0 place-items-center rounded-lg transition-colors hover:bg-sidebar-accent ${active ? "bg-sidebar-accent text-primary" : "text-muted-foreground"}`}>
                      <span className="compact-chat-mark" aria-hidden>{mark}{ordinal > 1 && <sup>{ordinal}</sup>}</span>
                      {getSessionMeta(session.path).pinned && <Pin aria-hidden className="absolute top-0 left-0 size-3" />}
                      {!running && props.unread?.[session.path] && <span className={"absolute bottom-1 right-1 size-2 rounded-full " + (props.unread[session.path] === "failed" ? "bg-destructive" : "bg-primary")} />}
                      {running && <ChatActivity waiting={waiting} />}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-64">
                    <div className="line-clamp-3 wrap-anywhere">{title}</div>
                    <div className="mt-1 truncate text-xs opacity-80">{sidebarProjectForSession(session, props.projects ?? [])?.name ?? tr("Workspace")}{status}</div>
                    {updated && <time className="block text-xs opacity-80" dateTime={session.updatedAt}>{updated}</time>}
                  </TooltipContent>
                </Tooltip>;
              })}
            </div>
          </ScrollArea>
        </div>
        <div className="mt-auto flex flex-col items-center gap-2">
          <Button variant="ghost" size="icon" aria-label={tr("Settings")} onClick={props.onOpenSettings}><Settings2 className="size-4" /></Button>
        </div>
      </aside>
    );
  }

  return (
    <aside ref={scrollRoot} className="session-sidebar flex h-full w-full min-w-0 shrink-0 flex-col bg-sidebar">
      {header}

      <div className="relative mx-3 mb-2 flex items-center gap-1 pt-1 pb-1">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => {const value=e.target.value;setQ(value);transitionUpdate(()=>setFilterQuery(value));}}
          placeholder={tr("Search chats")}
          aria-label={tr("Search chats")}
          className="h-8 rounded-lg border-0 bg-sidebar-accent/50 pl-7 text-[12px] focus-visible:border-border"
        />
        <DropdownMenu><DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant={scope!=="all"||showArchived?"secondary":"ghost"} aria-label={tr("Filter chats")}><ListFilter className="size-4"/></Button>
        </DropdownMenuTrigger><DropdownMenuContent align="end">
          {(["all","attention","waiting","failed","completed","running","pinned"] as const).map(value=><DropdownMenuItem key={value} onSelect={()=>setScope(value)}>
            {tr({all:"All chats",attention:"Inbox",waiting:"Waiting for you",failed:"Unseen errors",completed:"New replies",running:"Running",pinned:"Pinned"}[value])}{value===scope&&<Check className="ml-auto size-4"/>}
          </DropdownMenuItem>)}
          {archived>0&&<><DropdownMenuSeparator/><DropdownMenuItem onSelect={()=>setShowArchived(!showArchived)}>{tr(showArchived?"Hide archived":"Show archived")}</DropdownMenuItem></>}
        </DropdownMenuContent></DropdownMenu>
      </div>

      <div className="px-3"><Button variant="ghost" onClick={props.onHome} aria-current={props.homeActive ? "page" : undefined} className="sidebar-home-link mb-1 h-9 w-full justify-start gap-2 text-[13px] font-normal text-muted-foreground"><House className="size-3.5"/>{tr("Home")}</Button>
        <Button
          onClick={props.onNew}
          variant="outline"
          className="sidebar-new-chat h-9 w-full justify-start gap-2 border-0 bg-transparent px-3 text-[13px] font-normal text-foreground shadow-none hover:bg-sidebar-accent"
        >
          <Plus className="size-3.5 text-muted-foreground" /> {tr("New chat")}
        </Button>
        {props.onNewProject&&<Button variant="ghost" onClick={props.onNewProject} className="sidebar-new-chat h-9 w-full justify-start gap-2 px-3 text-[13px] font-normal"><FolderPlus className="size-3.5"/>{tr("New project")}</Button>}
      </div>

      <ScrollArea className="session-scroll min-h-0 min-w-0 flex-1">
        <nav className="workspace-sidebar-sections" aria-label={tr("Chats and projects")} onFocus={event => {
          const footer = footerRef.current;
          if (footer && event.target.getBoundingClientRect().bottom > footer.getBoundingClientRect().top) {
            event.target.scrollIntoView({ block: "end", inline: "nearest", behavior: "instant" });
          }
        }}>
          {pinned.length > 0 && <section aria-labelledby={headingId + "-pinned"}>
            <header className="workspace-sidebar-heading">{heading("pinned","Pinned")}</header>
            <div hidden={!expanded("pinned")} className="workspace-sidebar-rows">{pinned.map(renderSession)}</div>
          </section>}
          {navigation.projects.length>0&&<section aria-labelledby={headingId + "-projects"}>
            <header className="workspace-sidebar-heading">
              {heading("projects","Projects")}
            </header>
            <div hidden={!expanded("projects")} className="workspace-sidebar-rows">
              {navigation.projects.map(({ project, sessions }) => {
                const open = !!filterQuery || !closedProjects[project.id];
                return <Collapsible key={project.id} open={open}
                  onOpenChange={next => setClosedProjects(previous => ({ ...previous, [project.id]: !next }))}>
                  <div className="project-folder-row flex h-8 min-w-0 items-center gap-1 rounded-lg" data-drop-target={dropProject === project.id}
                    onDragOver={event => handleProjectDragOver(event, project)}
                    onDragLeave={event => {
                      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
                        setDropProject(current => current === project.id ? null : current);
                      }
                    }}
                    onDrop={event => {
                      const chat = draggedChat.current;
                      if (!chat || event.dataTransfer.getData(CHAT_DRAG_TYPE) !== chat.path) return;
                      event.preventDefault();
                      draggedChat.current = null;
                      setDropProject(null);
                      if (sidebarProjectForSession(chat, props.projects ?? [])?.id !== project.id) moveChat(chat.path, project.id);
                    }}>
                    <CollapsibleTrigger className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-[13px] text-muted-foreground" title={project.path}>
                      <ChevronRight className={`size-3 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
                      <FolderOpen className="size-3.5 shrink-0" />
                      <span className="truncate">{project.name}</span>
                    </CollapsibleTrigger>
                    {props.onNewProjectChat && <Button variant="ghost" size="icon-xs" aria-label={`New chat in ${project.name}`} onClick={() => props.onNewProjectChat?.(project.path)} className="project-new-chat mr-1 size-6 shrink-0 text-muted-foreground"><Plus className="size-3.5" /></Button>}
                  </div>
                  <CollapsibleContent>
                    {sessions.length > 0 && <div className="project-chat-branch workspace-sidebar-rows">{sessions.map(renderSession)}</div>}
                  </CollapsibleContent>
                </Collapsible>;
              })}
            </div>
          </section>}
          {(navigation.chats.length>0||props.loading||(!navigation.projects.length&&!pinned.length))&&<section aria-labelledby={headingId + "-chats"}>
            <header className="workspace-sidebar-heading">
              {heading("chats","Recent chats")}
            </header>
            <div hidden={!expanded("chats")}>
            {props.loading ? <SidebarChatsSkeleton/> :
              navigation.chats.length === 0 ? scope!=="all" ? <Empty compact title={tr("No chats in this filter")} action={{label:"All chats",onClick:()=>setScope("all")}}>{tr("Try another filter or search.")}</Empty> : filterQuery.trim() ?
                <Empty compact search title={tr("No matching chats")} action={{label:"Clear search",onClick:()=>{setQ("");setFilterQuery("");}}}>
                  {navigation.projects.length ? tr("Check the projects above or try another search.") : tr("Try a chat name or part of a message.")}
                </Empty> :
                <Empty compact title={tr("No chats here yet")}>{tr("Chats outside projects will appear here.")}</Empty> :
                <div className="workspace-sidebar-chat-groups">{navigation.chats.map(group => (
                  <div key={group.label}>
                    <p className="workspace-sidebar-date">{tr(group.label)}</p>
                    <div className="workspace-sidebar-rows">{group.items.map(renderSession)}</div>
                  </div>
                ))}</div>}
            </div>
          </section>}
        </nav>
      </ScrollArea>

      <div ref={footerRef} className="session-sidebar-footer">
        <Button variant="ghost" onClick={props.onOpenSettings} className="session-sidebar-footer-button mr-auto justify-start gap-2 px-3 text-[13px] font-normal">
          <Settings2 className="size-4" /> {tr("Settings")}
        </Button>
        {NAV.filter(item => item.key !== "settings").map(item => (
          <Tooltip key={item.key}>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="session-sidebar-footer-button"
                onClick={() => nav(item.key)} aria-label={tr(item.label)}>
                <item.icon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{tr(item.label)}</TooltipContent>
          </Tooltip>
        ))}
      </div>

      {/* change directory */}
      <Dialog open={cwdOpen} onOpenChange={setCwdOpen}>
        <DialogContent className="max-w-md gap-0 p-0">
          <DialogHeader className="border-b border-border px-4 py-3">
            <DialogTitle className="text-[13px]">{tr("Change working directory")}</DialogTitle>
            <DialogDescription className="text-[11.5px]">
              {tr("New sessions start in this folder. The current session keeps its own cwd.")}
            </DialogDescription>
          </DialogHeader>
          <div className="p-4">
            <Input
              autoFocus
              value={cwdDraft}
              onChange={(e) => setCwdDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setCwdOpen(false);
                  props.onChangeCwd(cwdDraft);
                }
              }}
              className="font-mono text-[12px]"
              aria-label={tr("Working directory")}
            />
          </div>
          <DialogFooter className="flex-row justify-end gap-2 border-t border-border px-4 py-3">
            <Button variant="ghost" size="sm" onClick={() => setCwdOpen(false)} className="text-[12px]">
              {tr("Cancel")}
            </Button>
            <Button
              size="sm"
              className="text-[12px]"
              onClick={() => {
                setCwdOpen(false);
                props.onChangeCwd(cwdDraft);
              }}
            >
              {tr("Use directory")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* rename */}
      <Dialog open={!!renaming} onOpenChange={(v) => !v && setRenaming(null)}>
        <DialogContent className="max-w-md gap-0 p-0">
          <DialogHeader className="border-b border-border px-4 py-3">
            <DialogTitle className="text-[13px]">{tr("Rename session")}</DialogTitle>
            <DialogDescription className="text-[11.5px]">
              {tr("The name is written into the session file by pi itself.")}
            </DialogDescription>
          </DialogHeader>
          <div className="p-4">
            <Input
              autoFocus
              value={renaming?.value ?? ""}
              placeholder={tr("Session name")}
              onChange={(e) => setRenaming((r) => (r ? { ...r, value: e.target.value } : r))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && renaming) {
                  props.onRename(renaming.session, renaming.value.trim());
                  setRenaming(null);
                }
              }}
              aria-label={tr("Session name")}
            />
          </div>
          <DialogFooter className="flex-row justify-end gap-2 border-t border-border px-4 py-3">
            <Button variant="ghost" size="sm" onClick={() => setRenaming(null)} className="text-[12px]">
              {tr("Cancel")}
            </Button>
            <Button
              size="sm"
              className="text-[12px]"
              onClick={() => {
                if (renaming) props.onRename(renaming.session, renaming.value.trim());
                setRenaming(null);
              }}
            >
              {tr("Save name")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* delete confirm */}
      <Dialog open={!!deleting} onOpenChange={(v) => !v && setDeleting(null)}>
        <DialogContent className="max-w-md gap-0 p-0">
          <DialogHeader className="border-b border-border px-4 py-3">
            <DialogTitle className="text-[13px]">{tr("Delete session")}</DialogTitle>
            <DialogDescription className="text-[11.5px]">
              {tr("This removes the session file from disk. It cannot be undone.")}
            </DialogDescription>
          </DialogHeader>
          <div className="truncate px-4 py-3 font-mono text-[11.5px] text-fog-300">
            {deleting?.name || deleting?.preview?.slice(0, 80) || deleting?.id}
          </div>
          <DialogFooter className="flex-row justify-end gap-2 border-t border-border px-4 py-3">
            <Button variant="ghost" size="sm" onClick={() => setDeleting(null)} className="text-[12px]">
              {tr("Cancel")}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="text-[12px]"
              onClick={() => {
                if (deleting) props.onDelete(deleting);
                setDeleting(null);
              }}
            >
              {tr("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
