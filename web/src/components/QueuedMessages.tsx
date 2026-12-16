import { tr } from "@/lib/language";
import { Reorder, useDragControls, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import { ArrowUpFromLine, ChevronDown, ChevronUp, GripVertical, ListOrdered, LoaderCircle, Paperclip, Pause, Pencil, Trash2 } from "lucide-react";
import type { QueuedDraft } from "../lib/composer-queue";
import { useSteeringDefault, type ComposerQueue } from "../lib/use-composer-queue";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

type QueueProps = {
  queue: ComposerQueue;
  running: boolean;
  blocked: boolean;
  focusEditor: () => void;
};

export function BusyDeliverySetting() {
  const [steer, change] = useSteeringDefault();
  return <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-sidebar p-4 text-sm">
    <div className="min-w-52 flex-1">
      <h3 className="font-medium">{tr("While Pi is working")}</h3>
      <p className="mt-1 text-xs text-muted-foreground">{tr("Queue sends after the turn. Steer sends at the next opportunity. Use Ctrl or ⌘ + Enter for the other action, Alt + ↑ to edit the last queued message.")}</p>
    </div>
    <Select value={steer ? "steer" : "queue"} onValueChange={value => change(value === "steer")}>
      <SelectTrigger aria-label={tr("While Pi is working")} className="w-40"><SelectValue/></SelectTrigger>
      <SelectContent>
        <SelectItem value="queue">{tr("Queue")}</SelectItem>
        <SelectItem value="steer">{tr("Steer")}</SelectItem>
      </SelectContent>
    </Select>
  </section>;
}

function QueueRow({ item, index, queue, running, blocked, focusEditor }: QueueProps & { item: QueuedDraft; index: number }) {
  const drag = useDragControls();
  const [preview, setPreview] = useState(false);
  const reduced = useReducedMotion();
  const sending = queue.sendingId === item.id;
  const editing = queue.editing?.id === item.id;
  const locked = !!(queue.sendingId || queue.editing);
  const draft = editing ? queue.editing! : item;
  const names = draft.images.map((image, i) => image.name || tr("Image") + " " + (i + 1)).join(", ");
  const missing = draft.missingImages && !draft.images.length;
  const canSteer = running && !queue.paused && !blocked && !missing && !item.uncertain && !/^\s*\/[^\s/]+(?:\s|$)/.test(item.text);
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
        <button type="button" className={"block w-full text-left " + (preview ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "truncate")}
          aria-expanded={preview} title={tr(preview ? "Collapse" : "Preview message")} onClick={() => setPreview(!preview)}>
          {draft.text || tr("Image attachment")}
        </button>
        {item.uncertain && <span className="text-xs text-muted-foreground">{tr("Check delivery before sending again")}</span>}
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
              <Button variant="secondary" size="sm" aria-label={tr("Steer turn")} disabled={locked} onClick={() => queue.steer(item.id)}>
                <ArrowUpFromLine/><span>{tr("Steer turn")}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{tr("Steer the current turn at the next opportunity")}</TooltipContent>
          </Tooltip>}
          <Button variant="ghost" size="icon-sm" title={tr("Edit")} aria-label={tr("Edit queued message") + " " + (index + 1)}
            disabled={locked || item.uncertain} onClick={() => queue.edit(item.id)}><Pencil/></Button>
          <Button variant="ghost" size="icon-sm" title={tr("Remove")} aria-label={tr("Delete queued message") + " " + (index + 1)}
            disabled={locked} onClick={() => queue.remove(item.id)}><Trash2/></Button>
        </>}
      </div>
    </Reorder.Item>
  );
}

export function QueuedMessages(props: QueueProps & { pending: number; pendingAction?: React.ReactNode }) {
  const { queue, pending, blocked } = props;
  const { setReordering } = queue;
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  useEffect(() => () => setReordering(false), [setReordering]);
  useEffect(() => { if (!blocked || !queue.items.length) setExpanded(false); }, [blocked, queue.items.length]);
  if (!queue.items.length && !pending && !queue.storageWarning && !queue.restoring) return null;
  const visible = !blocked || expanded;
  const locked = !!queue.editing || !!queue.sendingId;
  const missing = queue.items[0]?.missingImages;
  return (
    <section className="composer-queue-panel" aria-label={tr("Queued messages")}
      data-attached="true" data-blocked={blocked}>
      {(queue.storageWarning || queue.restoring) && <div className="composer-queue-status" role="status">
        <p>{queue.storageWarning || tr("Checking queued messages…")}</p>
      </div>}
      {!blocked && !queue.paused && queue.items.length > 1 && <div className="composer-queue-status">
        <p>{queue.items.length} {tr("queued messages")}</p>
        <Button size="sm" variant="ghost" disabled={locked} onClick={queue.pause}><Pause/>{tr("Pause")}</Button>
      </div>}
      {pending > 0 && <div className="composer-queue-status">
        <p role="status">{pending} {tr("pending in Pi")} · {tr("Already sent to the agent")}</p>
        {props.pendingAction}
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
          {queue.items.some(item => item.uncertain) ?
            <Button variant="ghost" size="sm" disabled={locked || blocked || queue.checkingDelivery}
              onClick={() => void queue.checkDelivery()}>
              {tr(queue.checkingDelivery ? "Checking…" : "Check delivery")}
            </Button> :
            <Button variant="ghost" size="sm" disabled={locked || !!missing || blocked} onClick={queue.resume}>
              {tr("Resume")}
            </Button>}

        </div>}
        {visible && !!queue.items.length && <Reorder.Group as="ol" axis="y" values={queue.items.map(item => item.id)}
          onReorder={queue.reorder} className="composer-queue-list" layoutScroll>
          {queue.items.map((item, index) => <QueueRow key={item.id} {...props} item={item} index={index} />)}
        </Reorder.Group>}
      </div>
    </section>
  );
}
