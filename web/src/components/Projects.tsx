import { tr } from "@/lib/language";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {HorizontalCarousel} from "./HorizontalCarousel";

import { GithubLogo as Github } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { FolderPlus, FolderOpen, LoaderCircle, GitPullRequest, Network } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { RepositorySkeleton } from "@/components/ui/loading-shapes";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { useRemote, Notice } from "./settings/ManagementShared";
import { post } from "@/lib/api";
import {FolderBrowser} from './FolderBrowser';

const mountsKey = "omp.mounted-workspaces.v1";
function savedMounts(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(mountsKey) || "[]");
    return Array.isArray(saved) ? saved.filter(path => typeof path === "string" && path).slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function ProjectDialog({
  open,
  onOpenChange,
  cwd,
  onCreated,
  onCloseFocus,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  cwd: string;
  onCreated: (path: string) => void;
  onCloseFocus: () => void;
}) {
  const [mode, setMode] = useState("new");
  const [name, setName] = useState("");
  const [localFolder, setLocalFolder] = useState(cwd);
  const [mount, setMount] = useState("");
  const [saved, setSaved] = useState(savedMounts);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState("");
  const remote = mode === "mounted";
  const location = remote ? mount : localFolder;
  function setLocation(value: string) {
    if (remote) setMount(value);
    else setLocalFolder(value);
    setChecked("");
    setError("");
  }
  function remember(paths: string[]) {
    setSaved(paths);
    try {
      localStorage.setItem(mountsKey, JSON.stringify(paths));
    } catch {
      // Storage may be disabled. Keep the list available for this session.
    }
  }
  const [error, setError] = useState("");
  const [opening, setBusy] = useState(false),
    [picking, setPicking] = useState(false),
    [browsing, setBrowsing] = useState(false);
  const busy = opening || checking;
  useEffect(() => {
    if (open) {
      setLocalFolder(cwd);
      setMount("");
      setChecked("");
      setName("");
      setError("");
      setBrowsing(false);
    }
  }, [open, cwd]);
  async function checkMount() {
    setChecking(true);
    setError("");
    setChecked("");
    try {
      await post("/api/projects/check-mount", { path: mount });
      setChecked(mount);
    } catch (error: any) {
      setError(error.message);
    } finally {
      setChecking(false);
    }
  }
  async function browse() {
    setError("");
    if (!window.__OMP_DESKTOP__) {
      setBrowsing(true);
      return;
    }
    setPicking(true);
    try {
      const selected = await post<{ path: string | null }>(
        "/api/desktop/folder",
        { directory: location || cwd },
      );
      if (selected.path) setLocation(selected.path);
    } catch (error: any) {
      setError(error.message);
    } finally {
      setPicking(false);
    }
  }
  async function submit(folder: string) {
    if (busy || picking || browsing) return;
    setBusy(true);
    setChecked("");
    setError("");
    try {
      const result = await post("/api/projects", {
        mode,
        ...(mode === "new" ? { name, parent: folder } : { path: folder }),
      });
      if (remote) remember([result.project.path, ...saved.filter(path => path !== result.project.path)].slice(0, 20));
      onCreated(result.project.path);
      onOpenChange(false);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !busy && !picking && onOpenChange(v)}
    >
      <DialogContent onCloseAutoFocus={event => { event.preventDefault(); onCloseFocus(); }} className="project-dialog max-h-[calc(100dvh-40px)] gap-6 overflow-y-auto rounded-xl p-6 sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="text-xl font-medium">
            {mode === "new" ? tr("Create a project") : tr("Open a project")}
          </DialogTitle>
          <DialogDescription>
            {mode === "new"
              ? tr("Start with a new folder for your work")
              : remote
                ? tr("Use a mounted network share or SSHFS folder. Pi and terminal commands run on this computer.")
                : tr("Use a folder that is already on this computer")}
          </DialogDescription>
        </DialogHeader>
        <Tabs
          value={mode}
          onValueChange={(v) => {
            if (busy || picking) return;
            setMode(v);
            setChecked("");
            setError("");
            setBrowsing(false);
          }}
        >
          <TabsList className="grid h-12 grid-rows-1 overflow-hidden w-full grid-cols-3 rounded-xl bg-secondary/65 p-1">
            <TabsTrigger
              disabled={busy || picking}
              value="new"
              className="h-full min-w-0 gap-2 rounded-lg text-[13px] max-[400px]:[&_svg]:hidden"
            >
              <FolderPlus className="size-4" />
              {tr("Create")}
            </TabsTrigger>
            <TabsTrigger
              disabled={busy || picking}
              value="existing"
              className="h-full min-w-0 gap-2 rounded-lg text-[13px] max-[400px]:[&_svg]:hidden"
            >
              <FolderOpen className="size-4" />
              {tr("Existing")}
            </TabsTrigger>
            <TabsTrigger
              disabled={busy || picking}
              value="mounted"
              className="h-full min-w-0 gap-2 rounded-lg text-[13px] max-[400px]:[&_svg]:hidden"
            >
              <Network className="size-4" />
              {tr("Mounted")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Notice error={error} />
        <form className="min-w-0 space-y-5" onSubmit={e => { e.preventDefault(); void submit(location); }}>
          {remote && saved.length > 0 && !browsing && (
            <section className="space-y-2">
              <h3 className="text-[13px] font-medium">{tr("Saved mounted folders")}</h3>
              <div className="max-h-36 overflow-y-auto">
                {saved.map(path => (
                  <div key={path} className="flex items-center gap-1">
                    <Button type="button" variant="ghost" size="sm" title={path}
                      disabled={busy || picking} className="min-w-0 flex-1 justify-start"
                      onClick={() => setLocation(path)}>
                      <span className="truncate">{path}</span>
                    </Button>
                    <Button type="button" variant="outline" size="sm" disabled={busy || picking}
                      onClick={() => { setLocation(path); void submit(path); }}>
                      {tr("Open folder")}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" disabled={busy || picking}
                      onClick={() => remember(saved.filter(value => value !== path))}>
                      {tr("Forget")}
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          )}
          {mode === "new" && (
            <label className="flex flex-col gap-2.5 text-[13px] font-medium">
              {tr("Project name")}
              <Input
                required
                disabled={busy || picking}
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr("My project")}
                className="h-11 rounded-lg"
              />
            </label>
          )}
          <div className="space-y-2.5">
            <label htmlFor="project-folder" className="text-[13px] font-medium">
              {mode === "new" ? tr("Parent folder") : tr("Folder path")}
            </label>
            <div className="flex gap-2">
              <Input
                id="project-folder"
                required
                disabled={busy || picking}
                autoFocus={mode !== "new"}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={remote ? tr("Mounted folder path") : tr("Choose a folder")}
                className="h-11 min-w-0 flex-1 rounded-lg"
              />
              <Button
                type="button"
                variant="outline"
                disabled={busy || picking}
                className="h-11 shrink-0"
                onClick={() => void browse()}
              >
                {picking ? (
                  <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <FolderOpen className="size-4" />
                )}
                {picking ? tr("Choosing…") : tr("Browse…")}
              </Button>
            </div>
          </div>
          {browsing && (
            <FolderBrowser
              initial={location || cwd}
              onChoose={(path) => {
                setLocation(path);
                setBrowsing(false);
              }}
              onCancel={() => setBrowsing(false)}
            />
          )}
          {remote && !browsing && (
            <div className="flex items-center gap-3 text-xs">
              <Button type="button" variant="outline" size="sm" onClick={() => void checkMount()}
                disabled={busy || picking || !mount.trim()}>
                {checking ? tr("Checking…") : tr("Check access")}
              </Button>
              <span role="status">{checked && checked === mount && tr("Folder accessible")}</span>
            </div>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {mode === "new"
              ? `Creates “${name.trim() || "My project"}” inside the selected folder`
              : remote
                ? tr("Mount the folder in your operating system first. Opening saves its path here. Forget removes the shortcut only.")
                : tr("The project uses the folder name. Existing files stay where they are.")}
          </p>
          <Button
            type="submit"
            disabled={
              busy ||
              picking ||
              browsing ||
              !location.trim() ||
              (mode === "new" && !name.trim())
            }
            className="h-11 w-full rounded-lg bg-foreground text-background hover:bg-foreground/90"
          >
            {opening && <LoaderCircle className="size-4 animate-spin" />}
            {opening
              ? tr("Opening…")
              : mode === "new"
                ? tr("Create project")
                : tr("Open project")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectActivity({cwd,activityData}:{cwd:string;activityData?:any}) {
 const remote=useRemote(activityData?null:`/api/project?cwd=${encodeURIComponent(cwd)}`);
 const {data,loading,error}=activityData?{data:activityData,loading:false,error:""}:remote;
 const owner=data?.owner,contributors=(data?.contributors||[]).filter((person:any)=>person.login?.toLowerCase()!==owner?.login?.toLowerCase());
 const person=(person:any,role:string)=><a key={person.login} href={person.url||`https://github.com/${encodeURIComponent(person.login)}`} target="_blank" rel="noreferrer" className="repo-person" title={role==='Owner'?`${person.login} · Owner`:`${person.login} · ${person.contributions} contributions`}><img draggable={false} src={person.avatar_url} alt="" className="size-7 shrink-0 rounded-full"/><span className="text-xs">{person.login}</span></a>;
 return <section className="project-activity rounded-xl p-0"><div className="mb-4 flex items-center gap-2 text-sm font-medium"><Github className="size-4"/>{tr("GitHub")}{data?.repository&&<a href={`https://github.com/${data.repository}`} target="_blank" rel="noreferrer" className="ml-auto truncate text-xs text-muted-foreground hover:text-foreground">{data.repository}</a>}</div><SkeletonReveal loading={loading} skeleton={<RepositorySkeleton/>} label={tr("Loading GitHub activity")}><Notice title={tr("Couldn’t load GitHub activity")} error={error} retry={activityData ? undefined : remote.refresh}/>{data?.reason&&<p className="text-xs leading-relaxed text-muted-foreground">{data.reason}</p>}{data?.authenticated&&<div className="space-y-4"><dl className="flex items-center justify-between gap-3 text-xs"><dt className="text-muted-foreground">{tr("Branch")}</dt><dd className="truncate" title={data.branch}>{data.branch||tr("Detached HEAD")}</dd></dl>{(owner||contributors.length>0)&&<HorizontalCarousel label={tr("Repository owner and contributors")} className="repo-people">{owner&&<div className="repo-people-group"><span className="repo-people-label">{tr("Owner")}</span>{person(owner,'Owner')}</div>}{owner&&contributors.length>0&&<div role="separator" aria-orientation="vertical" className="repo-people-separator"/>}{contributors.length>0&&<div className="repo-people-group"><span className="repo-people-label">{tr("Contributors")}</span><div className="flex gap-4">{contributors.map((entry:any)=>person(entry,'Contributor'))}</div></div>}</HorizontalCarousel>}<div className="space-y-3">{data.issues?.slice(0,6).map((issue:any)=><a key={issue.number} href={issue.url} target="_blank" rel="noreferrer" className="flex gap-2 text-xs hover:text-primary"><GitPullRequest className="size-3.5 shrink-0 text-muted-foreground"/><span>{issue.title}<span className="ml-1 text-muted-foreground">#{issue.number}</span></span></a>)}{!data.issues?.length&&<p className="text-xs text-muted-foreground">{tr("No open issues.")}</p>}</div></div>}</SkeletonReveal></section>;
}
