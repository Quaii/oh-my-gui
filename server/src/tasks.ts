import type { SessionManager } from "@earendil-works/pi-coding-agent";

type Task = { id: number; subject: string; status: "pending" | "in_progress" | "completed" | "deleted" };

function snapshot(value: unknown) {
  const data = value as { nextId?: number; tasks?: Task[] } | null;
  if (!Number.isSafeInteger(data?.nextId) || !Array.isArray(data?.tasks) ||
      !data.tasks.every(task => task && Number.isSafeInteger(task.id) && typeof task.subject === "string" &&
        ["pending", "in_progress", "completed", "deleted"].includes(task.status))) return;
  return data.tasks.filter(task => task.status !== "deleted").map(({ id, subject, status }) => ({ id, subject, status }));
}

// RPIV records snapshots even for nested calls. Older sessions only have tool results.
// Keep only the latest task state, never an extra copy of the transcript.
// Rebuild on a branch switch, including a rewind with an unchanged entry count.
export function taskReader() {
  let previous: { session: string; leaf: string | null; tasks: Task[]; authoritative: boolean } | undefined;
  return (manager: SessionManager) => {
    const session = manager.getSessionId();
    const leaf = manager.getLeafId();
    let cursor = leaf;
    let fallback: Task[] | undefined;
    while (cursor && !(previous?.session === session && previous.leaf === cursor)) {
      const entry = manager.getEntry(cursor);
      if (!entry) break;
      if (entry.type === "custom" && entry.customType === "rpiv-todo-state") {
        const tasks = snapshot(entry.data);
        if (tasks) {
          previous = { session, leaf, tasks, authoritative: true };
          return tasks;
        }
      } else if (!fallback && entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "todo") {
        fallback = snapshot(entry.message.details);
      }
      cursor = entry.parentId;
    }
    const inherited = previous?.session === session && previous.leaf === cursor ? previous : undefined;
    const tasks = inherited?.authoritative ? inherited.tasks : fallback ?? inherited?.tasks ?? [];
    previous = { session, leaf, tasks, authoritative: !!inherited?.authoritative };
    return tasks;
  };
}
