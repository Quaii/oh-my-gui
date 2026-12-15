import { api } from "./api";
import type { DraftImage, QueuedDraft } from "./composer-queue";

export const storageKey = (owner: string) => "ompfe.pending." + owner;
export const pendingKey = (owner: string) => "ompfe.submitting." + owner;
type Saved = Pick<QueuedDraft, "id" | "text" | "missingImages" | "uncertain"> & { imageKey?: string };
type Assets = Record<string, DraftImage[]>;
const maxBytes = 96 * 1024 * 1024;
const imageIds = new WeakMap<DraftImage[], string>();
const lastKeys = new Map<string, string>();
const writes = new Map<string, { signature: string; done: Promise<void> }>();
// A stale tab must never replace a newer manifest or erase another submission.
const observed = new Map<string, string>();
export function resetObservation(owner: string) {
  for (const key of [storageKey(owner), pendingKey(owner)]) {
    observed.delete(key);
    lastKeys.delete(key);
  }
}
export async function drainWrites(owner: string) {
  await Promise.allSettled([writes.get(storageKey(owner))?.done, writes.get(pendingKey(owner))?.done]);
}
export function pendingManifest(owner: string) { return observed.get(pendingKey(owner)); }
export class QueueConflict extends Error {
  constructor() {
    super("This queue changed in another window. Copy your unsaved edits and reopen the app before continuing.");
  }
}
export function assertQueueCurrent(key: string) {
  if ((localStorage.getItem(key) ?? "") !== (observed.get(key) ?? "")) throw new QueueConflict();
}

// Keep large images out of synchronous web storage. The text manifest is always
// written first, so an interrupted image transaction cannot send a partial prompt.
let connection: Promise<IDBDatabase> | undefined;
function database() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ompfe-queue", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("images");
      request.result.createObjectStore("sizes");
    };
    request.onerror = () => { connection = undefined; reject(request.error); };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
  });
}

async function writeAssets(key: string, assets: Assets) {
  const bytes = Object.values(assets).flat().reduce((n, image) => n + image.data.length, 0);
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "sizes"], "readwrite", { durability: "strict" });
    const sizes = tx.objectStore("sizes");
    const images = tx.objectStore("images");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    sizes.delete(key);
    images.delete(key);
    if (!bytes) return;
    const read = sizes.getAll();
    read.onsuccess = () => {
      if (read.result.reduce((total, size) => total + size, bytes) > maxBytes) {
        tx.abort();
        return;
      }
      sizes.put(bytes, key);
      images.put(assets, key);
    };
  });
}

async function readAssets(key: string): Promise<Assets> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction("images").objectStore("images").get(key);
    request.onsuccess = () => resolve(request.result || {});
    request.onerror = () => reject(request.error);
  });
}

export async function saveQueue(key: string, items: QueuedDraft[], editing?: QueuedDraft | null) {
  const assets: Assets = {};
  function encode(item: QueuedDraft): Saved {
    let imageKey: string | undefined;
    if (item.images.length) {
      imageKey = imageIds.get(item.images) ?? crypto.randomUUID();
      imageIds.set(item.images, imageKey);
      assets[imageKey] = item.images;
    }
    return { id: item.id, text: item.text, imageKey, missingImages: item.missingImages, uncertain: item.uncertain };
  }
  assertQueueCurrent(key);
  if (items.length) {
    const raw = JSON.stringify({ items: items.map(encode), editing: editing ? encode(editing) : null });
    localStorage.setItem(key, raw);
    observed.set(key, raw);
  } else {
    localStorage.removeItem(key);
    observed.delete(key);
  }
  window.dispatchEvent(new Event("omp:queue-change"));
  const signature = Object.keys(assets).sort().join(",");
  const current = writes.get(key);
  if (current?.signature === signature) return current.done;
  if (!current && (lastKeys.get(key) ?? "") === signature) return;
  // Keep the text manifest synchronous but serialize image writes. A later
  // save of an identical attachment must wait for the first transaction.
  const done = (current?.done ?? Promise.resolve()).catch(() => {}).then(() => writeAssets(key, assets));
  writes.set(key, { signature, done });
  try {
    await done;
    if (signature) lastKeys.set(key, signature);
    else lastKeys.delete(key);
  } catch (error) {
    lastKeys.set(key, "retry");
    throw error;
  } finally {
    if (writes.get(key)?.done === done) writes.delete(key);
  }
}

async function load(key: string, preview = false) {
  const raw = localStorage.getItem(key);
  const data = JSON.parse(raw || "null");
  // Migrate the original text-only queue and in-flight record.
  // An unrecognized or truncated manifest must not be interpreted as an
  // empty queue. Hydrating an empty queue deletes the original record.
  if (raw !== null && !Array.isArray(data) && !Array.isArray(data?.items) &&
      !(data?.id && typeof data.text === "string")) {
    throw Error("Invalid saved queue.");
  }
  const saved: Saved[] = Array.isArray(data) ? data : data?.items ?? (data?.id ? [data] : []);
  if (!Array.isArray(saved) || new Set(saved.map(item => item.id)).size !== saved.length ||
      (data?.editing && !saved.some(item => item.id === data.editing.id))) {
    throw Error("Invalid saved queue entries.");
  }
  const hasImages = saved.some(item => item.imageKey) || data?.editing?.imageKey;
  // An unavailable database differs from a missing file. Never rewrite a
  // recoverable attachment manifest after a transient storage error.
  const assets: Assets = hasImages ? await readAssets(key) : {};
  if (!preview) lastKeys.set(key, hasImages ? Object.keys(assets).sort().join(",") || "missing" : "");
  function decode(item: Saved): QueuedDraft {
    if (typeof item.id !== "string" || typeof item.text !== "string") throw Error("Invalid saved message.");
    const images = item.imageKey && Object.hasOwn(assets, item.imageKey) ? assets[item.imageKey] : [];
    if (!Array.isArray(images) || images.some(image => !image?.data || typeof image.data !== "string" ||
        typeof image.mimeType !== "string")) throw Error("Invalid saved image.");
    if (item.imageKey && images.length) imageIds.set(images, item.imageKey);
    return { id: item.id, text: item.text, images, uncertain: item.uncertain,
      missingImages: !!item.missingImages || (!!item.imageKey && !images.length) };
  }
  const items = saved.map(decode);
  const editing = data?.editing && items.some(item => item.id === data.editing.id) ? decode(data.editing) : null;
  if (localStorage.getItem(key) !== raw) throw new QueueConflict();
  if (!preview) {
    if (raw) observed.set(key, raw);
    else observed.delete(key);
  }
  return { items, editing };
}

export async function readQueue(owner: string, bridge: string | null, includePending: boolean) {
  const { items, editing } = await load(storageKey(owner));
  if (includePending) {
    const pendingQueue = await load(pendingKey(owner));
    if (pendingQueue.items.length > 1 || pendingQueue.editing) throw Error("Invalid saved submission.");
    const pending = pendingQueue.items[0];
    if (pending) {
      const queued = items.find(item => item.id === pending.id);
      if (!queued) items.unshift({ ...pending, uncertain: true });
      // A crash during migration can leave the pending store as the only
      // complete copy. Keep the saved edit distinct from the original.
      else if (queued.missingImages && pending.images.length) {
        queued.images = pending.images;
        queued.missingImages = false;
      }
    }
  }
  const sessionId = owner.slice("session:".length);
  const statuses = new Map<string, string>();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4000);
  try {
    for (let i = 0; bridge && i < items.length; i += 256) {
      const ids = items.slice(i, i + 256).map(item => item.id);
      const results = await api("/api/delivery", { method: "POST", body: JSON.stringify({ key: bridge, sessionId, ids }), signal: controller.signal });
      for (const result of results) if (result.sessionId === sessionId) statuses.set(result.id, result.status);
    }
  } catch { /* Offline or older server. Recovered messages always require review. */ }
  finally { window.clearTimeout(timeout); }
  assertQueueCurrent(storageKey(owner));
  if (includePending) assertQueueCurrent(pendingKey(owner));
  const retained = items.filter(item => statuses.get(item.id) !== "accepted");
  for (const item of retained) {
    const status = statuses.get(item.id);
    // Only a stale reservation requires an explicit new delivery ID.
    // Unknown or still-active submissions retain their original idempotency key.
    item.uncertain = status === "pending";
  }
  // A concurrent window may have submitted the original while this edit was open.
  if (editing && !retained.some(item => item.id === editing.id)) {
    retained.unshift({ ...editing, id: crypto.randomUUID(), uncertain: true });
    return { items: retained, editing: null };
  }
  return { items: retained, editing };
}

export function hasSavedQueue(owner: string) {
  try { return !!(localStorage.getItem(storageKey(owner)) || localStorage.getItem(pendingKey(owner))); }
  catch { return false; }
}

// A first submission can fail before Pi creates a history file. Keep that
// recovery copy reachable from Home without attaching it to a different chat.
export function queueOwners() {
  try {
    const owners = new Set<string>();
    for (let i = 0; i < localStorage.length; i++) {
      const match = /^ompfe\.(?:pending|submitting)\.(session:.+)$/.exec(localStorage.key(i) ?? "");
      if (match) owners.add(match[1]);
    }
    return [...owners];
  } catch { return []; }
}

function version(owner: string) {
  return [localStorage.getItem(storageKey(owner)), localStorage.getItem(pendingKey(owner))];
}

export async function inspectQueue(owner: string) {
  const snapshot = version(owner);
  const [queue, pending] = await Promise.all([load(storageKey(owner), true), load(pendingKey(owner), true)]);
  const rows = [...pending.items];
  for (const draft of queue.items) {
    const existing = rows.findIndex(item => item.id === draft.id);
    if (existing < 0) rows.push(draft);
    else if (rows[existing].missingImages) rows[existing] = draft;
  }
  if (queue.editing) rows.push(queue.editing);
  return { owner, snapshot, rows };
}

export async function discardOrphan({ owner, snapshot }: Awaited<ReturnType<typeof inspectQueue>>) {
  if (!navigator.locks) throw new Error("Cannot verify ownership. Keep this recovery copy.");
  await navigator.locks.request("ompfe.composer." + owner, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error("This queue is still open. Switch chats or close the owning window first.");
    if (version(owner).some((raw, index) => raw !== snapshot[index])) throw new QueueConflict();
    for (const key of [storageKey(owner), pendingKey(owner)]) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      observed.set(key, raw);
      lastKeys.set(key, "clear");
      await saveQueue(key, []);
    }
  });
}
