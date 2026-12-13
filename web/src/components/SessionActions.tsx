import { tr, localMessage } from "@/lib/language";
import { useState } from "react";
import { Ellipsis } from "lucide-react";
import { post } from "../lib/api";
import type { ChatState } from "../lib/store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { Textarea } from "./ui/textarea";
import { SessionWorkflows } from "./settings/SessionWorkflows";

type Props = {
  chat: ChatState;
  cmd: (command: any) => Promise<any>;
  onWorkspace: (path: string) => void;
  queued: boolean;
};

function Review({ chat, onWorkspace }: Pick<Props, "chat" | "onWorkspace">) {
  const [review, setReview] = useState<{ changes: string; diff: string; commit: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [comments, setComments] = useState<Record<number, string>>({});
  const [line, setLine] = useState<number>();
  const [confirm, setConfirm] = useState(false);

  async function request(create = false) {
    setBusy(true);
    setError("");
    try {
      const result = await post("/api/workspace-review", {
        key: chat.key, sessionId: chat.state?.sessionId, create,
      });
      if (create) onWorkspace(result.destination);
      else {
        setReview(result);
        setLine(undefined);
        setComments({});
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const lines = review?.diff.split("\n") ?? [];
  const [limit, setLimit] = useState(400);
  const notes = Object.entries(comments).filter(([, text]) => text.trim()).map(([number, text]) => {
    const before = lines.slice(0, Number(number) + 1);
    const file = before.findLast(item => item.startsWith("diff --git "));
    const hunk = before.findLast(item => item.startsWith("@@ "));
    return [file, hunk, lines[Number(number)], text].filter(Boolean).join("\n");
  });
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">{tr("Chats in the same folder share edits. Compare tracked files with HEAD, including changes made outside this chat. Untracked files appear in the status list.")}</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy || !!notes.length} onClick={() => void request()}>{review ? tr("Refresh diff") : tr("Load Git diff")}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(!confirm)}>{tr("New chat in a worktree")}</Button>
    </div>
    {confirm && <div className="space-y-2 rounded-xl bg-muted p-3 text-sm">
      <p>{tr("Create a sibling directory and a new branch at the current commit. Uncommitted edits and chat history stay here. The worktree remains on disk after closing the chat.")}</p>
      <Button size="sm" disabled={busy || !!notes.length} onClick={() => void request(true)}>{tr("Create and open")}</Button>
    </div>}
    {error && <p role="alert" className="text-sm text-destructive">{localMessage(error)}</p>}
    {review && <pre className="max-h-24 overflow-auto text-xs">{review.changes || tr("Working tree clean")}</pre>}
    {review?.diff && <>
      <p className="text-xs text-muted-foreground">{tr("Select a line to annotate it. Notes are local to this view. Copy them before closing.")}</p>
      <div className="max-h-[34vh] overflow-auto rounded-lg bg-muted font-mono text-xs">
        {lines.slice(0, limit).map((text, i) => <button key={i} type="button" onClick={() => setLine(i)}
          className={`block min-w-full whitespace-pre px-2 text-left hover:bg-accent ${i === line || comments[i] ? "bg-accent" : ""} ${text.startsWith("+") ? "text-emerald-500" : text.startsWith("-") ? "text-red-400" : ""}`}>
          {text || " "}
        </button>)}
        {limit < lines.length && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 400)}>{tr("Show more lines")}</Button>}
      </div>
      {line !== undefined && <Textarea aria-label={tr("Review note")} placeholder={tr("Add a note for this line")} value={comments[line] ?? ""}
        onChange={event => setComments({ ...comments, [line]: event.target.value })}/>}
      {!!notes.length && <div className="flex gap-2">
        <Button size="sm" onClick={() => void navigator.clipboard.writeText(notes.join("\n\n")).catch(() => setError("Could not copy notes."))}>{tr("Copy notes (")}{notes.length})</Button>
        <Button size="sm" variant="ghost" onClick={() => setComments({})}>{tr("Clear notes")}</Button>
      </div>}
    </>}
  </div>;
}

export function SessionActions({ chat, cmd, onWorkspace, queued, title, canReview }: Props & {title: string; canReview: boolean}) {
  const [open, setOpen] = useState(false);
  const actions = <SessionWorkflows chat={chat} cmd={cmd} queued={queued}/>;
  return <Dialog open={open} onOpenChange={setOpen}>
    <Tooltip><TooltipTrigger asChild><DialogTrigger asChild>
      <Button className="floating-toolbar-button size-9 text-muted-foreground" aria-label={tr("Chat actions")} variant="ghost" size="icon">
        <Ellipsis className="size-4" />
      </Button>
    </DialogTrigger></TooltipTrigger><TooltipContent>{tr("Chat actions")}</TooltipContent></Tooltip>
    <DialogContent className="session-actions-dialog max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-2xl">
      <DialogHeader><DialogTitle>{tr("Chat actions")}</DialogTitle>
        <DialogDescription className="truncate">{title}</DialogDescription>
      </DialogHeader>
      {canReview ? <Tabs defaultValue="session" className="min-h-0 min-w-0 gap-4">
        <TabsList className="shrink-0"><TabsTrigger value="session">{tr("Conversation")}</TabsTrigger><TabsTrigger value="review">{tr("Git review")}</TabsTrigger></TabsList>
        <TabsContent value="session">{actions}</TabsContent>
        <TabsContent value="review" forceMount className="min-w-0 data-[state=inactive]:hidden">
          <Review chat={chat} onWorkspace={path => { setOpen(false); onWorkspace(path); }}/>
        </TabsContent>
      </Tabs> : <div className="session-actions-body">{actions}</div>}
    </DialogContent>
  </Dialog>;
}

