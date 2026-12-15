import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

type Status = "pending" | "accepted" | "rejected";
export type Receipt = { sessionId: string; status: Status; error?: string };

// Keep only admission metadata. Never store prompt text, attachments or provider errors.
// A crash between admission and the final write leaves a pending reservation, which
// must be reviewed by the user. Admission does not imply the turn succeeded.
function withLedger<T>(dir: string, work: (db: DatabaseSync) => T) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dir, "gui-delivery.sqlite"));
  try {
    db.exec(`PRAGMA busy_timeout=1500;
      CREATE TABLE IF NOT EXISTS receipts (
        session TEXT, id TEXT, status TEXT, created INTEGER, PRIMARY KEY(session, id)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS receipts_time ON receipts(created);`);
    return work(db);
  } finally { db.close(); }
}

export function reserveDelivery(dir: string, session: string, id: string): Status | null {
  return withLedger(dir, db => {
    const now = Date.now();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM receipts WHERE created < ?").run(now - 30 * 86400_000);
      db.prepare("DELETE FROM receipts WHERE (session,id) IN (SELECT session,id FROM receipts ORDER BY created DESC LIMIT -1 OFFSET 9999)").run();
      const previous = db.prepare("SELECT status FROM receipts WHERE session=? AND id=?").get(session, id);
      if (previous && previous.status !== "rejected") return previous.status as Status;
      db.prepare("INSERT OR REPLACE INTO receipts VALUES (?, ?, 'pending', ?)").run(session, id, now);
      return null;
    } finally { db.exec("COMMIT"); }
  });
}

export function settleDelivery(dir: string, id: string, receipt: Receipt) {
  withLedger(dir, db => {
    db.prepare("UPDATE receipts SET status=? WHERE session=? AND id=?").run(receipt.status, receipt.sessionId, id);
  });
}

export function deliveryStatuses(dir: string, session: string, ids: string[]): Map<string, Status> {
  if (!existsSync(path.join(dir, "gui-delivery.sqlite"))) return new Map();
  return withLedger(dir, db => {
    const lookup = db.prepare("SELECT status FROM receipts WHERE session=? AND id=?");
    const found = new Map<string, Status>();
    for (const id of ids) {
      const result = lookup.get(session, id);
      if (result) found.set(id, result.status as Status);
    }
    return found;
  });
}

export function forgetDeliveries(dir: string, session: string) {
  if (!existsSync(path.join(dir, "gui-delivery.sqlite"))) return;
  withLedger(dir, db => db.prepare("DELETE FROM receipts WHERE session=?").run(session));
}
