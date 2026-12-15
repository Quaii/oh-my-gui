import type { NotificationKind } from "./notification-options";
export type ActivityEvent = { session: string; kind: NotificationKind; at: number };
export type Schedule = {
  id: string;
  session: string;
  prompt: string;
  steps?: string | null;
  step?: number;
  at: number;
  every: 0 | 1 | 7;
  state: "scheduled" | "review" | "starting" | "sent" | "paused";
  child?: string;
  automatic: boolean;
  requested: number;
  revision: number;
  provider: string;
  model: string;
};
export function scheduledSteps(task: Schedule): string[] {
  return task.steps ? JSON.parse(task.steps) : [];
}
export type ScheduleRun = { id: string; at: number; child: string | null; outcome: "completed" | "submitted" | "review" | "reminder" };
export type BoardObjective = Pick<NotebookEntry, "id" | "title" | "revision"> & {
  session: string;
  status: "active" | "paused" | "done";
  criteria: { line: number; label: string; done: boolean }[];
};

export function objectiveCriteria(content: string) {
  return content.split("\n").flatMap((text, line) => {
    const match = /^\s*[-*] \[([ xX])\]\s+(.+)$/.exec(text);
    return match ? [{ line, label: match[2].trim(), done: match[1] !== " " }] : [];
  });
}

export function changeCriterion(content: string, line: number, done: boolean) {
  const lines = content.split("\n");
  lines[line] = lines[line].replace(/\[[ xX]\]/, done ? "[x]" : "[ ]");
  return lines.join("\n");
}

export type ActivityLog = {
  runs?: ScheduleRun[];
  events: ActivityEvent[];
  schedules: Schedule[];
  objectives: {id:string; session:string; title:string; status:"active" | "paused"}[];
};

export type NotebookEntry = {
  id: string;
  kind: "objective" | "memory";
  title: string;
  content: string;
  status: "active" | "paused" | "done" | "pinned" | "saved";
  revision: number;
  updated: number;
};
export type NotebookSnapshot = {
  project?: { id: string; name: string; editable: boolean };
  objectivesEnabled: boolean;
  entries: NotebookEntry[];
  hooks: { source: string; events: string[] }[];
};
