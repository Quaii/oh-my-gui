import { api } from "./api";
import { useQueueOwnership } from "./queue-ownership";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { StaleDelivery, QueueFailure, moveQueuedDraft, reorderQueuedDrafts, type DraftImage, type QueuedDraft } from "./composer-queue";
import { assertQueueCurrent, hasSavedQueue, pendingKey, pendingManifest, QueueConflict, readQueue, saveQueue, storageKey } from "./queue-storage";

const submitting = new Set<string>();

const deliveryPreference = "ompfe.delivery-mode";
export function useSteeringDefault() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const sync = () => {
      try { setEnabled(localStorage.getItem(deliveryPreference) === "steer"); } catch {}
    };
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener(deliveryPreference, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(deliveryPreference, sync);
    };
  }, []);
  function change(next: boolean) {
    try { localStorage.setItem(deliveryPreference, next ? "steer" : "queue"); }
    catch { return; }
    window.dispatchEvent(new Event(deliveryPreference));
  }
  return [enabled, change] as const;
}

// Store a recovery record across a lost window between Send and admission.
export function beginSubmission(owner: string, item: QueuedDraft, persist: boolean) {
  if (submitting.has(owner)) return null;
  if (persist) {
    try {
      assertQueueCurrent(storageKey(owner));
      assertQueueCurrent(pendingKey(owner));
    } catch (error) {
      if (error instanceof QueueConflict) return null;
    }
  }
  submitting.add(owner);
  const saved = persist ? saveQueue(pendingKey(owner), [item]) : Promise.resolve();
  const release = (accepted = true) => {
    submitting.delete(owner);
    // Keep an unacknowledged submission until its recovered copy has been persisted.
    if (persist && accepted) void saveQueue(pendingKey(owner), []).catch(() => {});
    window.dispatchEvent(new Event("omp:submission-ended"));
  };
  return Object.assign(release, { saved });
}
let queuedDrafts = 0;
const unflushedDraftText = new Set<string>();
export function rememberUnflushedDraft(key: string, dirty: boolean) {
  if (dirty && !deletedDraft(key)) unflushedDraftText.add(key);
  else unflushedDraftText.delete(key);
}
export function hasUnflushedDraftText(key?: string) {
  return key === undefined ? unflushedDraftText.size > 0 : unflushedDraftText.has(key);
}
const attachments = new Map<string, DraftImage[]>();
export type DraftContext = { label: string; text: string };
const contextAttachments = new Map<string, DraftContext[]>();
const EMPTY_CONTEXT: DraftContext[] = [];
export function draftContextFor(key: string) { return contextAttachments.get(key) ?? EMPTY_CONTEXT; }
export function rememberContext(key: string, items: DraftContext[]) {
  if (items.length) contextAttachments.set(key, items);
  else contextAttachments.delete(key);
  changeAttachments();
}
const EMPTY_IMAGES: DraftImage[] = [];
const attachmentReaders = new Map<string, symbol>();
const attachmentListeners = new Set<() => void>();
const changeAttachments = () => attachmentListeners.forEach(listener => listener());
export function subscribeDraftAttachments(listener: () => void) {
  attachmentListeners.add(listener);
  return () => { attachmentListeners.delete(listener); };
}
export function draftImagesFor(key: string) { return attachments.get(key) ?? EMPTY_IMAGES; }
export function isReadingDraftAttachments(key: string) { return attachmentReaders.has(key); }
export function beginDraftAttachmentRead(key: string) {
  if (attachmentReaders.has(key) || deletedDraft(key)) return null;
  const token = Symbol(key);
  attachmentReaders.set(key, token);
  changeAttachments();
  return (images: DraftImage[], cap: number) => {
    if (attachmentReaders.get(key) !== token) return;
    attachmentReaders.delete(key);
    if (images.length && !deletedDraft(key)) rememberImages(key, [...draftImagesFor(key), ...images].slice(0, cap));
    else changeAttachments();
  };
}
export function rememberImages(key: string, images: DraftImage[]) {
  if (images.length) attachments.set(key, images);
  else attachments.delete(key);
  changeAttachments();
}
const forgotten = new Set<string>();
export function deletedDraft(key: string) { return forgotten.has(key); }
export function forgetComposerDraft(owner: string) {
  const key = "ompfe.draft." + owner;
  // The composer cleanup may run after deletion and must not recreate its draft.
  forgotten.add(key);
  if (forgotten.size > 64) forgotten.delete(forgotten.keys().next().value!);
  attachmentReaders.delete(key);
  unflushedDraftText.delete(key);
  attachments.delete(key);
  contextAttachments.delete(key);
  changeAttachments();
  try { localStorage.removeItem(key); } catch { /* Storage disabled. */ }
}
export function hasQueuedDrafts() { return queuedDrafts > 0 || hasUnflushedDraftText() || attachmentReaders.size > 0 || attachments.size > 0 || contextAttachments.size > 0 || submitting.size > 0; }

const emptyQueue = { items: [] as QueuedDraft[], editing: null as QueuedDraft | null,
  unreadable: false, steering: "", paused: false, error: "", failure: "", reviewedFailure: "", storageWarning: "" };
type QueueState = typeof emptyQueue;
type Delivery = (key: string, draft: QueuedDraft, interrupt: boolean, canSend: () => boolean) => Promise<"sent" | "wait">;

/** Drafts stay editable until the native runtime accepts them. */
export function useComposerQueue(key: string | null, ready: boolean, deliver: Delivery, persistent = true, bridge: string | null = null) {
  const [queues, setQueues] = useState<Record<string, QueueState>>({});
  const [deliveries, setDeliveries] = useState<Record<string, string>>({});
  const [retry, setRetry] = useState(0);
  const [reordering, setReordering] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const inFlight = useRef(new Set<string>());
  const stopped = useRef(new Set<string>());
  const temporary = useRef(new Set<string>());
  const queue = key ? queues[key] ?? emptyQueue : emptyQueue;
  const prior = useRef<Record<string, QueueState>>({});
  const saving = useRef(new Map<string, Promise<void>>());
  const retained = new Set([...submitting, ...inFlight.current, ...Object.keys(queues).filter(k => queues[k].items.length)]);
  const ownership = useQueueOwnership(persistent && key?.startsWith("session:") ? key : null, retained, owner => {
    stopped.current.delete(owner);
    delete prior.current[owner];
    saving.current.delete(owner);
    setQueues(current => {
      if (!current[owner]) return current;
      const next = { ...current };
      delete next[owner];
      return next;
    });
  });
  useEffect(() => {
    const refresh = () => setRetry(n => n + 1);
    window.addEventListener("omp:submission-ended", refresh);
    return () => window.removeEventListener("omp:submission-ended", refresh);
  }, []);
  const restoring = ownership.owned && !!(key?.startsWith("session:") && persistent && !queues[key] && !submitting.has(key) && hasSavedQueue(key));
  useEffect(() => {
    if (!key) return;
    if (!persistent) { temporary.current.add(key); return; }
    if (!restoring) return;
    let active = true;
    void readQueue(key, bridge, true).then(({items, editing}) => {
      if (!active) return;
      if (!items.length) {
        void saveQueue(storageKey(key), []).catch(() => {});
        void saveQueue(pendingKey(key), []).catch(() => {});
        setQueues(current => ({ ...current, [key]: emptyQueue }));
        return;
      }
      const error = items.some(item => item.uncertain)
        ? "Delivery is uncertain. Remove any messages already in the chat before resuming."
        : "Recovered drafts. Check the chat before resuming.";
      setQueues(current => current[key] ? current : { ...current, [key]: {
        ...emptyQueue, items, editing, paused: true,
        error: error + (items.some(item => item.missingImages) ? " Reattach missing images." : ""),
      } });
    }).catch(error => {
      if (active) setQueues(current => ({ ...current, [key]: { ...emptyQueue, paused: true, unreadable: true, storageWarning:
        error instanceof QueueConflict ? error.message : "Could not read the saved queue. Its original data remains on this device." } }));
    });
    return () => { active = false; };
  }, [key, persistent, bridge, restoring]);

  // The committed item and its unfinished edit are separate records. Cancel always
  // restores the original, including after a restart.
  useLayoutEffect(() => {
    for (const owner of new Set([...Object.keys(prior.current), ...Object.keys(queues)])) {
      if (temporary.current.has(owner) || !owner.startsWith("session:") || prior.current[owner] === queues[owner]) continue;
      const current = queues[owner];
      if (current?.storageWarning && !current.items.length) continue;
      if (current && prior.current[owner]?.items === current.items && prior.current[owner]?.editing === current.editing) continue;
      const pending = submitting.has(owner) ? undefined : pendingManifest(owner);
      const saved = saveQueue(storageKey(owner), current?.items ?? [], current?.editing);
      saving.current.set(owner, saved);
      void saved.then(() => {
        if (saving.current.get(owner) !== saved) return;
        saving.current.delete(owner);
        if (current?.storageWarning) setQueues(all => all[owner] === current ?
          { ...all, [owner]: { ...current, storageWarning: "" } } : all);
        if (pending && !submitting.has(owner) && pendingManifest(owner) === pending)
          return saveQueue(pendingKey(owner), []);
      }).catch(error => {
        if (saving.current.has(owner) && saving.current.get(owner) !== saved) return;
        const conflict = error instanceof QueueConflict;
        stopped.current.add(owner);
        setQueues(all => all[owner] ? { ...all, [owner]: { ...all[owner],
          paused: true, steering: "",
          storageWarning: conflict ? error.message : "Queue storage is full or unavailable. Keep this window open. Free space or edit the attachments before resuming.",
        } } : all);
      });
    }
    prior.current = { ...queues };
  }, [queues]);

  const update = useCallback((chatKey: string, change: (queue: QueueState) => QueueState) => {
    setQueues(previous => {
      const next = { ...previous, [chatKey]: change(previous[chatKey] ?? emptyQueue) };
      // Mark an emptied queue as hydrated until the removal is flushed to disk.
      if (!next[chatKey].items.length) next[chatKey] = emptyQueue;
      return next;
    });
  }, []);

  const send = useCallback(async (chatKey: string, item: QueuedDraft, interrupt: boolean) => {
    if (inFlight.current.has(chatKey) || item.uncertain) return;
    // A follow-up may arrive before the first prompt has been acknowledged.
    if (submitting.has(chatKey)) return;
    inFlight.current.add(chatKey);
    setDeliveries(current => ({ ...current, [chatKey]: item.id }));
    try {
      // Never hand the message to Pi before its complete recovery record exists.
      await saving.current.get(chatKey);
      const result = await deliver(chatKey, item, interrupt, () => {
        // A state probe can outlive a reorder, removal or edit. Never send
        // the earlier snapshot after the visible queue has changed.
        const latest = prior.current[chatKey];
        if (!latest || latest.editing || latest.unreadable || latest.storageWarning ||
            latest.paused || stopped.current.has(chatKey) ||
            (interrupt ? !latest.items.some(row => row.id === item.id) : latest.items[0]?.id !== item.id)) return false;
        if (!temporary.current.has(chatKey)) {
          try {
            assertQueueCurrent(storageKey(chatKey));
            assertQueueCurrent(pendingKey(chatKey));
          } catch (error) {
            if (error instanceof QueueConflict) throw error;
            throw Error("Cannot verify the saved queue. Keep this window open.");
          }
        }
        return true;
      });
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
        ...current, paused: true, failure: error instanceof QueueFailure ? error.id : "",
        items: error instanceof StaleDelivery
          ? current.items.map(row => row.id === item.id ? { ...row, uncertain: true } : row) : current.items,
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
  // An active chat's rapid dispatch/retry loop must not reset the background
  // timer on every render. Read only the most recently committed queue.
  const background = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    background.current = () => {
      const available = queuedOwners.filter(owner => owner !== key && !deliveries[owner] &&
        !queues[owner].paused && !queues[owner].editing && reordering !== owner);
      if (!available.length) return;
      const owner = available[cursor.current++ % available.length];
      void send(owner, { ...queues[owner].items[0], reviewedFailure: queues[owner].reviewedFailure }, false);
    };
  });
  const hasBackground = queuedOwners.some(owner => owner !== key && !queues[owner].paused && !queues[owner].editing);
  useEffect(() => {
    if (!hasBackground) return;
    const timer = window.setInterval(() => background.current(), 1000);
    return () => window.clearInterval(timer);
  }, [hasBackground]);

  // A new steering draft must pass through the same persistence effect as a follow-up.
  useEffect(() => {
    if (!key || !queue.steering || deliveries[key] || submitting.has(key)) return;
    const item = queue.items.find(row => row.id === queue.steering);
    update(key, current => ({ ...current, steering: "" }));
    if (item && !queue.paused && !queue.editing) void send(key, item, true);
  }, [key, queue, deliveries, retry, send, update]);

  const next = queue.items[0];
  useEffect(() => {
    if (!key || !ready || !next || deliveries[key] || queue.paused || queue.editing || reordering === key) return;
    const timer = window.setTimeout(() => void send(key, { ...next, reviewedFailure: queue.reviewedFailure }, false), 300);
    return () => window.clearTimeout(timer);
  }, [key, ready, next, deliveries, queue.paused, queue.editing, queue.reviewedFailure, reordering, retry, send]);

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
  const recover = useCallback((text: string, images: DraftImage[], error: string, id: string, uncertain = false) => {
    if (!key) return;
    stopped.current.add(key);
    update(key, current => ({ ...current, paused: true, error,
      items: [{ id, text, images, uncertain }, ...current.items.filter(item => item.id !== id)] }));
  }, [key, update]);
  const sendingId = key ? deliveries[key] : undefined;
  return {
    ...queue,
    storageWarning: ownership.reason || queue.storageWarning,
    ownsQueue: ownership.owned,
    restoring: restoring || !ownership.owned || queue.unreadable,
    retryRead() {
      if (!key || !queue.unreadable) return;
      delete prior.current[key];
      setQueues(current => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    queuedOwners,
    sendingId,
    defer,
    recover,
    add(text: string, images: DraftImage[], steer = false) {
      if (!key || restoring || !ownership.owned || queue.unreadable) return false;
      const id = crypto.randomUUID();
      const item = { id, text, images };
      change(current => ({ ...current, items: [...current.items, item],
        steering: steer && !current.paused && !current.editing && !current.steering ? id : current.steering }));
      return true;
    },
    steer(id: string) {
      const item = queue.items.find(draft => draft.id === id);
      if (key && item && !queue.paused && !stopped.current.has(key) && !queue.editing && !item.uncertain) void send(key, item, true);
    },
    pause,
    checkingDelivery: checking === key && !!key,
    async checkDelivery() {
      if (!key || !bridge || checking === key || !key.startsWith("session:")) return;
      const sessionId = key.slice("session:".length);
      const ids = queue.items.filter(item => item.uncertain).map(item => item.id);
      if (!ids.length) return;
      setChecking(key);
      try {
        const statuses = new Map<string, string>();
        for (let i = 0; i < ids.length; i += 256) {
          const records = await api<{ id: string; sessionId: string; status: string }[]>("/api/delivery", {
            method: "POST", body: JSON.stringify({ key: bridge, sessionId, ids: ids.slice(i, i + 256) }),
            signal: AbortSignal.timeout(4000),
          });
          for (const record of records) if (record.sessionId === sessionId) statuses.set(record.id, record.status);
        }
        change(current => {
          const items = current.items.filter(item => !item.uncertain || statuses.get(item.id) !== "accepted")
            .map(item => item.uncertain && statuses.get(item.id) === "rejected" ? { ...item, uncertain: false } : item);
          return { ...current, items, paused: true, error: items.some(item => item.uncertain) ?
            "Delivery is still uncertain. Check the original chat before sending a new message." : "" };
        });
      } catch {
        change(current => ({ ...current, error: "Could not verify delivery. Your message is still paused." }));
      } finally { setChecking(current => current === key ? null : current); }
    },
    resume() {
      if (!key || queue.items.some(item => item.uncertain)) return;
      stopped.current.delete(key);
      change(current => ({ ...current, paused: false, error: "",
        reviewedFailure: current.failure || current.reviewedFailure, failure: "",
      }));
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
        ...current, editing: current.items.find(item => item.id === id && !item.uncertain) ?? null,
      });
    },
    updateEdit(id: string, patch: (draft: QueuedDraft) => QueuedDraft) {
      change(current => current.editing?.id !== id ? current : { ...current, editing: patch(current.editing) });
    },
    finishEdit(commit: boolean) {
      const newId = crypto.randomUUID();
      change(current => {
        const edit = current.editing;
        if (!edit || (commit && current.items.some(item => item.id === edit.id && item.uncertain))) return current;
        return {
          ...current,
          items: commit ? current.items.map(item => item.id === edit.id ? { ...edit, id: newId, uncertain: false, missingImages: edit.missingImages && !edit.images.length } : item) : current.items,
          editing: null,
        };
      });
    },
  };
}

export type ComposerQueue = ReturnType<typeof useComposerQueue>;
