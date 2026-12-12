import { useState } from "react";
import { GitBranch } from "lucide-react";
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
    <p className="text-sm text-muted-foreground">Chats in the same folder share edits. Compare tracked files with HEAD, including changes made outside this chat. Untracked files appear in the status list.</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy || !!notes.length} onClick={() => void request()}>{review ? "Refresh diff" : "Load Git diff"}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(!confirm)}>New chat in a worktree</Button>
    </div>
    {confirm && <div className="space-y-2 rounded-xl bg-muted p-3 text-sm">
      <p>Create a sibling directory and a new branch at the current commit. Uncommitted edits and chat history stay here. The worktree remains on disk after closing the chat.</p>
      <Button size="sm" disabled={busy || !!notes.length} onClick={() => void request(true)}>Create and open</Button>
    </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {review && <pre className="max-h-24 overflow-auto text-xs">{review.changes || "Working tree clean"}</pre>}
    {review?.diff && <>
      <p className="text-xs text-muted-foreground">Select a line to annotate it. Notes are local to this view. Copy them before closing.</p>
      <div className="max-h-[34vh] overflow-auto rounded-lg bg-muted font-mono text-xs">
        {lines.slice(0, limit).map((text, i) => <button key={i} type="button" onClick={() => setLine(i)}
          className={`block min-w-full whitespace-pre px-2 text-left hover:bg-accent ${i === line || comments[i] ? "bg-accent" : ""} ${text.startsWith("+") ? "text-emerald-500" : text.startsWith("-") ? "text-red-400" : ""}`}>
          {text || " "}
        </button>)}
        {limit < lines.length && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 400)}>Show more lines</Button>}
      </div>
      {line !== undefined && <Textarea aria-label="Review note" placeholder="Add a note for this line" value={comments[line] ?? ""}
        onChange={event => setComments({ ...comments, [line]: event.target.value })}/>}
      {!!notes.length && <div className="flex gap-2">
        <Button size="sm" onClick={() => void navigator.clipboard.writeText(notes.join("\n\n")).catch(() => setError("Could not copy notes."))}>Copy notes ({notes.length})</Button>
        <Button size="sm" variant="ghost" onClick={() => setComments({})}>Clear notes</Button>
      </div>}
    </>}
  </div>;
}

export function SessionActions({ chat, cmd, onWorkspace, queued }: Props) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <Tooltip><TooltipTrigger asChild><DialogTrigger asChild>
      <Button className="floating-toolbar-button size-9 text-muted-foreground" aria-label="Session actions" variant="ghost" size="icon">
        <GitBranch className="size-4" />
      </Button>
    </DialogTrigger></TooltipTrigger><TooltipContent>Session actions</TooltipContent></Tooltip>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>Session actions</DialogTitle>
        <DialogDescription>Manage this conversation and its working directory.</DialogDescription>
      </DialogHeader>
      <Tabs defaultValue="session" className="min-w-0 gap-4">
        <TabsList><TabsTrigger value="session">Conversation</TabsTrigger><TabsTrigger value="review">Git review</TabsTrigger></TabsList>
        <TabsContent value="session"><SessionWorkflows chat={chat} cmd={cmd} queued={queued}/></TabsContent>
        <TabsContent value="review" forceMount className="min-w-0 data-[state=inactive]:hidden">
          <Review chat={chat} onWorkspace={path => { setOpen(false); onWorkspace(path); }}/>
        </TabsContent>
      </Tabs>
    </DialogContent>
  </Dialog>;
}

