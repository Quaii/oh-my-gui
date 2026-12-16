export type DraftImage = { data: string; mimeType: string; name?: string; size?: number };

export type QueuedDraft = {
  id: string;
  text: string;
  images: DraftImage[];
  missingImages?: boolean;
  reviewedFailure?: string;
  uncertain?: boolean;
};

export class StaleDelivery extends Error {}

export class QueueFailure extends Error {
  id: string;
  constructor(id: string) {
    super("The previous turn failed or stopped. Review the chat before resuming.");
    this.id = id;
  }
}

export function queueOwner(bridge: string | null, state?: { sessionId?: string; sessionFile?: string } | null) {
  if (state?.sessionId) return `session:${state.sessionId}`;
  if (state?.sessionFile) return `file:${state.sessionFile}`;
  return bridge ? `bridge:${bridge}` : null;
}

export function moveQueuedDraft(items: QueuedDraft[], id: string, offset: -1 | 1) {
  const from = items.findIndex(item => item.id === id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function reorderQueuedDrafts(items: QueuedDraft[], order: string[]) {
  if (items.length !== order.length || new Set(order).size !== order.length) return items;
  const byId = new Map(items.map(item => [item.id, item]));
  if (order.some(id => !byId.has(id))) return items;
  return order.map(id => byId.get(id)!);
}

export async function deliverComposerDraft({
  bridge, owner, draft, interrupt, canSend, call,
}: {
  bridge: string;
  owner: string;
  draft: QueuedDraft;
  interrupt: boolean;
  canSend: () => boolean;
  call: (command: Record<string, unknown>) => Promise<{
    ok: boolean;
    error?: string;
    queueWhenIdle?: boolean;
    staleDelivery?: boolean;
    uncertainDelivery?: boolean;
    data?: { queueFailure?: string; interruptedTurn?: unknown; interruptedJobs?: number; sessionId?: string; sessionFile?: string; isStreaming?: boolean; isSettled?: boolean; isCompacting?: boolean; pendingMessageCount?: number; toolPolicy?: {proposal?: unknown}; pendingInteraction?: boolean };
  }>;
}): Promise<"sent" | "wait"> {
  if (!canSend()) return "wait";
  if (draft.missingImages) throw Error("Reattach the missing images before sending.");
  const status = await call({ type: "get_state", light: true });
  if (!status.ok || !status.data) throw Error(status.error || "Could not check whether Pi is ready.");
  if (!canSend()) return "wait";
  const state = status.data;
  if (queueOwner(bridge, state) !== owner) throw Error("The queued message belongs to a different chat.");
  if (state.interruptedTurn || state.interruptedJobs) throw Error("Review the interrupted work in this chat before resuming.");
  if (state.toolPolicy?.proposal || state.pendingInteraction) return "wait";
  if (!interrupt && (state.isSettled === false || state.isStreaming || state.isCompacting || (state.pendingMessageCount ?? 0) > 0)) return "wait";
  if (state.queueFailure && state.queueFailure !== draft.reviewedFailure) throw new QueueFailure(state.queueFailure);
  const images = draft.images.map(({ data, mimeType }) => ({ type: "image", data, mimeType }));
  if (interrupt && !state.isStreaming) throw Error("The agent finished. Resume to send as a new turn.");
  const response = await call({ type: interrupt ? "steer" : "prompt", message: draft.text,
    queuedDraft: true, expectedSession: state.sessionId, ...(draft.reviewedFailure ? { reviewedFailure: draft.reviewedFailure } : {}),
    ...(images.length ? { images } : {}) });
  if (!response.ok && !interrupt && response.queueWhenIdle) return "wait";
  if (!response.ok && (response.staleDelivery || response.uncertainDelivery)) throw new StaleDelivery(response.error);
  if (!response.ok) throw Error(response.error || "Pi did not accept the queued message.");
  return "sent";
}
