import type { SessionEntry } from "@earendil-works/pi-coding-agent";

type Task = { id: number; subject: string; status: "pending" | "in_progress" | "completed" | "deleted" };

function snapshot(value: unknown) {
  const data = value as { nextId?: number; tasks?: Task[] } | null;
  if (!Number.isSafeInteger(data?.nextId) || !Array.isArray(data?.tasks) ||
      !data.tasks.every(task => task && Number.isSafeInteger(task.id) && typeof task.subject === "string" &&
        ["pending", "in_progress", "completed", "deleted"].includes(task.status))) return;
  return data.tasks.filter(task => task.status !== "deleted").map(({ id, subject, status }) => ({ id, subject, status }));
}

// RPIV records snapshots even for nested calls. Older sessions only have tool results.
export function branchTasks(branch: SessionEntry[]) {
  let fallback: Task[] | undefined;
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type === "custom" && entry.customType === "rpiv-todo-state") {
      const tasks = snapshot(entry.data);
      if (tasks) return tasks;
    } else if (!fallback && entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "todo") {
      fallback = snapshot(entry.message.details);
    }
  }
  return fallback ?? [];
}
