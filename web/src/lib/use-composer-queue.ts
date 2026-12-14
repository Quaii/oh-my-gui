import { useCallback, useEffect, useRef, useState } from "react";
import { moveQueuedDraft, reorderQueuedDrafts, type DraftImage, type QueuedDraft } from "./composer-queue";

const storageKey = (owner: string) => "ompfe.pending." + owner;
const pendingKey = (owner: string) => "ompfe.submitting." + owner;
const submitting = new Set<string>();

// Keep a text-only recovery record across a lost window between Send and admission.
export function beginSubmission(owner: string, item: QueuedDraft, persist: boolean) {
  if (submitting.has(owner)) return null;
  submitting.add(owner);
  if (persist) {
    try {
      localStorage.setItem(pendingKey(owner), JSON.stringify({
        id: item.id, text: item.text, missingImages: item.images.length > 0,
      }));
    } catch { /* Memory still owns the draft. */ }
  }
  return () => {
    submitting.delete(owner);
    if (persist) try { localStorage.removeItem(pendingKey(owner)); } catch {}
  };
}
let queuedDrafts = 0;
const attachments = new Map<string, DraftImage[]>();
export type DraftContext = { label: string; text: string };
const contextAttachments = new Map<string, DraftContext[]>();
export function draftContextFor(key: string) { return contextAttachments.get(key) ?? []; }
export function rememberContext(key: string, items: DraftContext[]) {
  if (items.length) contextAttachments.set(key, items);
  else contextAttachments.delete(key);
}
export function draftImagesFor(key: string) { return attachments.get(key) ?? []; }
export function rememberImages(key: string, images: DraftImage[]) {
  if (images.length) attachments.set(key, images);
  else attachments.delete(key);
}
export function hasQueuedDrafts() { return queuedDrafts > 0 || attachments.size > 0 || contextAttachments.size > 0 || submitting.size > 0; }

const emptyQueue = { items: [] as QueuedDraft[], editing: null as QueuedDraft | null, paused: false, error: "" };
type QueueState = typeof emptyQueue;
type Delivery = (key: string, draft: QueuedDraft, interrupt: boolean, canSend: () => boolean) => Promise<"sent" | "wait">;

function recoveredQueue(owner: string): QueueState {
  if (!owner.startsWith("session:")) return emptyQueue;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(owner)) || "[]");
    let uncertain = false;
    if (!submitting.has(owner)) {
      const pending = JSON.parse(localStorage.getItem(pendingKey(owner)) || "null");
      uncertain = !!pending?.id;
      if (pending?.id && !saved.some((item: QueuedDraft) => item.id === pending.id)) saved.unshift(pending);
    }
    if (Array.isArray(saved) && saved.length) {
      return { ...emptyQueue, paused: true, error: (uncertain ? "Delivery is uncertain. Check the last message before sending again." : "Recovered drafts. Check the chat before resuming.") +
        (saved.some((item: QueuedDraft) => item.missingImages) ? " Reattach missing images." : ""),
        items: saved.map(item => ({ id: item.id, text: item.text, images: [], missingImages: !!item.missingImages })) };
    }
  } catch { /* Leave unreadable storage untouched. */ }
  return emptyQueue;
}

/** Drafts stay editable until the native runtime accepts them. */
export function useComposerQueue(key: string | null, ready: boolean, deliver: Delivery, persistent = true) {
  const [queues, setQueues] = useState<Record<string, QueueState>>({});
  const [deliveries, setDeliveries] = useState<Record<string, string>>({});
  const [retry, setRetry] = useState(0);
  const [reordering, setReordering] = useState<string | null>(null);
  const inFlight = useRef(new Set<string>());
  const stopped = useRef(new Set<string>());
  const temporary = useRef(new Set<string>());
  const queue = key ? queues[key] ?? emptyQueue : emptyQueue;
  useEffect(() => {
    if (!key || queues[key]) return;
    if (!persistent) { temporary.current.add(key); return; }
    const saved = recoveredQueue(key);
    if (saved.items.length) setQueues(current => current[key] ? current : { ...current, [key]: saved });
  }, [key]);

  // Store only text for persistent sessions. Never replay a recovered submission automatically.
  const prior = useRef<Record<string, QueueState>>({});
  useEffect(() => {
    for (const owner of new Set([...Object.keys(prior.current), ...Object.keys(queues)])) {
      if (temporary.current.has(owner) || !owner.startsWith("session:") || prior.current[owner] === queues[owner]) continue;
      const current = queues[owner];
      try {
        if (!current?.items.length) localStorage.removeItem(storageKey(owner));
        else localStorage.setItem(storageKey(owner), JSON.stringify(current.items.map(original => {
          const item = current.editing?.id === original.id ? current.editing : original;
          return { id: item.id, text: item.text, missingImages: !!item.missingImages || item.images.length > 0 };
        })));
        if (!submitting.has(owner)) localStorage.removeItem(pendingKey(owner));
      } catch { /* In-memory queue remains available if storage is full. */ }
    }
    prior.current = queues;
  }, [queues]);

  const update = useCallback((chatKey: string, change: (queue: QueueState) => QueueState) => {
    setQueues(previous => {
      const next = { ...previous, [chatKey]: change(previous[chatKey] ?? emptyQueue) };
      if (!next[chatKey].items.length) delete next[chatKey];
      return next;
    });
  }, []);

  const send = useCallback(async (chatKey: string, item: QueuedDraft, interrupt: boolean) => {
    if (inFlight.current.has(chatKey)) return;
    // A follow-up may arrive before the first prompt has been acknowledged.
    if (submitting.has(chatKey)) {
      setRetry(value => value + 1);
      return;
    }
    inFlight.current.add(chatKey);
    setDeliveries(current => ({ ...current, [chatKey]: item.id }));
    try {
      const result = await deliver(chatKey, item, interrupt, () => interrupt || !stopped.current.has(chatKey));
      if (result === "sent") {
        update(chatKey, current => ({
          ...current, items: current.items.filter(draft => draft.id !== item.id), error: "",
        }));
      } else if (interrupt) {
        update(chatKey, current => ({ ...current, paused: true, error: "The chat changed before the message could be sent." }));
      } else {
        setRetry(value => value + 1);
      }
    } catch (error) {
      update(chatKey, current => ({
        ...current, paused: true,
        error: error instanceof Error ? error.message : "Could not send the queued message.",
      }));
    } finally {
      inFlight.current.delete(chatKey);
      setDeliveries(current => {
        const next = { ...current };
        delete next[chatKey];
        return next;
      });
    }
  }, [deliver, update]);

  const queuedOwners = Object.keys(queues).filter(owner => queues[owner].items.length > 0);
  const total = queuedOwners.reduce((sum, owner) => sum + queues[owner].items.length, 0);
  useEffect(() => {
    queuedDrafts = total;
    return () => { queuedDrafts = 0; };
  }, [total]);

  // Drain inactive chats, too. Each draft is checked against its original Pi
  // session ID immediately before delivery. Rotate so a busy agent cannot starve others.
  const cursor = useRef(0);
  useEffect(() => {
    if (!total) return;
    const available = queuedOwners.filter(owner => owner !== key && !deliveries[owner] && !queues[owner].paused &&
      !queues[owner].editing && reordering !== owner);
    if (!available.length) return;
    const timer = window.setTimeout(() => {
      const owner = available[cursor.current++ % available.length];
      void send(owner, queues[owner].items[0], false);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [key, queues, total, deliveries, reordering, retry, send]);

  const next = queue.items[0];
  useEffect(() => {
    if (!key || !ready || !next || deliveries[key] || queue.paused || queue.editing || reordering === key) return;
    const timer = window.setTimeout(() => void send(key, next, false), 300);
    return () => window.clearTimeout(timer);
  }, [key, ready, next, deliveries, queue.paused, queue.editing, reordering, retry, send]);

  const change = (apply: (queue: QueueState) => QueueState) => {
    if (key) update(key, apply);
  };
  const pause = useCallback(() => {
    if (!key || (!queue.items.length && !deliveries[key])) return;
    stopped.current.add(key);
    update(key, current => ({ ...current, paused: true }));
  }, [key, update, queue.items.length, deliveries]);
  const markReordering = useCallback((active: boolean) => {
    setReordering(current => active ? key : current === key ? null : current);
  }, [key]);
  const defer = useCallback((draft: QueuedDraft) => {
    if (!key) return;
    update(key, current => current.items.some(item => item.id === draft.id) ? current :
      { ...current, items: [draft, ...current.items] });
  }, [key, update]);
  const recover = useCallback((text: string, images: DraftImage[], error: string, id: string) => {
    if (!key) return;
    stopped.current.add(key);
    update(key, current => ({ ...current, paused: true, error,
      items: [{ id, text, images }, ...current.items.filter(item => item.id !== id)] }));
  }, [key, update]);
  const sendingId = key ? deliveries[key] : undefined;
  return {
    ...queue,
    queuedOwners,
    sendingId,
    defer,
    recover,
    add(text: string, images: DraftImage[]) {
      if (!key) return false;
      const id = crypto.randomUUID();
      change(current => ({ ...current, items: [...current.items, { id, text, images }] }));
      return true;
    },
    steer(id: string) {
      const item = queue.items.find(draft => draft.id === id);
      if (key && item && !queue.editing) void send(key, item, true);
    },
    pause,
    resume() {
      if (key) stopped.current.delete(key);
      change(current => ({ ...current, paused: false, error: "" }));
    },
    setReordering: markReordering,
    reorder(order: string[]) {
      change(current => ({ ...current, items: reorderQueuedDrafts(current.items, order) }));
    },
    move(id: string, direction: -1 | 1) {
      change(current => ({ ...current, items: moveQueuedDraft(current.items, id, direction) }));
    },
    remove(id: string) {
      if (key && queue.items.length === 1) stopped.current.delete(key);
      change(current => ({
        ...current, items: current.items.filter(item => item.id !== id),
        editing: current.editing?.id === id ? null : current.editing,
        paused: current.items.length > 1 && current.paused,
        error: current.items.length > 1 ? current.error : "",
      }));
    },
    edit(id: string) {
      change(current => current.editing ? current : {
        ...current, editing: current.items.find(item => item.id === id) ?? null,
      });
    },
    updateEdit(id: string, patch: (draft: QueuedDraft) => QueuedDraft) {
      change(current => current.editing?.id !== id ? current : { ...current, editing: patch(current.editing) });
    },
    finishEdit(commit: boolean) {
      change(current => {
        const edit = current.editing;
        if (!edit) return current;
        return {
          ...current,
          items: commit ? current.items.map(item => item.id === edit.id ? { ...edit, missingImages: edit.missingImages && !edit.images.length } : item) : current.items,
          editing: null,
        };
      });
    },
  };
}

export type ComposerQueue = ReturnType<typeof useComposerQueue>;
