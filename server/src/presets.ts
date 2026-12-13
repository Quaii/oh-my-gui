import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import type { ExtensionFactory, SettingsManager } from "@earendil-works/pi-coding-agent";
import { bundledPackages, type Feature } from "../../shared/presets.ts";
import type { ToolPolicy } from "../../shared/permissions.ts";
import type { FileHistory } from "./file-history.ts";
import { routineToolCall } from "./auto-mode.ts";
import { installContextReduction } from "./context-window.ts";

const resolve = (name: string) => fileURLToPath(import.meta.resolve(name));
const questions = resolve(bundledPackages.questions);
const tasks = resolve(bundledPackages.tasks + "/index.ts");
const web = resolve(bundledPackages.search + "/dist/index.js");

// A separately configured Pi package stays under the user's control.
export function packagePaths(enabled: Feature[], settings: SettingsManager, flags: {
  tools?: string[]; noTools?: boolean; excludeTools?: string[];
}) {
  const sources = settings.getPackages().map(pkg => typeof pkg === "string" ? pkg : pkg.source);
  const configured = (name: string) => sources.some(source => source === "npm:" + name || source.startsWith("npm:" + name + "@"));
  const additionalExtensionPaths: string[] = [];
  if (flags.noTools) return { additionalExtensionPaths };
  if (enabled.includes("search") && !configured(bundledPackages.search)) additionalExtensionPaths.push(web);
  if (enabled.includes("tasks") && !configured(bundledPackages.tasks)) additionalExtensionPaths.push(tasks);
  // The question extension can reactivate itself when a UI appears.
  const ask = "ask_user_question";
  if (enabled.includes("questions") && !configured(bundledPackages.questions) &&
      (!flags.tools || flags.tools.includes(ask)) && !flags.excludeTools?.includes(ask) &&
      !settings.getDefaultTools()?.includes("-" + ask)) additionalExtensionPaths.push(questions);
  return { additionalExtensionPaths };
}

const inspections = new Set(["read", "ls", "find", "grep"]);

export function workspaceTools(enabled: Feature[], policy: ToolPolicy, history: FileHistory,
  context: { removed: number; reduced: number }, settings: SettingsManager): ExtensionFactory {
  return pi => {
    if (enabled.includes("reduction")) installContextReduction(pi, context);
    const watch = enabled.includes("history") || enabled.includes("diagnostics");
    if (watch) {
      pi.on("tool_result", async (event, ctx) => {
        if (event.toolName !== "write" && event.toolName !== "edit") return;
        if (event.isError) { history.discard(event.toolCallId); return; }
        const issues = await history.finish(event.toolCallId, enabled.includes("diagnostics"), ctx.signal);
        if (issues?.length) return {
          content: [...event.content, { type: "text" as const, text: "Local file diagnostics\n" + issues.join("\n") }],
          structuredContent: event.structuredContent,
        };
      });
      pi.on("tool_execution_end", event => { if (event.isError) history.discard(event.toolCallId); });
    }
    let used = 0;
    const parallel = enabled.includes("parallel");
    const limit = parallel ? 2 : 1;

    if (enabled.includes("planning")) {
      pi.registerCommand("plan", {
        description: "Toggle read-only planning for this chat",
        handler: async (args, ctx) => {
          if (!ctx.isIdle() || args.trim()) {
            ctx.ui.notify("Send /plan by itself while Pi is idle, then describe your task.", "warning");
            return;
          }
          policy.planning = !policy.planning;
          ctx.ui.setStatus("plan", policy.planning ? "Plan mode" : undefined);
          ctx.ui.notify(policy.planning ? "Plan mode on. Send /plan again to exit." : "Plan mode off.");
        },
      });
    }

    pi.on("before_agent_start", event => {
      if (policy.planning || policy.mode === "readOnly") return {
        systemPrompt: event.systemPrompt + "\nRead only. Use built-in file inspection and tool search, bundled local guidance and clarifying questions only. " +
          (policy.planning ? "Investigate and propose a plan." : "Do not make changes."),
      };
    });
    pi.on("tool_call", async (event, ctx) => {
      const name = event.toolName;
      const source = pi.getAllTools().find(tool => tool.name === name)?.sourceInfo.path;
      const local = source === "<inline:workspace>";
      if (name === "ask_user_question" && source === questions) return;
      if ((policy.mode !== "request" || policy.planning) && ((inspections.has(name) && source === "builtin:" + name) ||
          (name === "tool_search" && source === "builtin:tool-search") ||
          ((name === "web_guidance" || name === "recall_output") && local))) return;
      if (policy.planning || policy.mode === "readOnly") {
        return { block: true, terminate: true, reason: policy.planning ? "Plan mode is read-only." : "This session is read-only." };
      }
      // The bundled delegate asks separately with its target model and request count.
      if ((name === "delegate_task" && local) || (name === "todo" && source === tasks && policy.mode !== "request")) return;
      const search = enabled.includes("search") && (source === web || /[\\/]pi-web-access[\\/]/.test(source ?? ""));
      // Continue through the checkpoint hook even when a routine edit needs no prompt.
      const routine = policy.mode === "ask" && source === "builtin:" + name &&
        await routineToolCall(settings, ctx.cwd, name, event.input);
      if (search || policy.mode === "request" || (policy.mode === "ask" && !routine)) {
        const title = search ? "Allow web access? External services and summary models may charge fees." : "Allow Pi to use " + event.toolName + "?";
        const input = ctx.cwd + "\n\n" + JSON.stringify(event.input, null, 2);
        const approved = ctx.hasUI && await ctx.ui.confirm(title, input, { signal: ctx.signal }).catch(() => false);
        if (!approved) return { block: true, terminate: true, reason: "The user did not approve this tool call." };
      }
      if (watch && source === "builtin:" + name && (name === "write" || name === "edit") && typeof event.input.path === "string") {
        await history.capture(event.toolCallId, event.input.path);
      }
    });

    if (enabled.includes("guidance")) {
      pi.registerTool({
        name: "web_guidance",
        label: "Modern Web Guidance",
        description: "Search the bundled Google web platform guides by topic, or retrieve a specific guide by ID.",
        parameters: Type.Object({
          action: Type.Union([Type.Literal("search"), Type.Literal("retrieve")]),
          query: Type.String({ minLength: 1, maxLength: 180 }),
        }),
        async execute(_id, { action, query }, signal) {
          if (!query.trim() || query.trimStart().startsWith("-")) throw new Error("Provide a topic or guide ID.");
          const cli = resolve(bundledPackages.guidance + "/skills/modern-web-guidance/modern-web.mjs");
          const { stdout } = await promisify(execFile)(process.execPath, [cli, action, query, "--telemetry=false"], {
            cwd: path.dirname(cli), windowsHide: true, signal, timeout: 15_000, maxBuffer: 1024 * 1024,
          });
          return { content: [{ type: "text", text: stdout.slice(0, 16000) }], details: { truncated: stdout.length > 16000 } };
        },
      });
    }
    if (!enabled.includes("delegation")) return;
    pi.on("agent_start", () => { used = 0; });
    pi.registerTool({
      name: "delegate_task",
      label: "Delegate a task",
      description: "Request user approval for " + (parallel ? "one or two independent tasks or code reviews in parallel" : "one independent task") +
        " using the current model. Supply self-contained instructions. The delegate sees only your text and cannot use tools. Use only when the user requests delegation.",
      parameters: Type.Object({
        tasks: Type.Array(Type.String({ minLength: 1, maxLength: 6000 }), { minItems: 1, maxItems: limit }),
        ...(parallel ? { review: Type.Optional(Type.Boolean({ description: "Review supplied code for correctness and regressions" })) } : {}),
      }),
      async execute(_id, input, signal, _update, ctx) {
        const { tasks, review } = input;
        const model = ctx.model;
        if (!model || !ctx.hasUI || policy.planning || policy.mode === "readOnly") throw new Error("Delegation requires an active model and interactive approval outside read-only mode.");
        if (!tasks.length || used + tasks.length > limit) throw new Error("Delegation limit exceeded for this run.");
        // Reserve before awaiting approval so concurrent calls and repeated denials cannot loop.
        used += tasks.length;
        const title = (review ? "Review with " : "Delegate to ") + model.provider + "/" + model.id + "?";
        const detail = tasks.length + " extra model request(s), up to 1,024 output tokens each. Provider fees may apply.\n\n" + tasks.join("\n\n——\n\n");
        if (!await ctx.ui.confirm(title, detail, { signal: signal ?? ctx.signal })) throw new Error("Delegation declined.");
        signal?.throwIfAborted();
        const results = await Promise.allSettled(tasks.map(async content => {
          const answer = await ctx.modelRegistry.complete(model, {
            systemPrompt: review ? "Review the supplied code. Report concrete bugs, impact and suggested fixes." : "Complete the supplied task concisely using only the supplied information.",
            messages: [{ role: "user", content, timestamp: Date.now() }],
          }, { maxTokens: 1024, maxRetries: 0, signal: signal ?? ctx.signal });
          pi.appendUsage({ kind: "delegate", provider: answer.provider, model: answer.model, usage: answer.usage });
          if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error(answer.errorMessage || answer.stopReason);
          return answer.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
        }));
        return {
          content: results.map(result => ({ type: "text" as const, text: result.status === "fulfilled" ? result.value : "Task failed. " + String(result.reason) })),
          details: { tasks: results.length, failed: results.filter(result => result.status === "rejected").length },
        };
      },
    });
  };
}
