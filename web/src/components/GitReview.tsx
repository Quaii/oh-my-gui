import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { GitBranch, RefreshCw } from "lucide-react";
import { tr, localMessage } from "@/lib/language";
import { post } from "../lib/api";
import type { ChatState } from "../lib/store";
import type { ReviewRequest, ReviewScope, WorkspaceReview } from "../../../server/src/workspace-review";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { Input } from "./ui/input";
import { ReviewThreads } from "./ReviewThreads";
import { GitHubPublish, type PullDraft } from "./GitHubPublish";
import { RepositoryTools } from "./RepositoryTools";
import { useOpenFile } from "../lib/file-workspace";
import { GitDiffLines } from "./GitDiffLines";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "./ui/select";

export type ReviewDraft = { comments: Record<number, string>; message: string; review?: WorkspaceReview; pull?: PullDraft; publishedPullUrl?: string; commitSaved?: boolean };
type Props = {
  chat: ChatState;
  draft: ReviewDraft;
  setDraft: Dispatch<SetStateAction<ReviewDraft>>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  close: () => void;
  onWorkspace: (path: string) => void;
  showWorktrees?: boolean;
};

const scopes: Record<ReviewScope, string> = {
  all: "All changes", unstaged: "Unstaged", staged: "Staged", last: "Last commit", branch: "Compare branch",
};
const endpoint = "/api/workspace-review";
type SavedNotes = { snapshot: string; scope: ReviewScope; compare?: string; filtered: boolean; comments: Record<number, string> };

function layoutPreference(name: string, fallback: boolean) {
  try {
    const value = localStorage.getItem("ompfe.diff." + name);
    return value == null ? fallback : value === "true";
  } catch { return fallback; }
}

function saveLayout(name: string, enabled: boolean) {
  try { localStorage.setItem("ompfe.diff." + name, String(enabled)); } catch { /* Memory-only host. */ }
}

function readNotes(key?: string): SavedNotes | undefined {
  if (!key) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (saved && Object.hasOwn(scopes, saved.scope) && typeof saved.snapshot === "string" &&
        typeof saved.comments === "object" && saved.comments && Object.entries(saved.comments).every(
          ([line, text]) => /^\d+$/.test(line) && typeof text === "string")) return saved;
  } catch { /* Session storage may be unavailable. */ }
}

function lineNote(lines: string[], number: number, text: string) {
  let hunk = "";
  let file = "";
  for (let i = number; i >= 0; i--) {
    if (lines[i].startsWith("diff --git ")) { file = lines[i]; break; }
    if (!hunk && lines[i].startsWith("@@ ")) hunk = lines[i];
  }
  return [...new Set([file, hunk, lines[number]].filter(Boolean)), text].join("\n");
}

export function GitReview({ showWorktrees, chat, draft, setDraft, busy, setBusy, close, onWorkspace }: Props) {
  const { comments, message, review } = draft;
  const { key } = chat;
  const openFile = useOpenFile();
  const [confirmRemoval, setConfirmRemoval] = useState("");
  const sessionId = chat.state?.sessionId;
  const scopeLifetime = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    scopeLifetime.current = {};
    return () => { scopeLifetime.current = undefined; };
  }, [key, sessionId]);
  const notesKey = sessionId && chat.state?.persistent === true ? "omg:review:" + sessionId : undefined;
  const [saved, setSaved] = useState(() => review && Object.keys(comments).length ? undefined : readNotes(notesKey));
  const [scope, setScope] = useState<ReviewScope>(saved?.scope ?? review?.scope ?? "all");
  const [base, setBase] = useState("");
  const [branchName, setBranchName] = useState("");
  const [compare, setCompare] = useState(saved?.compare ?? review?.compareBranch ?? "");
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(saved?.filtered ?? review?.ignoreWhitespace ?? false);
  const [split, setSplit] = useState(() => layoutPreference("split", false));
  const [wrap, setWrap] = useState(() => layoutPreference("wrap", true));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [line, setLine] = useState<number>();
  const [limit, setLimit] = useState(400);
  const [fileLimit, setFileLimit] = useState(100);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const lines = useMemo(() => review?.diff.split("\n") ?? [], [review?.diff]);
  const notes = Object.entries(comments).filter(([, text]) => text.trim());
  const dirty = notes.length > 0;
  const [reopeningNotes] = useState(dirty);
  const locked = busy || loading || dirty;
  const restricted = chat.state?.toolPolicy?.mode === "readOnly" || !!chat.state?.toolPolicy?.planning;
  const readOnly = restricted || ignoreWhitespace || scope === "branch" || scope === "last";
  const target = !restricted && !chat.state?.isolatedCheckout && key && sessionId && review?.github ? {
    chatKey: key, sessionId, repository: review.github, branch: review.branch, commit: review.commit, busy, setBusy,
  } : undefined;
  const actions = useMemo(() => new Map<number, string>(review?.hunks.filter(h => h.end <= limit).map(h => [h.line, h.file])), [review, limit]);

  function clearNotes() {
    setSaved(undefined);
    if (notesKey) try { sessionStorage.removeItem(notesKey); } catch { /* Memory-only host. */ }
  }

  useEffect(() => {
    // Keep only user-authored notes. Never store repository contents or the diff.
    if (!notesKey || !review || saved || loading) return;
    if (!dirty) { clearNotes(); return; }
    try {
      sessionStorage.setItem(notesKey, JSON.stringify({
        snapshot: review.snapshot, scope: review.scope, compare: review.compareBranch,
        filtered: review.ignoreWhitespace, comments,
      }));
    } catch { setNotice(tr("Notes are available in this chat only. Copy them before leaving.")); }
  }, [comments, notesKey, saved, review, loading, dirty]);

  useEffect(() => {
    // Annotations refer to a specific snapshot, including after reopening the dialog.
    if (reopeningNotes && !refresh) { setLoading(false); return; }
    let ignore = false;
    setLoading(true);
    setError("");
    setConfirm(false);
    setLine(undefined);
    setConfirmRemoval("");
    setLimit(400);
    setFileLimit(100);
    setBase("");
    setDraft(old => ({ ...old, review: undefined, comments: {} }));
    post<WorkspaceReview>(endpoint, { key, sessionId, scope, base: scope === "branch" ? compare : undefined, ignoreWhitespace })
      .then(result => {
        if (ignore) return;
        const recover = saved?.snapshot === result.snapshot;
        setDraft(old => ({ ...old, review: result, comments: recover && saved ? saved.comments : {} }));
        if (recover) { setSaved(undefined); setNotice(tr("Review notes restored.")); }
      })
      .catch(e => { if (!ignore) setError(e.message); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [scope, refresh, key, sessionId, setDraft, reopeningNotes, compare, ignoreWhitespace]);

  async function change(request: ReviewRequest) {
    if (!review || locked || (readOnly && request.action)) return;
    const actionOwner = scopeLifetime.current;
    setBusy(true);
    setConfirm(false);
    setError("");
    setNotice("");
    try {
      const result = await post(endpoint, { key, sessionId, scope, snapshot: review.snapshot, ...request });
      setConfirmRemoval("");
      if (result.maintained) setNotice(tr("Worktree updated."));
      if (request.action === "resolve") setNotice(tr("Resolution staged."));
      if (result.destination) {
        if (actionOwner && scopeLifetime.current === actionOwner) onWorkspace(result.destination);
        return;
      }
      if (request.action === "commit") {
        setDraft(old => ({ ...old, message: "", commitSaved: true }));
      } else if (request.hunk !== undefined) {
        setNotice(tr(request.action === "stage" ? "Hunk staged." : "Hunk unstaged."));
      }
      setRefresh(n => n + 1);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  function noteText() {
    return notes.map(([index, text]) => lineNote(lines, Number(index), text)).join("\n\n");
  }

  function attach() {
    const event = new CustomEvent("omp:composer-context", { cancelable: true,
      detail: { label: tr("Git review notes"), text: noteText(), chatKey: key ?? undefined },
    });
    if (window.dispatchEvent(event)) {
      setError(tr("Could not attach the notes. Check the draft or copy them instead."));
      return;
    }
    clearNotes();
    setDraft(old => ({ ...old, comments: {}, review: undefined }));
    close();
  }

  const files = useMemo(() => {
    if (!review || scope === "last" || scope === "branch") return [];
    return review.files.filter(file => scope === "all" || file[scope] || file.conflict);
  }, [review, scope]);

  return <div className="space-y-3 text-sm">
    <div className="flex flex-wrap items-center gap-1">
      {(Object.keys(scopes) as ReviewScope[]).filter(id => id !== "branch").map(id => <Button key={id} size="sm"
        variant={scope === id ? "secondary" : "ghost"} aria-pressed={scope === id} disabled={locked}
        onClick={() => { if (id !== scope) { setNotice(""); setScope(id); setRefresh(n => n + 1); } }}>{tr(scopes[id])}</Button>)}
      {review && !!review.branches.length && <Select value={scope === "branch" ? compare : ""} disabled={locked}
        onValueChange={name => { setCompare(name); setScope("branch"); setRefresh(n => n + 1); setNotice(""); }}>
        <SelectTrigger size="sm" className="max-w-48" aria-label={tr("Compare with branch")}><SelectValue placeholder={tr("Compare branch")}/></SelectTrigger>
        <SelectContent>{review.branches.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
      </Select>}
      <Button className="ml-auto" variant="ghost" size="icon-sm" disabled={locked} aria-label={tr("Refresh diff")}
        onClick={() => { setNotice(""); setRefresh(n => n + 1); }}><RefreshCw className={loading ? "animate-spin" : ""}/></Button>
    </div>
    {error && <p role="alert" className="whitespace-pre-wrap break-words text-destructive">{localMessage(error)}</p>}
    {saved && !loading && <details className="space-y-2 rounded-xl bg-muted p-3" open>
      <summary>{tr("Saved notes refer to an earlier diff. Copy them before starting a new review.")}</summary>
      <pre className="max-h-36 select-text overflow-auto whitespace-pre-wrap text-xs">{Object.values(saved.comments).join("\n\n")}</pre>
      <Button size="xs" variant="outline" onClick={clearNotes}>{tr("Discard earlier notes")}</Button>
    </details>}
    {(notice || draft.commitSaved) && <p role="status">{notice || tr("Committed locally.")}</p>}
    {draft.publishedPullUrl && <div className="flex items-center justify-between gap-2 rounded-lg bg-muted p-3 text-xs">
      <a className="underline" target="_blank" rel="noreferrer" href={draft.publishedPullUrl}>{tr("View on GitHub")}</a>
      <Button size="xs" variant="ghost" onClick={() => setDraft(old => ({ ...old, publishedPullUrl: undefined }))}>{tr("Dismiss")}</Button>
    </div>}
    {loading && <p role="status" className="text-muted-foreground">{tr("Reading changes…")}</p>}
    <RepositoryTools key={sessionId} chatKey={key} sessionId={sessionId} commit={review?.commit} locked={locked || !!message.trim()}
      openFile={path => {close(); openFile(path);}} onWorkspace={onWorkspace}/>
    {review && !loading && <>
      {!draft.publishedPullUrl && target?.branch && <GitHubPublish target={target} pullDraft={draft.pull}
        update={pull => setDraft(old => ({ ...old, pull }))}
        onPullPublished={url => setDraft(old => ({ ...old, pull: undefined, publishedPullUrl: url }))}/>}
      {restricted && <p className="text-xs text-muted-foreground">{tr("Git changes are disabled in read-only and plan modes.")}</p>}
      <details open={showWorktrees || undefined} className="rounded-xl bg-muted p-3">
        <summary className="cursor-pointer"><GitBranch className="mx-1 inline size-4"/>
          {review.branch || tr("Detached HEAD")} · {review.commit.slice(0, 8)} · {tr("Worktrees")}</summary>
        <div className="mt-3 space-y-3">
          {review.files.length > 0 && <p className="text-sm">{review.files.length} {tr("uncommitted files in this worktree. A new worktree starts from the selected commit.")}</p>}
          {review.worktrees.map(tree => <div key={tree.directory} className="flex flex-wrap items-center justify-between gap-2">
            {!restricted && !tree.current && !tree.main && <div className="order-last flex items-center gap-2">
              <Button size="xs" variant="ghost" disabled={locked} onClick={() => void change({
                maintenance: tree.locked ? "unlock" : "lock", target: tree.directory, expectedBranch: tree.branch, expectedHead: tree.head,
              })}>{tr(tree.locked ? "Unlock" : "Lock")}</Button>
              {!tree.locked && tree.branch && <Button size="xs" variant="ghost" disabled={locked}
                onClick={() => setConfirmRemoval(confirmRemoval === tree.directory ? "" : tree.directory)}>{tr(confirmRemoval === tree.directory ? "Cancel" : "Remove…")}</Button>}
            </div>}
            {confirmRemoval === tree.directory && <div className="order-last basis-full rounded-lg bg-background p-3">
              <p className="mb-2 break-all text-xs">{tr("Remove this clean checkout from disk? The branch and conversation history remain. Saved chats will lose their working folder.")} {tree.directory}</p>
              <Button size="sm" variant="destructive" disabled={locked || restricted} onClick={() => void change({
                maintenance: "remove", target: tree.directory, expectedBranch: tree.branch, expectedHead: tree.head,
              })}>{tr("Remove clean worktree")}</Button>
            </div>}
            <div className="min-w-0"><p className="truncate">{tree.branch || tr("Detached HEAD")}
              {tree.commit && <code className="ms-2 text-xs text-muted-foreground">{tree.commit}</code>}
              {tree.locked && <span className="ms-2 text-xs">{tr("Locked")}</span>}</p>
              <p className="truncate text-xs text-muted-foreground" title={tree.directory}>{tree.directory}</p></div>
            {tree.current ? tr("Current") : <Button size="sm" variant="outline" disabled={locked || !!message.trim()}
              onClick={() => onWorkspace(tree.directory)}>{tr("New chat here")}</Button>}
          </div>)}
          <p className="text-xs text-muted-foreground">{tr("Create a new branch in a sibling folder. Uncommitted edits stay here. The worktree remains on disk after closing the chat.")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={base || ":HEAD"} onValueChange={value => setBase(value === ":HEAD" ? "" : value)} disabled={locked}>
              <SelectTrigger size="sm" aria-label={tr("Start from")}><SelectValue/></SelectTrigger>
              <SelectContent><SelectItem value=":HEAD">{tr("Current commit")}</SelectItem>
                {review.branches.map(name => <SelectItem value={name} key={name}>{name}</SelectItem>)}</SelectContent>
            </Select>
            <Input className="h-8 min-w-32 flex-1 text-sm" aria-label={tr("New branch name")} disabled={locked}
              placeholder={tr("Branch name (optional)")} maxLength={100} value={branchName} onChange={event => setBranchName(event.target.value)}/>
            <Button size="sm" disabled={locked || restricted || !!message.trim()} onClick={() => void change({ create: true, base, branchName: branchName.trim() })}>
              {tr("Create worktree and open chat")}</Button>
          </div>
        </div>
      </details>
      {scope === "branch" && <p className="text-xs text-muted-foreground">
        {tr("Committed changes since the common ancestor with")} {compare} · {review.compareBase?.slice(0, 8)} → {review.commit.slice(0, 8)}
      </p>}
      {scope !== "last" && scope !== "branch" && <p className="text-xs text-muted-foreground">{tr("Includes edits outside this chat. File actions apply to the entire file. Open Staged or Unstaged to act on individual text hunks.")}</p>}
      <div className="flex flex-wrap items-center gap-1">
        <Button size="xs" variant={split ? "secondary" : "ghost"} aria-pressed={split} onClick={() => { saveLayout("split", !split); setSplit(!split); }}>{tr("Side by side")}</Button>
        <Button size="xs" variant={wrap ? "secondary" : "ghost"} aria-pressed={wrap} onClick={() => { saveLayout("wrap", !wrap); setWrap(!wrap); }}>{tr("Wrap lines")}</Button>
        <Button size="xs" variant={ignoreWhitespace ? "secondary" : "ghost"} aria-pressed={ignoreWhitespace} disabled={locked}
          onClick={() => { setIgnoreWhitespace(!ignoreWhitespace); setRefresh(n => n + 1); }}>{tr("Ignore whitespace")}</Button>
        {ignoreWhitespace && <span className="text-xs text-muted-foreground">{tr("Filtered view · read only")}</span>}
      </div>
      {files.some(item => item.conflict) && <p className="text-xs text-muted-foreground">{tr("Edit conflicts in Files, save, then refresh All changes here and stage each resolved text file.")}</p>}
      {files.length > 0 && <div className="max-h-40 overflow-auto rounded-xl bg-muted p-2">
        {files.slice(0, fileLimit).map(file => <div className="flex items-center gap-2 px-1 py-1" key={file.file}>
          <code className="whitespace-pre text-xs">{file.code}</code>
          <span className="min-w-0 flex-1 truncate" title={file.file}>{file.file}</span>
          {file.conflict && <>
            <span className="text-destructive">{tr("Conflict")}</span>
            <Button size="xs" variant="ghost" disabled={locked} onClick={() => {close(); openFile(file.file);}}>{tr("Open file")}</Button>
            {scope === "all" && <Button size="xs" variant="outline" disabled={locked || readOnly}
              onClick={() => void change({action: "resolve", file: file.file})}>{tr("Stage resolution")}</Button>}
          </>}
          {file.staged && scope !== "unstaged" && <Button variant="ghost" size="sm" disabled={locked || readOnly}
            onClick={() => void change({ action: "unstage", file: file.file })}>{tr("Unstage")}</Button>}
          {file.unstaged && scope !== "staged" && <Button variant="outline" size="sm" disabled={locked || readOnly}
            onClick={() => void change({ action: "stage", file: file.file })}>{file.staged ? tr("Stage full file") : tr("Stage")}</Button>}
        </div>)}
        {files.length > fileLimit && <Button size="sm" variant="ghost" onClick={() => setFileLimit(n => n + 100)}>{tr("Show more files")}</Button>}
      </div>}
      {review.diff ? <>
        <p className="text-xs text-muted-foreground">{dirty ? tr("Add your notes to the chat draft or clear them to refresh this review.") : tr("Select a line to add a review note.")}</p>
        <div className="max-h-[34vh] overflow-auto rounded-xl bg-muted font-mono text-xs">
          <GitDiffLines lines={lines} limit={limit} line={line} comments={comments} busy={busy} split={split} wrap={wrap}
            select={i => { setLine(i); setConfirm(false); }} actions={locked || readOnly ? new Map() : actions}
            apply={(hunk, file) => void change({ action: scope === "staged" ? "unstage" : "stage", hunk, file })}
            actionLabel={scope === "staged" ? "Unstage hunk" : "Stage hunk"} />
          {limit < lines.length && <Button variant="ghost" size="sm" onClick={() => setLimit(n => n + 400)}>{tr("Show more lines")}</Button>}
        </div>
        {line !== undefined && !saved && <Textarea aria-label={tr("Review note")} placeholder={tr("Add a note for this line")} value={comments[line] ?? ""}
          onChange={event => setDraft({ ...draft, comments: { ...comments, [line]: event.target.value } })}/>}
        {dirty && <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={attach}>{tr("Add to chat draft")} ({notes.length})</Button>
          <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(noteText())
            .then(() => setNotice(tr("Notes copied."))).catch(() => setError("Could not copy notes."))}>{tr("Copy notes")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, comments: {} })}>{tr("Clear notes")}</Button>
        </div>}
      </> : <p className="text-muted-foreground">{tr("No tracked differences in this view.")}</p>}
      {sessionId && chat.state?.persistent && <ReviewThreads key={sessionId} sessionId={sessionId} snapshot={review.snapshot} target={target}
        committed={!review.ignoreWhitespace && (review.scope === "last" || review.scope === "branch")} base={review.compareBase}
        commit={review.commit} comments={comments} lines={lines} clear={() => {
          clearNotes();
          setDraft(old => ({ ...old, comments: {} }));
        }} select={index => {
          setLimit(current => Math.max(current, index + 1));
          setLine(index);
          requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-review-line="' + index + '"]')?.scrollIntoView({block:"center"}));
        }}/>}
      {!readOnly && scope === "staged" && files.some(file => file.staged) && !files.some(file => file.conflict) &&
        <div className="space-y-2">
          <Textarea maxLength={2000} aria-label={tr("Commit message")} placeholder={tr("Commit message")} value={message}
            disabled={busy} onChange={event => { setConfirm(false); setDraft(old => ({ ...old, message: event.target.value, commitSaved: false })); }}/>
          {confirm && <p>{tr("Commit all staged files locally? Git hooks may run. Nothing will be pushed.")}</p>}
          <div className="flex gap-2">
            <Button size="sm" disabled={locked || !message.trim()}
              onClick={() => confirm ? void change({ action: "commit", message }) : setConfirm(true)}>
              {confirm ? tr("Confirm local commit") : tr("Commit staged files…")}</Button>
            {confirm && <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>{tr("Cancel")}</Button>}
          </div>
        </div>}
    </>}
  </div>;
}
