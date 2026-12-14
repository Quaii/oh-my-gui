import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { GitBranch, RefreshCw } from "lucide-react";
import { tr, localMessage } from "@/lib/language";
import { post } from "../lib/api";
import type { ChatState } from "../lib/store";
import type { ReviewRequest, ReviewScope, WorkspaceReview } from "../../../server/src/workspace-review";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "./ui/select";

export type ReviewDraft = { comments: Record<number, string>; message: string; review?: WorkspaceReview };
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
  all: "All changes", unstaged: "Unstaged", staged: "Staged", last: "Last commit",
};
const endpoint = "/api/workspace-review";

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
  const sessionId = chat.state?.sessionId;
  const [scope, setScope] = useState<ReviewScope>(review?.scope ?? "all");
  const [base, setBase] = useState("");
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

  useEffect(() => {
    // Annotations refer to a specific snapshot, including after reopening the dialog.
    if (reopeningNotes && !refresh) { setLoading(false); return; }
    let ignore = false;
    setLoading(true);
    setError("");
    setConfirm(false);
    setLine(undefined);
    setLimit(400);
    setFileLimit(100);
    setBase("");
    setDraft(old => ({ ...old, review: undefined, comments: {} }));
    post<WorkspaceReview>(endpoint, { key, sessionId, scope })
      .then(result => { if (!ignore) setDraft(old => ({ ...old, review: result })); })
      .catch(e => { if (!ignore) setError(e.message); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [scope, refresh, key, sessionId, setDraft, reopeningNotes]);

  async function change(request: ReviewRequest) {
    if (!review || locked) return;
    setBusy(true);
    setConfirm(false);
    setError("");
    setNotice("");
    try {
      const result = await post(endpoint, { key, sessionId, scope, snapshot: review.snapshot, ...request });
      if (result.destination) { onWorkspace(result.destination); return; }
      if (request.action === "commit") {
        setDraft(old => ({ ...old, message: "" }));
        setNotice(tr("Committed locally."));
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
    setDraft(old => ({ ...old, comments: {}, review: undefined }));
    close();
  }

  const files = useMemo(() => {
    if (!review || scope === "last") return [];
    return review.files.filter(file => scope === "all" || file[scope] || file.conflict);
  }, [review, scope]);

  return <div className="space-y-3 text-sm">
    <div className="flex flex-wrap items-center gap-1">
      {(Object.keys(scopes) as ReviewScope[]).map(id => <Button key={id} size="sm"
        variant={scope === id ? "secondary" : "ghost"} aria-pressed={scope === id} disabled={locked}
        onClick={() => { if (id !== scope) { setNotice(""); setScope(id); setRefresh(n => n + 1); } }}>{tr(scopes[id])}</Button>)}
      <Button className="ml-auto" variant="ghost" size="icon-sm" disabled={locked} aria-label={tr("Refresh diff")}
        onClick={() => { setNotice(""); setRefresh(n => n + 1); }}><RefreshCw className={loading ? "animate-spin" : ""}/></Button>
    </div>
    {error && <p role="alert" className="whitespace-pre-wrap break-words text-destructive">{localMessage(error)}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status" className="text-muted-foreground">{tr("Reading changes…")}</p>}
    {review && !loading && <>
      <details open={showWorktrees || undefined} className="rounded-xl bg-muted p-3">
        <summary className="cursor-pointer"><GitBranch className="mx-1 inline size-4"/>
          {review.branch || tr("Detached HEAD")} · {review.commit.slice(0, 8)} · {tr("Worktrees")}</summary>
        <div className="mt-3 space-y-3">
          {review.files.length > 0 && <p className="text-sm">{review.files.length} {tr("uncommitted files in this worktree. A new worktree starts from the selected commit.")}</p>}
          {review.worktrees.map(tree => <div key={tree.directory} className="flex items-center justify-between gap-3">
            <div className="min-w-0"><p className="truncate">{tree.branch || tr("Detached HEAD")}</p>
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
            <Button size="sm" disabled={locked || !!message.trim()} onClick={() => void change({ create: true, base })}>
              {tr("Create worktree and open chat")}</Button>
          </div>
        </div>
      </details>
      {scope !== "last" && <p className="text-xs text-muted-foreground">{tr("Includes edits outside this chat. Untracked files appear by name. Stage and unstage apply to the whole file.")}</p>}
      {files.length > 0 && <div className="max-h-40 overflow-auto rounded-xl bg-muted p-2">
        {files.slice(0, fileLimit).map(file => <div className="flex items-center gap-2 px-1 py-1" key={file.file}>
          <code className="whitespace-pre text-xs">{file.code}</code>
          <span className="min-w-0 flex-1 truncate" title={file.file}>{file.file}</span>
          {file.conflict && <span className="text-destructive">{tr("Conflict")}</span>}
          {file.staged && scope !== "unstaged" && <Button variant="ghost" size="sm" disabled={locked}
            onClick={() => void change({ action: "unstage", file: file.file })}>{tr("Unstage")}</Button>}
          {file.unstaged && scope !== "staged" && <Button variant="outline" size="sm" disabled={locked}
            onClick={() => void change({ action: "stage", file: file.file })}>{file.staged ? tr("Stage full file") : tr("Stage")}</Button>}
        </div>)}
        {files.length > fileLimit && <Button size="sm" variant="ghost" onClick={() => setFileLimit(n => n + 100)}>{tr("Show more files")}</Button>}
      </div>}
      {review.diff ? <>
        <p className="text-xs text-muted-foreground">{dirty ? tr("Add your notes to the chat draft or clear them to refresh this review.") : tr("Select a line to add a review note.")}</p>
        <div className="max-h-[34vh] overflow-auto rounded-xl bg-muted font-mono text-xs">
          {lines.slice(0, limit).map((text, i) => <button key={i} type="button" onClick={() => { setLine(i); setConfirm(false); }}
            disabled={busy} aria-pressed={line === i}
            className={"block min-w-full whitespace-pre px-2 py-0.5 text-left hover:bg-accent " +
              (i === line || comments[i] ? "bg-accent " : "") +
              (text.startsWith("+") ? "text-emerald-500" : text.startsWith("-") ? "text-red-400" : "")}>
            {text || " "}
          </button>)}
          {limit < lines.length && <Button variant="ghost" size="sm" onClick={() => setLimit(n => n + 400)}>{tr("Show more lines")}</Button>}
        </div>
        {line !== undefined && <Textarea aria-label={tr("Review note")} placeholder={tr("Add a note for this line")} value={comments[line] ?? ""}
          onChange={event => setDraft({ ...draft, comments: { ...comments, [line]: event.target.value } })}/>}
        {dirty && <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={attach}>{tr("Add to chat draft")} ({notes.length})</Button>
          <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(noteText())
            .then(() => setNotice(tr("Notes copied."))).catch(() => setError("Could not copy notes."))}>{tr("Copy notes")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, comments: {} })}>{tr("Clear notes")}</Button>
        </div>}
      </> : <p className="text-muted-foreground">{tr("No tracked differences in this view.")}</p>}
      {scope === "staged" && files.some(file => file.staged) && !files.some(file => file.conflict) &&
        <div className="space-y-2">
          <Textarea maxLength={2000} aria-label={tr("Commit message")} placeholder={tr("Commit message")} value={message}
            disabled={busy} onChange={event => { setConfirm(false); setDraft({ ...draft, message: event.target.value }); }}/>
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
