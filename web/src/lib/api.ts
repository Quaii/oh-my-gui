import {localMessage} from "./language";
export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  let text: string;
  try {
    res = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers || {}) },
    });
    text = await res.text();
  } catch (error) {
    if (init?.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    const read = !init?.method || init.method === "GET";
    throw new Error(localMessage(read
      ? "Can’t reach the local Pi service. Check that Oh My GUI is running and try again."
      : "Lost contact with the local Pi service. Check whether the change went through before trying again."));
  }
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    if (!res.ok && text.length <= 512 && !text.trimStart().startsWith("<")) throw new Error(text);
    // Don't put an HTML error page in a notification.
    throw new Error("The local service returned an unexpected response (HTTP " + res.status + "). Reopen Oh My GUI if this continues.");
  }
  if (!res.ok) {
    const message = typeof body?.error === "string" ? body.error.trim() : "";
    if (message) throw new Error(localMessage(message));
    if (res.status === 401 || res.status === 403) throw new Error("Access denied. Reopen Oh My GUI to reconnect to the local service.");
    if (res.status === 409) throw new Error("This changed elsewhere. Review the latest version before saving again.");
    throw new Error("The local service couldn’t finish the request (HTTP " + res.status + ").");
  }
  return body as T;
}

export const get = <T = any>(p: string) => api<T>(p);
export const post = <T = any>(p: string, body: unknown) => api<T>(p, { method: "POST", body: JSON.stringify(body) });
export const put = <T = any>(p: string, body: unknown) => api<T>(p, { method: "PUT", body: JSON.stringify(body) });
export const del = <T = any>(p: string) => api<T>(p, { method: "DELETE" });

/** A lost HTTP response may mean Pi already accepted the message. Never replay it blindly. */
export async function submitMessage(key: string, cmd: Record<string, unknown>, requestId = crypto.randomUUID() as string) {
  try {
    // Bound admission only. A timeout does not cancel the underlying Pi turn.
    return await api("/api/cmd", {
      method: "POST", body: JSON.stringify({ key, cmd: { ...cmd, requestId } }),
      // Slash commands can deliberately block on interactive extension UI.
      signal: String(cmd.message ?? "").startsWith("/") ? undefined : AbortSignal.timeout(60_000),
    });
  } catch {
    const query = new URLSearchParams({ key, id: requestId });
    // Give a request still being admitted a short chance to settle without
    // resubmitting its text. A stale reservation needs explicit user review.
    for (const delay of [0, 400, 1000]) {
      if (delay) await new Promise(resolve => window.setTimeout(resolve, delay));
      const receipt = await api("/api/delivery?" + query, { signal: AbortSignal.timeout(2000) }).catch(() => null);
      if (!receipt || receipt.sessionId !== cmd.expectedSession) continue;
      if (receipt.status === "accepted") return { ok: true };
      if (receipt.status === "rejected") return { ok: false, error: "Message rejected. Review before retrying." };
      if (receipt.status === "pending") return { ok: false, staleDelivery: true,
        error: "Delivery is uncertain. Check the original chat before sending a new copy." };
    }
    return { ok: false, uncertainDelivery: true, error: "Delivery uncertain. Check the original conversation before resuming." };
  }
}

/** Subscribe to the SSE stream. Returns an unsubscribe function. */
export function subscribeEvents(
  key: string,
  onRecord: (rec: any) => void,
  onStatus?: (s: "open" | "closed" | "error") => void
): () => void {
  let es: EventSource;
  let retry: number | undefined;
  let attempts = 0;
  let closed = false;
  // Batch deltas only. Flush before lifecycle or dialog events so ordering
  // is preserved, including when a background tab throttles timers.
  let pending: any[] = [];
  let timer: number | undefined;
  function flush() {
    window.clearTimeout(timer);
    timer = undefined;
    const batch = pending;
    pending = [];
    for (const record of batch) onRecord(record);
  }
  function receive(ev: MessageEvent) {
    const record = JSON.parse(ev.data);
    if (record.type === "snapshot") attempts = 0;
    if (record.type === "message_update" || record.type === "tool_execution_update") {
      // Combine adjacent token fragments only within the same content block.
      // Avoid copying the entire growing message once per token in the reducer.
      const last = pending.at(-1)?.assistantMessageEvent;
      const next = record.assistantMessageEvent;
      if (next && last && !next.partial && !last.partial &&
          ["text_delta", "thinking_delta", "toolcall_delta"].includes(next.type) &&
          next.type === last.type && next.contentIndex === last.contentIndex &&
          typeof next.delta === "string" && typeof last.delta === "string") {
        next.delta = last.delta + next.delta;
        pending[pending.length - 1] = record;
      } else pending.push(record);
      if (pending.length >= 32) flush();
      else timer ??= window.setTimeout(flush, 40);
    } else {
      flush();
      onRecord(record);
    }
  };
  function connect() {
    if (closed) return;
    es = new EventSource(`/api/events?key=${encodeURIComponent(key)}`);
    es.onopen = () => onStatus?.("open");
    es.onmessage = receive;
    es.onerror = disconnected;
  }
  function disconnected() {
    if (closed) return;
    // Drop buffered partial deltas. The next snapshot is authoritative.
    window.clearTimeout(timer);
    timer = undefined;
    pending = [];
    onStatus?.("error");
    // Some transient HTTP errors permanently close EventSource. Retry the
    // original bridge only. Never create a replacement session or resend.
    if (es.readyState === EventSource.CLOSED && attempts < 5) {
      window.clearTimeout(retry);
      retry = window.setTimeout(connect, 1000 * (2 ** attempts++));
    }
  }
  connect();
  return () => {
    closed = true;
    window.clearTimeout(retry);
    window.clearTimeout(timer);
    es.close();
    onStatus?.("closed");
  };
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n)) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)}${units[i]}`;
}

export function money(n: number | null | undefined): string {
  if (typeof n !== "number") return "-";
  if (n === 0) return "$0.00";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

export function ago(iso: string | number | undefined): string {
  if (!iso) return "";
  const t = typeof iso === "number" ? iso : Date.parse(iso);
  const d = Date.now() - t;
  const m = Math.floor(d / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(t).toLocaleDateString();
}
