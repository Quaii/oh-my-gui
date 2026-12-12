import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

type RecordMessage = { role: string; toolName?: string; toolCallId?: string; isError?: boolean; content?: unknown };
const supported = new Set(["read", "bash", "powershell", "find", "ls", "grep"]);

function textOutput(message: RecordMessage) {
  if (message.role !== "toolResult" || !message.toolCallId || !supported.has(message.toolName ?? "") ||
      message.isError || !Array.isArray(message.content) || message.content.length !== 1) return;
  const block = message.content[0];
  if (block?.type === "text" && typeof block.text === "string") return block.text as string;
}

// Only transform the provider's context copy. Preserve the tool call/result pairs,
// errors, images, user instructions, recent results and the saved transcript.
export function reduceContext<T extends RecordMessage>(messages: T[]) {
  const seen = new Map<string, string>();
  let removed = 0;
  let reduced = 0;
  let recent = 0;
  const next = messages.slice();
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const text = textOutput(message);
    if (!text) continue;
    const duplicate = seen.get(text);
    if (text.length > 2000 && !duplicate) seen.set(text, message.toolCallId!);
    if (++recent <= 4) continue;
    const recall = "Use recall_output with id " + JSON.stringify(message.toolCallId) + " to read the original result.";
    let replacement: string;
    if (duplicate) replacement = "[Same output as " + duplicate + ". " + recall + "]";
    else if (text.length > 12000) {
      replacement = text.slice(0, 2000) + "\n[Middle omitted. " + recall + "]\n" + text.slice(-2000);
    } else continue;
    next[i] = { ...message, content: [{ type: "text", text: replacement }] };
    reduced++;
    removed += text.length - replacement.length;
  }
  return { messages: next, reduced, removed };
}

export function installContextReduction(pi: ExtensionAPI, stats: { reduced: number; removed: number }) {
  pi.on("context", event => {
    if (!pi.getActiveTools().includes("recall_output")) return;
    const result = reduceContext(event.messages);
    stats.reduced = result.reduced;
    stats.removed = result.removed;
    if (result.reduced) return { messages: result.messages };
  });
  pi.registerTool({
    name: "recall_output", label: "Recall tool output",
    description: "Retrieve an omitted section from a previous tool result in the current branch. Offset counts characters from zero.",
    parameters: Type.Object({ id: Type.String(), offset: Type.Optional(Type.Integer({ minimum: 0 })) }),
    async execute(_id, { id, offset = 0 }, _signal, _update, ctx) {
      const entry = ctx.sessionManager.getBranch().findLast(item => item.type === "message" &&
        item.message.role === "toolResult" && item.message.toolCallId === id);
      const text = entry?.type === "message" && textOutput(entry.message);
      if (!text || offset >= text.length) throw new Error("No saved tool output at this offset in this branch.");
      const end = Math.min(offset + 8000, text.length);
      return {
        content: [{ type: "text", text: text.slice(offset, end) + (end < text.length ? "\n[Next offset " + end + "]" : "") }],
        details: { offset, end, length: text.length },
      };
    },
  });
}
