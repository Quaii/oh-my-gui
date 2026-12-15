import { useEffect, useRef, useState } from "react";
import { Inbox } from "lucide-react";
import { tr } from "@/lib/language";
import { discardOrphan, inspectQueue, queueOwners } from "@/lib/queue-storage";
import type { SessionSummary } from "../../../server/src/sessions";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";

type Copy = Awaited<ReturnType<typeof inspectQueue>>;

export function QueueRecovery({ sessions, onSession }: {
  sessions: SessionSummary[];
  onSession: (session: SessionSummary) => void;
}) {
  const [owners, setOwners] = useState(queueOwners);
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<Copy>();
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  const generation = useRef(0);

  useEffect(() => {
    const refresh = () => setOwners(queueOwners());
    window.addEventListener("storage", refresh);
    window.addEventListener("omp:queue-change", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("omp:queue-change", refresh);
    };
  }, []);

  function closeReview() {
    generation.current++;
    setReview(undefined);
    setNotice("");
    setConfirm(false);
  }
  async function inspect(owner: string) {
    closeReview();
    const id = generation.current;
    try {
      const copy = await inspectQueue(owner);
      if (id === generation.current) setReview(copy);
    } catch {
      if (id === generation.current) setNotice(tr("Could not read the recovery copy. Refresh and try again."));
    }
  }

  if (!owners.length && !open) return null;
  const byOwner = new Map(sessions.map(session => ["session:" + session.id, session]));
  return <Dialog open={open} onOpenChange={next => { closeReview(); setOpen(next); }}>
    <DialogTrigger asChild>
      <Button variant="secondary"><Inbox/>{tr("Pending chats")} · {owners.length}</Button>
    </DialogTrigger>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{tr("Pending chats")}</DialogTitle>
        <DialogDescription>{tr("Check the original chat before resending. Messages may have reached Pi even if the app closed before confirmation.")}</DialogDescription>
      </DialogHeader>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      <div className="grid max-h-[55vh] min-w-0 gap-3 overflow-y-auto">
        {!owners.length && <p>{tr("No pending messages.")}</p>}
        {owners.map(owner => {
          const chat = byOwner.get(owner);
          return <div key={owner} className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate">{chat?.name || chat?.preview || chat?.cwd || tr("Chat unavailable") + " · " + owner.slice(8,16)}</span>
            <Button size="sm" variant="secondary" onClick={() => {
              if (chat) { closeReview(); setOpen(false); onSession(chat); }
              else void inspect(owner);
            }}>{tr(chat ? "Open chat" : "Review copy")}</Button>
          </div>;
        })}
        {review && !byOwner.has(review.owner) && <>
          <p className="text-xs text-muted-foreground">{tr("This conversation is missing from history. Copy any text and save the attachments you need. Nothing is sent from here.")}</p>
          {review.rows.map((item, index) => <div key={index} className="grid min-w-0 gap-2 rounded-xl bg-secondary p-3 text-sm">
            {item.text && <>
              <pre className="select-text whitespace-pre-wrap break-words">{item.text}</pre>
              <Button size="sm" variant="outline" onClick={async () => {
                try { await navigator.clipboard.writeText(item.text); setNotice(tr("Copied")); }
                catch { setNotice(tr("Select the text to copy it manually.")); }
              }}>{tr("Copy text")}</Button>
            </>}
            {item.missingImages && <p>{tr("The original images could not be recovered.")}</p>}
            {item.images.map((image, i) => /^image\/(png|jpeg|gif|webp)$/.test(image.mimeType) &&
              <a className="truncate underline" key={i} href={"data:" + image.mimeType + ";base64," + image.data}
                download={"attachment-" + (i + 1) + "." + image.mimeType.slice(6)}>
                {tr("Save image")} · {image.name || i + 1}
              </a>)}
          </div>)}
          <Button size="sm" variant={confirm ? "destructive" : "ghost"} onClick={async () => {
            if (!confirm) return setConfirm(true);
            try { await discardOrphan(review); closeReview(); }
            catch (error) { setConfirm(false); setNotice(error instanceof Error ? tr(error.message) : tr("Could not remove this copy.")); }
          }}>{tr(confirm ? "Confirm removal of this recovery copy" : "Discard recovery copy")}</Button>
        </>}
      </div>
    </DialogContent>
  </Dialog>;
}
