import { useEffect, useRef, useState } from "react";
import { drainWrites, resetObservation } from "./queue-storage";

type Ticket = {
  controller: AbortController;
  status: "waiting" | "blocked" | "owned" | "failed";
  release: () => void;
};

// An active composer and its background deliveries share one origin-scoped lock.
// Closing/crashing the owning window releases the Web Lock without stale leases.
export function useQueueOwnership(owner: string | null, retained: Set<string>, forget: (key: string) => void) {
  const tickets = useRef(new Map<string, Ticket>());
  const [, refresh] = useState(0);
  const supported = typeof navigator !== "undefined" && !!navigator.locks;
  useEffect(() => {
    const all = tickets.current;
    for (const [key, ticket] of all) {
      if (key === owner || (ticket.status === "owned" && retained.has(key))) continue;
      all.delete(key);
      ticket.controller.abort();
      ticket.release();
      if (ticket.status === "owned") forget(key);
    }
    if (!supported || !owner || all.has(owner)) return;
    const controller = new AbortController();
    const ticket: Ticket = { controller, status: "waiting", release: () => {} };
    all.set(owner, ticket);
    const change = (status: Ticket["status"]) => {
      if (controller.signal.aborted) return;
      ticket.status = status;
      refresh(n => n + 1);
    };
    const timer = window.setTimeout(() => change("blocked"), 325);
    void navigator.locks.request("ompfe.composer." + owner, { mode: "exclusive", signal: controller.signal }, async () => {
      window.clearTimeout(timer);
      if (controller.signal.aborted) return;
      resetObservation(owner);
      await new Promise<void>(resolve => {
        ticket.release = resolve;
        change("owned");
      });
      // A replacement window must never hydrate a half-finished image migration.
      await drainWrites(owner);
    }).catch(() => {
      window.clearTimeout(timer);
      change("failed");
    });
  });
  useEffect(() => {
    const all = tickets.current;
    return () => {
      for (const ticket of all.values()) {
        ticket.controller.abort();
        ticket.release();
      }
      all.clear();
    };
  }, []);
  const state = owner && supported ? tickets.current.get(owner)?.status ?? "waiting" : "owned";
  return {
    owned: state === "owned",
    reason: state === "failed" ? "Could not lock this chat. Reopen this window to edit the queue." :
      state === "blocked" ? "Another window owns this draft and queue. Finish its queued messages and switch chats there, or close that window." : "",
  };
}
