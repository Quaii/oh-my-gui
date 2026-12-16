import type { NotificationKind } from "./notification-options";
export type ActivityEvent = { session: string; kind: NotificationKind; at: number };
export type Schedule = {
  id: string;
  session: string;
  prompt: string;
  steps?: string | null;
  at: number;
  child?: string | null;
};
export function scheduledSteps(task: Schedule): string[] {
  return task.steps ? JSON.parse(task.steps) : [];
}
export type ScheduleRun = { id: string; at: number; child: string | null; outcome: "completed" | "submitted" | "review" | "reminder" };

export type ActivityLog = {
  runs?: ScheduleRun[];
  events: ActivityEvent[];
  schedules: Schedule[];
};
