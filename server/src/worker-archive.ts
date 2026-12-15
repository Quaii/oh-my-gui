import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { SESSIONS_DIR, customSessionDir } from "./sessions.ts";
import { workspacePath } from "../../shared/workspace.ts";

function messageText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content.filter(block => block?.type === "text" && typeof block.text === "string")
    .map(block => block.text).join("\n").trim();
}

// Read from the server-owned link, never a path from the request. Avoid launching
// extensions, migrating session files or retaining whole transcripts on the server.
export async function archivedWorker(id: string, file: string, cwd: string) {
  const custom = customSessionDir();
  const root = await realpath(custom ?? SESSIONS_DIR);
  const target = path.join(await realpath(path.dirname(file)), path.basename(file));
  const relative = path.relative(root, target);
  if (path.isAbsolute(relative) || relative.split(path.sep)[0] === ".." ||
      relative.split(path.sep).length !== (custom ? 1 : 2) ||
      !target.endsWith(".jsonl") || !(await lstat(target)).isFile()) throw Error("Invalid saved subagent chat.");
  const handle = await open(target, "r");
  try {
    const { size } = await handle.stat();
    if (!size) throw Error("The subagent has not saved this task yet.");
    const header = Buffer.alloc(Math.min(size, 65536));
    await handle.read(header, 0, header.length, 0);
    const first = JSON.parse(header.toString().split("\n", 1)[0]);
    if (first.type !== "session" || first.id !== id || typeof first.cwd !== "string" ||
      workspacePath(first.cwd) !== workspacePath(cwd)) throw Error("The saved conversation no longer matches this subagent.");

    // Walk the active leaf backward via parentId. Skip other branches and do
    // not show an older reply after a failed, interrupted or unfinished turn.
    let cursor = size;
    let parent: string | null | undefined;
    let task = "";
    let result: string | undefined;
    let failure: string | undefined;
    let seen = false;
    let remainder = Buffer.alloc(0);
    while (cursor > 0 && parent !== null) {
      const length = Math.min(256 * 1024, cursor);
      const bytes = Buffer.allocUnsafe(length);
      cursor -= length;
      if ((await handle.read(bytes, 0, length, cursor)).bytesRead !== length) throw Error("The conversation changed. Reload the task.");
      const data = Buffer.concat([bytes, remainder]);
      let end = data.length;
      while (end > 0 && parent !== null) {
        const start = data.lastIndexOf(10, end - 1);
        if (start < 0 && cursor) break;
        const line = data.toString("utf8", start + 1, end).trim();
        end = Math.max(start, 0);
        if (!line) continue;
        const entry = JSON.parse(line);
        if (entry.type === "session" || !entry.id || (parent !== undefined && entry.id !== parent)) continue;
        parent = entry.parentId ?? null;
        if (entry.type !== "message") continue;
        const { message } = entry;
        if (message.role === "user" && !message.synthetic) task = messageText(message.content).slice(0, 32000);
        if (seen) continue;
        seen = true;
        if (message.role === "assistant" && message.stopReason === "stop") {
          const text = messageText(message.content);
          if (text) result = text.length > 12000 ? text.slice(0, 12000) + "…" : text;
        } else if (message.role === "assistant" && ["error", "aborted"].includes(message.stopReason)) {
          failure = String(message.errorMessage || "Turn stopped or interrupted.").slice(0, 500);
        }
      }
      if (end > 16 * 1024 * 1024) throw Error("A large entry needs the full chat viewer.");
      remainder = Buffer.from(data.subarray(0, end));
    }
    return { id, task, result, failure };
  } finally { await handle.close(); }
}
