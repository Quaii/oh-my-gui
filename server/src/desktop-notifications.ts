import { promises as fs } from "node:fs";
import path from "node:path";
import { AGENT_DIR } from "./sessions.ts";
import { notificationOptions, type NotificationOptions } from "../../shared/notification-options.ts";
import { randomUUID } from "node:crypto";
import { dialogKind } from "./ui-replay.ts";

export type AgentNotification = "turn-complete" | "turn-failed" | "question" | "permission";

export class AgentNotificationEvents {
  private active = false;
  private outcome: "complete" | "error" | "aborted" = "complete";

  accept(record: Record<string, unknown>): AgentNotification | undefined {
    if (record.type === "agent_start") {
      this.active = true;
      this.outcome = "complete";
    }
    if (record.type === "message_end") {
      const message = record.message as { role?: string; stopReason?: string } | undefined;
      if (message?.role === "assistant") this.outcome =
        message.stopReason === "error" || message.stopReason === "aborted" ? message.stopReason : "complete";
    }
    if (record.type === "agent_settled") {
      const notify = this.active && !record.aborted && this.outcome !== "aborted";
      this.active = false;
      if (notify) return this.outcome === "error" ? "turn-failed" : "turn-complete";
    }
    if (record.type === "extension_ui_request" && ["ask", "select", "confirm", "input", "editor"].includes(String(record.method)) &&
      typeof record.id === "string" && record.id) {
      return dialogKind(record);
    }
  }
}

function send(data: object) {
  process.stdout.write("OMP_DESKTOP_NOTIFICATION " + JSON.stringify(data) + "\n");
}

// A pulse expires on its own if the runtime exits or stops responding.
export function wakeWhileWorking() {
  void preferences.then(options => {
    if (options?.keepAwake) send({ kind: "working" });
  });
}

export function sendAgentNotification(kind: AgentNotification, backgroundChat: boolean) {
  void preferences.then(options => {
    if (!options || options.muted.includes(kind)) return;
    if (options.quiet) {
      const now = new Date();
      const time = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
      if (options.start < options.end ? time >= options.start && time < options.end
        : time >= options.start || time < options.end) return;
    }
    send({ kind, backgroundChat, sound: options.sound, taskbar: options.taskbar });
  }).catch(() => { /* Respect quiet hours if preferences cannot be read. */ });
}

type Status = {
  enabled: boolean;
  permission: "granted" | "prompt" | "denied" | "unavailable";
};
type Pending = {
  id: string;
  finish: (value: Status | Error) => void;
};
let pending: Pending | undefined;

export function desktopNotificationStatus(enabled?: boolean): Promise<Status> {
  if (pending) throw Error("A desktop notification request is already open.");
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => pending?.finish(Error("The notification request timed out.")), enabled ? 120_000 : 5_000);
    pending = {
      id,
      finish(value) {
        pending = undefined;
        clearTimeout(timer);
        if (value instanceof Error) reject(value);
        else resolve(value);
      },
    };
    send({ id, enabled });
  });
}

export function receiveDesktopNotification(value: Status & { id: string; error?: string }) {
  if (pending?.id === value.id) {
    pending.finish(value.error ? Error(value.error) : { enabled: value.enabled, permission: value.permission });
  }
}

const file = path.join(AGENT_DIR, "gui-notifications.json");
let preferences = fs.readFile(file, "utf8").then(text => notificationOptions(JSON.parse(text)))
  .catch(error => error.code === "ENOENT" ? notificationOptions() : undefined);

export async function notificationPreferences(value?: NotificationOptions) {
  if (value !== undefined) {
    const next = notificationOptions(value);
    if (next.quiet && next.start === next.end) throw Error("Choose different times for quiet hours.");
    const temp = file + "." + randomUUID() + ".tmp";
    await fs.mkdir(AGENT_DIR, { recursive: true });
    await fs.writeFile(temp, JSON.stringify(next), { mode: 0o600 });
    await fs.rename(temp, file);
    preferences = Promise.resolve(next);
  }
  const current = await preferences;
  if (!current) throw Error("Could not read notification preferences.");
  return current;
}
