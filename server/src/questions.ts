import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export type DesktopDialog = (request: Record<string, unknown>, signal?: AbortSignal) =>
  Promise<Record<string, unknown>>;

const question = (freebuff: boolean) => Type.Object({
  question: Type.String({ minLength: 1, maxLength: 1024 }),
  header: Type.Optional(Type.String({ maxLength: 48 })),
  multiSelect: Type.Optional(Type.Boolean()),
  recommended: Type.Optional(Type.Integer({ minimum: 0, maximum: freebuff ? 31 : 3, description: "Zero-based index of the suggested option." })),
  options: Type.Array(Type.Object({
    label: Type.String({ minLength: 1, maxLength: 120 }),
    description: Type.Optional(Type.String({ maxLength: 1024 })),
    preview: Type.Optional(Type.String({ maxLength: 4096 })),
  }), { minItems: 2, maxItems: freebuff ? 32 : 4 }),
});

// Freebuff registers missing tools during session_start. Its ask_user fallback
// has no UI, so supply a real SDK tool before that hook sees the tool list.
// Leave other extensions' implementations and Pi's tool filters intact.
export function freebuffQuestionTools(extensions: readonly { resolvedPath: string; tools: Map<string, unknown> }[], dialog: DesktopDialog) {
  const loaded = extensions.some(extension =>
    /(?:^|\/)pi-freebuff\/extensions\/freebuff\.js$/i.test(extension.resolvedPath.replaceAll("\\", "/")));
  if (!loaded || extensions.some(extension => extension.tools.has("ask_user"))) return [];
  return [questionTool("ask_user", dialog)];
}

// RPIV's RPC fallback only offers sequential select/input dialogs. In the
// desktop host register the same tool shape using Pi's extension API. Wait
// until startup so any independently registered tool takes precedence.
export function installQuestions(pi: ExtensionAPI, dialog: DesktopDialog) {
  pi.on("session_start", () => {
    if (pi.getAllTools().some(tool => tool.name === "ask_user_question")) return;
    pi.registerTool(questionTool("ask_user_question", dialog));
  });
}

function questionTool(name: "ask_user_question" | "ask_user", dialog: DesktopDialog) {
  const freebuff = name === "ask_user";
  return defineTool({
    name,
    label: "Ask a question",
    exposure: "model-only",
    description: "Clarify user preferences with multiple choice questions and wait for answers. Give distinct options. The user can also type a custom answer. Never request secrets or tool approvals.",
    parameters: Type.Object({ questions: Type.Array(question(freebuff), { minItems: 1, maxItems: freebuff ? 16 : 4 }) }),
    async execute(_id, input, signal, _update, ctx) {
      if (!ctx.hasUI) throw new Error("Questions require an interactive chat.");
      const questions = input.questions.map((q, index) => {
        const labels = q.options.map(option => option.label.trim());
        if (!q.question.trim() || labels.includes("") || new Set(labels).size !== labels.length ||
            (q.recommended !== undefined && !q.options[q.recommended])) {
          throw new Error("Provide a question with distinct choices and a valid recommendation.");
        }
        return { ...q, id: String(index), multi: q.multiSelect === true };
      });
      const supportsImages = ctx.model?.input.includes("image") === true;
      const result = await dialog({ method: "ask", blockedKind: "question", questions,
        acceptsEvidence: supportsImages ? "image" : "text" }, signal ?? ctx.signal);
      if (result.cancelled) return {
        content: [{ type: "text", text: "The user dismissed the questions. No decision was made." }],
        details: { cancelled: true, answers: [] },
      };
      const replies = result.answers;
      if (!Array.isArray(replies) || replies.length !== questions.length) throw new Error("Incomplete answers.");
      const images: { type: "image"; mimeType: string; data: string }[] = [];
      let totalBytes = 0;
      const answers = questions.map((q, index) => {
        const answer = replies[index];
        const selected: unknown = answer?.selectedOptions;
        const text = typeof answer?.customInput === "string" ? answer.customInput.trim() : "";
        if (answer?.id !== q.id || !Array.isArray(selected) || selected.length > q.options.length ||
            selected.some(label => !q.options.some(option => option.label === label)) ||
            new Set(selected).size !== selected.length || text.length > 8000 ||
            (!selected.length && !text) || (!q.multi && selected.length + Number(!!text) > 1)) {
          throw new Error("Invalid answer for question " + (index + 1));
        }
        const file = answer.evidence;
        const response = { question: q.question, selectedOptions: selected, customInput: text || undefined };
        if (!file) return response;
        if (typeof file.label !== "string" || !file.label || file.label.length > 255) throw Error("Invalid attachment name.");
        if (typeof file.text === "string" && file.text.trim() && Buffer.byteLength(file.text) <= 65536) {
          totalBytes += Buffer.byteLength(file.text);
          return { ...response, attachment: { name: file.label, text: file.text } };
        }
        if (!supportsImages || !["image/jpeg", "image/png", "image/webp"].includes(file.mimeType) ||
            typeof file.data !== "string" || file.data.length > 5600000 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(file.data)) {
          throw Error("Unsupported question attachment.");
        }
        totalBytes += Buffer.byteLength(file.data, "base64");
        images.push({ type: "image", data: file.data, mimeType: file.mimeType });
        return { ...response, attachment: { name: file.label, imageNumber: images.length } };
      });
      if (totalBytes > 4 * 1024 * 1024) throw Error("Question attachments exceed 4 MB.");
      return {
        content: [{ type: "text", text: JSON.stringify(answers) }, ...images],
        details: { cancelled: false, answers: answers.map(({ question, selectedOptions, customInput }) =>
          ({ question, selectedOptions, customInput })) },
      };
    },
  });
}
