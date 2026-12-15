import { useState } from "react";
import { ExternalLink, FolderGit2, Search } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { tr } from "@/lib/language";
import { post } from "../lib/api";
import type { discoverRepositories } from "../../../server/src/repository-discovery";
import type { commitActivity } from "../../../server/src/github-activity";

type Props = {
  chatKey?: string | null;
  sessionId?: string;
  commit?: string;
  locked: boolean;
  onWorkspace: (path: string) => void;
  openFile: (path: string) => void;
};
type Repositories = Awaited<ReturnType<typeof discoverRepositories>>;
type Checks = Awaited<ReturnType<typeof commitActivity>>;

export function RepositoryTools({ chatKey, sessionId, commit, locked, openFile, onWorkspace }: Props) {
  const [query, setQuery] = useState("");
  const [contents, setContents] = useState(false);
  const [repos, setRepos] = useState<Repositories>();
  const [checks, setChecks] = useState<Checks>();
  const [loading, setLoading] = useState("");
  const [error, setError] = useState("");
  async function load(remoteInfo: boolean) {
    const identity = { key: chatKey, sessionId };
    setError("");
    setLoading(remoteInfo ? "github" : "local");
    try {
      if (remoteInfo) setChecks(await post<Checks>("/api/workspace-review", { ...identity, remoteInfo, expectedHead: commit }));
      else setRepos(await post<Repositories>("/api/workspace-review", { ...identity, discover: true, search: query, contents }));
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(""); }
  }
  return <details className="space-y-3 rounded-xl bg-muted p-3">
    <summary className="cursor-pointer"><FolderGit2 className="mx-1 inline size-4"/>{tr("Repositories and checks")}</summary>
    <p className="text-xs text-muted-foreground">{tr("Search across nested repositories. Hidden paths and common build folders are skipped. Text search covers UTF-8 files up to 2 MB.")}</p>
    <label className="flex items-center gap-2 text-xs">
      <input type="checkbox" checked={contents} disabled={!!loading} onChange={event => { setContents(event.target.checked); setRepos(undefined); }}/>
      {tr("Search file contents")}
    </label>
    <form className="flex items-center gap-2" onSubmit={event => {event.preventDefault(); if (!loading) void load(false);}}>
      <Input value={query} disabled={!!loading} onChange={event => { setQuery(event.target.value); setRepos(undefined); }} maxLength={120}
        aria-label={tr(contents ? "Find text" : "Find by file name")} placeholder={tr(contents ? "Text to find" : "Filename (optional)")}/>
      <Button type="submit" size="sm" disabled={!!loading}><Search/>{tr(loading === "local" ? "Scanning…" : query.trim() ? "Find files" : "Find repositories")}</Button>
    </form>
    {repos && <div className="max-h-48 space-y-1 overflow-auto break-all text-xs">
      {!repos.query && repos.directories.map(item => <div key={item.directory} className="flex items-center justify-between gap-2 p-1">
        <span>{item.label === "." ? item.directory : item.label}</span>
        {item.label === "." ? tr("Current") : <Button size="xs" variant="outline" disabled={locked} onClick={() => onWorkspace(item.directory)}>{tr("New chat here")}</Button>}
      </div>)}
      {repos.query && repos.matches.map(item => <button key={item.path + ":" + item.line} disabled={locked} className="block rounded p-1 text-left hover:bg-accent disabled:opacity-50"
        onClick={() => openFile(item.path)}><span className="text-muted-foreground">{item.repository} · </span>{item.file}
        {item.line && <> · {item.line}<code className="block whitespace-pre-wrap">{item.snippet}</code></>}</button>)}
      {!(repos.query ? repos.matches : repos.directories).length && <p>{tr("No matches in scanned folders.")}</p>}
      {repos.truncated && <p className="text-muted-foreground">{tr("Scan limit reached. Open a smaller project to see more.")}</p>}
    </div>}
    {commit && <div className="space-y-2 text-xs">
      <Button size="sm" variant="outline" disabled={!!loading} onClick={() => void load(true)}>
        {tr(loading === "github" ? "Loading…" : "Load GitHub PRs and checks")} · {commit.slice(0, 8)}
      </Button>
      <p className="text-muted-foreground">{tr("Reads GitHub for this commit using your Git login if available.")}</p>
      {checks && checks.commit === commit && <div className="max-h-48 space-y-2 overflow-auto">
        {!checks.pulls.length && <p>{tr("No linked pull requests.")}</p>}
        {checks.pulls.map(pr => <a key={pr.number} target="_blank" rel="noreferrer" className="block hover:underline"
          href={"https://github.com/" + checks.repo + "/pull/" + pr.number}>
          #{pr.number} · {pr.title} · {pr.state} <ExternalLink className="inline size-3"/></a>)}
        <p>{tr("Checks")} · {checks.checks.length} / {checks.totalChecks}</p>
        {checks.checks.map(item => <a key={item.id} target="_blank" rel="noreferrer" className="block hover:underline"
          href={"https://github.com/" + checks.repo + "/runs/" + item.id}>
          {item.name} · {item.status} <ExternalLink className="inline size-3"/></a>)}
      </div>}
    </div>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </details>;
}
