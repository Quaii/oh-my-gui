import { tr } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import type { ChatState } from "../lib/store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { SessionControls, hasSessionControls } from "./SessionControls";
import { SessionWorkflows } from "./settings/SessionWorkflows";
import { GitReview, type ReviewDraft } from "./GitReview";

export type SessionReviewRequest = { sessionId: string; key: string; kind: "review" | "worktrees"; opener: HTMLElement | null };

type Props = {
  chat: ChatState;
  cmd: (command: any) => Promise<any>;
  onWorkspace: (path: string) => void;
  queued: boolean;
  title: string;
  canReview: boolean;
  visible?: boolean;
  ownsChat: () => boolean;
  reviewRequest?: SessionReviewRequest;
  onReviewConsumed: (request: SessionReviewRequest) => void;
};

export function SessionActions({ chat, cmd, onWorkspace, queued, title, canReview, visible = true, ownsChat, reviewRequest, onReviewConsumed }: Props) {
  const [open, setOpen] = useState(false);
  const [showJobs, setShowJobs] = useState(false);
  const [showWorktrees, setShowWorktrees] = useState(false);
  const [tab, setTab] = useState("session");
  // Keep the full review snapshot in memory. GitReview can recover note text for an identical diff.
  const [draft, setDraft] = useState<ReviewDraft>({ comments: {}, message: "" });
  const [busy, setBusy] = useState(false);
  const reviewOpener = useRef<HTMLElement | null>(null);
  const externalReview = useRef(false);
  const features = chat.state?.sessionFeatures ?? [];
  const controls = chat.key && chat.state?.sessionId && hasSessionControls(features);
  useEffect(() => {
    const jobs = () => {
      if (visible && controls && !busy) { setShowJobs(true); setTab("controls"); setOpen(true); }
    };
    window.addEventListener("omp:open-jobs", jobs);
    return () => window.removeEventListener("omp:open-jobs", jobs);
  }, [visible, controls, busy]);
  const count = chat.state?.backgroundJobs ?? 0;
  const policy = chat.state?.toolPolicy;
  const locked = queued || chat.running || chat.state?.isStreaming || chat.state?.isSettled === false ||
    !!chat.state?.pendingMessageCount || policy?.planning || policy?.mode === "readOnly";
  const active = (tab === "controls" && !controls) || (tab === "review" && !canReview) ? "session" : tab;
  useEffect(() => {
    if (!reviewRequest) return;
    onReviewConsumed(reviewRequest);
    if (busy || !visible || !canReview || !ownsChat() || reviewRequest.key !== chat.key || reviewRequest.sessionId !== chat.state?.sessionId) return;
    externalReview.current = true;
    reviewOpener.current = reviewRequest.opener;
    setShowJobs(false);
    setShowWorktrees(reviewRequest.kind === "worktrees");
    setTab("review");
    setOpen(true);
  }, [reviewRequest, onReviewConsumed, busy, visible, canReview, ownsChat, chat.key, chat.state?.sessionId]);
  const actions = <SessionWorkflows chat={chat} cmd={cmd} queued={queued}/>;
  return <Dialog open={open && visible} onOpenChange={next => { if (!busy) { setShowJobs(false); setShowWorktrees(false); setOpen(next); } }}>
    {visible && <Tooltip><TooltipTrigger asChild><DialogTrigger asChild>
      <Button className="floating-toolbar-button size-9 text-muted-foreground" aria-label={tr("Chat actions")} variant="ghost" size="icon">
        <Ellipsis className="size-4" />
      </Button>
    </DialogTrigger></TooltipTrigger><TooltipContent>{tr("Chat actions")}</TooltipContent></Tooltip>}
    <DialogContent onCloseAutoFocus={event => {
      if (!externalReview.current) return;
      event.preventDefault();
      externalReview.current = false;
      const target = reviewOpener.current;
      reviewOpener.current = null;
      if (target?.isConnected && ownsChat() && !target.closest('[hidden], [inert]') && target.getClientRects().length && getComputedStyle(target).visibility === 'visible') {
        target.focus({preventScroll:true});
      }
    }} className={`session-actions-dialog max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)] overflow-hidden ${canReview && tab === "review" ? "sm:max-w-4xl" : "sm:max-w-2xl"}`}>
      <DialogHeader><DialogTitle>{tr("Chat actions")}</DialogTitle>
        <DialogDescription className="truncate">{title}</DialogDescription>
      </DialogHeader>
      {canReview || controls ? <Tabs value={active} onValueChange={setTab} className="min-h-0 min-w-0 gap-4">
        <TabsList className="shrink-0">
          <TabsTrigger value="session" disabled={busy}>{tr("Conversation")}</TabsTrigger>
          {controls && <TabsTrigger value="controls" disabled={busy}>{tr("Session tools")}{count > 0 && " · " + count}</TabsTrigger>}
          {canReview && <TabsTrigger value="review" disabled={busy}>{tr("Git review")}</TabsTrigger>}
        </TabsList>
        <TabsContent value="session">{actions}</TabsContent>
        {controls && chat.key && <TabsContent value="controls" className="min-w-0">
          <SessionControls showJobs={showJobs} chatKey={chat.key} sessionId={chat.state!.sessionId} features={features}
            locked={locked} count={count} close={() => setOpen(false)}/>
        </TabsContent>}
        {canReview && <TabsContent value="review" className="min-w-0">
          <GitReview showWorktrees={showWorktrees} chat={chat} draft={draft} setDraft={setDraft} busy={busy} setBusy={setBusy}
            close={() => setOpen(false)} onWorkspace={path => { setOpen(false); onWorkspace(path); }}/>
        </TabsContent>}
      </Tabs> : <div className="session-actions-body">{actions}</div>}
    </DialogContent>
  </Dialog>;
}
