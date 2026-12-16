import { useState } from "react";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";

export type PendingInputs = { version: string; steering: string[]; followUp: string[] };

export function PendingPiInputs({ read, discard }: {
  read: () => Promise<PendingInputs | null>;
  discard: (version: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [batch, setBatch] = useState<PendingInputs | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load() {
    setBusy(true);
    setFailed(false);
    try {
      const current = await read();
      setBatch(current);
      if (!current) setFailed(true);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return <Dialog open={open} onOpenChange={next => {
    if (busy && !next) return;
    setOpen(next);
    if (next) { setBatch(null); void load(); }
  }}>
    <DialogTrigger asChild><Button size="sm" variant="outline">{tr("Review pending Pi input")}</Button></DialogTrigger>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{tr("Pending Pi input")}</DialogTitle>
        <DialogDescription>{tr("Pi stopped before adding this input to the conversation. Copy any text you want to keep. Discarding removes these pending inputs and their attachments, not your Oh My GUI drafts.")}</DialogDescription>
      </DialogHeader>
      {busy && <p role="status">{tr("Loading…")}</p>}
      {failed && <div role="alert" className="flex items-center justify-between gap-2 text-sm">
        {tr("The pending input changed or is no longer available.")}
        <Button size="sm" variant="ghost" onClick={() => void load()}>{tr("Retry")}</Button>
      </div>}
      {batch && <ol className="max-h-64 list-decimal space-y-2 overflow-auto ps-6 text-sm">
        {[...batch.steering, ...batch.followUp].map((item, index) =>
          <li key={index} className="select-text whitespace-pre-wrap break-words">{item || tr("Attachment")}</li>)}
      </ol>}
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{tr("Cancel")}</Button>
        <Button variant="destructive" disabled={busy || failed || !batch} onClick={async () => {
          if (!batch) return;
          setBusy(true);
          try {
            if (await discard(batch.version)) setOpen(false);
            else { setBatch(null); setFailed(true); }
          } catch { setBatch(null); setFailed(true); }
          finally { setBusy(false); }
        }}>{tr("Discard pending input")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
