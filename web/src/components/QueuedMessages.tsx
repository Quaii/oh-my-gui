import { tr } from "@/lib/language";
import { Reorder, useDragControls, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import { ArrowUpFromLine, ChevronDown, ChevronUp, GripVertical, ListOrdered, LoaderCircle, Paperclip, Pause, Pencil, Trash2 } from "lucide-react";
import type { QueuedDraft } from "../lib/composer-queue";
import type { ComposerQueue } from "../lib/use-composer-queue";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

type QueueProps = {
  queue: ComposerQueue;
  running: boolean;
  blocked: boolean;
  focusEditor: () => void;
};

function QueueRow({ item, index, queue, running, blocked, focusEditor }: QueueProps & { item: QueuedDraft; index: number }) {
  const drag = useDragControls();
  const reduced = useReducedMotion();
  const sending = queue.sendingId === item.id;
  const editing = queue.editing?.id === item.id;
  const locked = !!(queue.sendingId || queue.editing);
  const draft = editing ? queue.editing! : item;
  const names = draft.images.map((image, i) => image.name || tr("Image") + " " + (i + 1)).join(", ");
  const missing = draft.missingImages && !draft.images.length;
  const canSteer = running && !blocked && !missing && !/^\s*\/[^\s/]+(?:\s|$)/.test(item.text);
  return (
    <Reorder.Item value={item.id} dragControls={drag} dragListener={false} className="queued-message"
      data-editing={editing} dragMomentum={false} layout="position"
      transition={reduced ? { duration: 0 } : { layout: { duration: .15 } }}
      onDragStart={() => queue.setReordering(true)} onDragEnd={() => queue.setReordering(false)}>
      <button type="button" className="queue-grab-handle"
        disabled={locked || queue.items.length < 2}
        title={tr("Drag to reorder or use the arrow keys")}
        aria-label={tr("Reorder queued message") + " " + (index + 1)}
        aria-keyshortcuts="ArrowUp ArrowDown"
        onPointerDown={event => { if (event.button === 0) drag.start(event); }}
        onKeyDown={event => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          event.stopPropagation();
          queue.move(item.id, event.key === "ArrowUp" ? -1 : 1);
          const handle = event.currentTarget;
          requestAnimationFrame(() => handle.scrollIntoView({block:"nearest"}));
        }}>
        <GripVertical className="size-4" />
      </button>
      <div className="queued-message-text">
        <p className="truncate" title={draft.text}>{draft.text || tr("Image attachment")}</p>
        {(names || missing) && <span className="flex items-center gap-1 text-xs text-muted-foreground" title={names}>
          <Paperclip className="size-3 shrink-0"/><span className="truncate">{missing ? tr("Reattach missing images") : names}</span>
        </span>}
      </div>
      <div className="queued-message-actions">
        {sending ? <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
          <LoaderCircle className="size-4 motion-safe:animate-spin"/>{tr("Sending…")}
        </span> : editing ? <Button variant="ghost" size="sm" onClick={focusEditor}>
          <Pencil/>{tr("Editing")}
        </Button> : <>
          {canSteer && <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="secondary" size="sm" aria-label={tr("Send now")} disabled={locked} onClick={() => queue.steer(item.id)}>
                <ArrowUpFromLine/><span>{tr("Send now")}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{tr("Steer the current turn at the next opportunity")}</TooltipContent>
          </Tooltip>}
          <Button variant="ghost" size="icon-sm" title={tr("Edit")} aria-label={tr("Edit queued message") + " " + (index + 1)}
            disabled={locked} onClick={() => queue.edit(item.id)}><Pencil/></Button>
          <Button variant="ghost" size="icon-sm" title={tr("Remove")} aria-label={tr("Delete queued message") + " " + (index + 1)}
            disabled={locked} onClick={() => queue.remove(item.id)}><Trash2/></Button>
        </>}
      </div>
    </Reorder.Item>
  );
}

export function QueuedMessages(props: QueueProps & { pending: number }) {
  const { queue, pending, blocked } = props;
  const { setReordering } = queue;
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  useEffect(() => () => setReordering(false), [setReordering]);
  useEffect(() => { if (!blocked || !queue.items.length) setExpanded(false); }, [blocked, queue.items.length]);
  if (!queue.items.length && !pending) return null;
  const visible = !blocked || expanded;
  const locked = !!queue.editing || !!queue.sendingId;
  const missing = queue.items[0]?.missingImages;
  return (
    <section className="composer-queue-panel" aria-label={tr("Queued messages")}
      data-attached="true" data-blocked={blocked}>
      {pending > 0 && <div className="composer-queue-status" role="status">
        {pending} {tr("pending in Pi")} · {tr("Already sent to the agent")}
      </div>}
      {blocked && !!queue.items.length && <button type="button" aria-controls={id} aria-expanded={visible}
        className="composer-queue-toggle" onClick={() => setExpanded(value => !value)}>
        {queue.paused ? <Pause/> : <ListOrdered/>}
        <span className="min-w-0 flex-1 truncate">{tr(queue.paused ? "Queue paused" : "Waiting for your response")}</span>
        <span className="tabular-nums">{queue.items.length}</span>
        {visible ? <ChevronDown/> : <ChevronUp/>}
      </button>}
      <div id={id} hidden={!visible} className="composer-queue-body">
        {!!queue.items.length && queue.paused && <div className="composer-queue-status queue-paused">
          <p role={queue.error ? "alert" : "status"}>{queue.error || tr("Queue paused")}</p>
          <Button variant="ghost" size="sm" disabled={locked || !!missing || blocked} onClick={queue.resume}>
            {tr("Resume")}
          </Button>
        </div>}
        {visible && !!queue.items.length && <Reorder.Group as="ol" axis="y" values={queue.items.map(item => item.id)}
          onReorder={queue.reorder} className="composer-queue-list" layoutScroll>
          {queue.items.map((item, index) => <QueueRow key={item.id} {...props} item={item} index={index} />)}
        </Reorder.Group>}
      </div>
    </section>
  );
}
