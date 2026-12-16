import type { DraftImage } from "./composer-queue";

export type HistoryEdit = { user: any; text: string; images: DraftImage[]; leaf?: string };
export type HistoryDraft = HistoryEdit & {
  token: symbol;
  pending?: boolean;
  attachmentRead?: symbol;
  originalText: string;
  originalImages: DraftImage[];
};

// Keep historical edits owned by their native conversation in this window
// only. They are never persisted or merged into the normal composer draft.
const drafts = new Map<string, HistoryDraft>();
const listeners = new Set<() => void>();
const limit = 8;

export function getHistoryDraft(owner?: string) {
  return owner ? drafts.get(owner) ?? null : null;
}

export function subscribeHistoryDrafts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function writeHistoryDraft(owner: string, update: (draft: HistoryDraft | null) => HistoryDraft | null) {
  const prior = getHistoryDraft(owner);
  const next = update(prior);
  if (next === prior) return;
  if (next) drafts.set(owner, next);
  else drafts.delete(owner);
  listeners.forEach(listener => listener());
}

export function startHistoryDraft(owner: string, edit: HistoryEdit) {
  if (drafts.has(owner) || drafts.size >= limit) return false;
  writeHistoryDraft(owner, () => ({ ...edit, token: Symbol(), originalText: edit.text, originalImages: edit.images }));
  return true;
}

export function beginHistoryAttachmentRead(owner: string, draftToken: symbol) {
  const read = Symbol();
  let started = false;
  writeHistoryDraft(owner, draft => {
    if (!draft || draft.token !== draftToken || draft.attachmentRead || draft.pending) return draft;
    started = true;
    return { ...draft, attachmentRead: read };
  });
  if (!started) return null;
  return (images: DraftImage[], limit: number) => {
    writeHistoryDraft(owner, draft => {
      if (!draft || draft.token !== draftToken || draft.attachmentRead !== read) return draft;
      return {
        ...draft, attachmentRead: undefined,
        images: !draft.pending && images.length ? [...draft.images, ...images].slice(0, limit) : draft.images
      };
    });
  };
}

export function forgetHistoryDraft(owner: string) {
  writeHistoryDraft(owner, () => null);
}

export function hasUnsavedHistoryDrafts() {
  for (const draft of drafts.values()) {
    if (draft.pending || draft.attachmentRead || draft.text !== draft.originalText || draft.images.length !== draft.originalImages.length ||
        draft.images.some((image, index) => image !== draft.originalImages[index])) return true;
  }
  return false;
}
