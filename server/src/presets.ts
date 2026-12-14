import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import type { ExtensionFactory, SettingsManager } from "@earendil-works/pi-coding-agent";
import { bundledPackages, type Feature } from "../../shared/presets.ts";
import type { ToolPolicy } from "../../shared/permissions.ts";
import type { BackgroundJobs } from "./background.ts";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { FileHistory } from "./file-history.ts";
import { autoReviewReason, inspectionReviewReason, sensitiveInspection } from "./auto-mode.ts";
import { targetedEdits, workspaceAlias } from "./freebuff-tools.ts";
import { installContextReduction } from "./context-window.ts";
import { installPlan } from "./plan.ts";
import { installQuestions, type DesktopDialog } from "./questions.ts";

const resolve = (name: string) => fileURLToPath(import.meta.resolve(name));
const questions = resolve(bundledPackages.questions);
const tasks = resolve(bundledPackages.tasks + "/index.ts");
const web = resolve(bundledPackages.search + "/dist/index.js");

// A separately configured Pi package stays under the user's control.
export function packagePaths(enabled: Feature[], settings: SettingsManager, flags: {
  tools?: string[]; noTools?: boolean; excludeTools?: string[];
}, structuredQuestions = false) {
  const sources = settings.getPackages().map(pkg => typeof pkg === "string" ? pkg : pkg.source);
  const configured = (name: string) => sources.some(source => source === "npm:" + name || source.startsWith("npm:" + name + "@"));
  const additionalExtensionPaths: string[] = [];
  if (flags.noTools) return { additionalExtensionPaths, desktopQuestions: false };
  if (enabled.includes("search") && !configured(bundledPackages.search)) additionalExtensionPaths.push(web);
  if (enabled.includes("tasks") && !configured(bundledPackages.tasks)) additionalExtensionPaths.push(tasks);
  // The question extension can reactivate itself when a UI appears.
  const ask = "ask_user_question";
  const includeQuestions = enabled.includes("questions") && !configured(bundledPackages.questions) &&
      (!flags.tools || flags.tools.includes(ask)) && !flags.excludeTools?.includes(ask) &&
      !settings.getDefaultTools()?.includes("-" + ask);
  if (includeQuestions && !structuredQuestions) additionalExtensionPaths.push(questions);
  return { additionalExtensionPaths, desktopQuestions: includeQuestions && structuredQuestions };
}

const inspections = new Set(["read", "ls", "find", "grep"]);
const approvalTitles = new Map([
  ["read", "Allow Pi to read these files?"], ["ls", "Allow Pi to list this directory?"],
  ["find", "Allow Pi to find files?"], ["grep", "Allow Pi to search these files?"],
  ["edit", "Allow Pi to edit this file?"], ["write", "Allow Pi to write this file?"],
  ["bash", "Allow Pi to run this command?"], ["powershell", "Allow Pi to run this PowerShell command?"],
]);
const delegates = new WeakMap<ToolPolicy, Map<string, AbortController>>();
export function stopDelegate(policy: ToolPolicy, id: string) {
  const request = delegates.get(policy)?.get(id);
  if (!request) throw Error("This delegated request has finished.");
  request.abort();
}
type Decision = { id: string; tool: string; target: string };
const approvals = new WeakMap<ToolPolicy, Map<string, Decision>>();
export function approvalList(policy: ToolPolicy, revoke?: string) {
  const saved = approvals.get(policy);
  if (!saved) return [];
  if (revoke) {
    for (const [key, item] of saved) if (item.id === revoke) saved.delete(key);
    policy.rememberedCount = saved.size;
  }
  return [...saved.values()];
}

export function forgetApprovals(policy: ToolPolicy) {
  approvals.get(policy)?.clear();
  delete policy.rememberedCount;
}

export function workspaceTools(enabled: Feature[], policy: ToolPolicy, history: FileHistory,
  context: { removed: number; reduced: number }, settings: SettingsManager, bundledPaths: string[],
  desktopQuestions: boolean, dialog: DesktopDialog,
  activeJobs?: () => { session: AgentSession; jobs: BackgroundJobs }): ExtensionFactory {
  return pi => {
    if (desktopQuestions) installQuestions(pi, dialog);
    if (enabled.includes("background") && activeJobs) {
      pi.registerTool({
        name: "background_job", label: "Background job",
        description: "Start a long command in the project, check its output by id, or stop it. Only use for work that needs to run in the background. Never rerun an existing job to check it.",
        parameters: Type.Object({
          action: Type.Union([Type.Literal("start"), Type.Literal("status"), Type.Literal("stop")]),
          shell: Type.Optional(Type.Union([Type.Literal("bash"), Type.Literal("powershell")])),
          command: Type.Optional(Type.String()), id: Type.Optional(Type.String()),
        }),
        async execute(_id, args, signal) {
          signal?.throwIfAborted();
          const {jobs, session} = activeJobs();
          const id = args.action === "start"
            ? jobs.start(session, policy, args.shell || "bash", args.command || "", undefined, "agent")
            : args.id || "";
          jobs.agentJob(id);
          if (args.action === "stop") jobs.cancel(id);
          const job = jobs.agentJob(id);
          return {content: [{type: "text", text: JSON.stringify(job)}], details: job};
        },
      });
    }
    const remembered = new Map<string, Decision>();
    delete policy.rememberedCount;
    approvals.set(policy, remembered);
    pi.registerCommand("forget-approvals", {
      description: "Clear remembered tool approvals for this chat",
      handler: async (_, ctx) => {
        forgetApprovals(policy);
        ctx.ui.notify("Cleared remembered approvals for this chat.");
      },
    });
    // Freebuff supplies its own search, tasks and questions. Let Pi build the
    // prompt and executable tool set together, keeping user extensions and
    // permission hooks. Never remove a tool just because its name matches.
    const desktopSources = new Set(["<inline:workspace>", ...bundledPaths]);
    const suspended = new Set<string>();
    function restoreDesktopTools() {
      if (!suspended.size) return;
      const active = new Set(pi.getActiveTools());
      for (const tool of pi.getAllTools()) {
        if (suspended.has(tool.name) && desktopSources.has(tool.sourceInfo.path)) active.add(tool.name);
      }
      suspended.clear();
      pi.setActiveTools([...active]);
    }
    pi.on("agent_end", restoreDesktopTools);
    pi.on("model_select", event => {
      if (event.model.provider !== "freebuff") restoreDesktopTools();
    });

    if (enabled.includes("reduction")) installContextReduction(pi, context);
    const watch = enabled.includes("history") || enabled.includes("diagnostics");
    if (watch) {
      pi.on("tool_result", async (event, ctx) => {
        if (!["write", "edit", "write_file", "str_replace"].includes(event.toolName)) return;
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

    if (enabled.includes("planning")) installPlan(pi, policy);

    pi.on("before_agent_start", (event, ctx) => {
      if (ctx.model?.provider === "freebuff") {
        const desktopTools = new Set(pi.getAllTools()
          .filter(tool => desktopSources.has(tool.sourceInfo.path))
          .map(tool => tool.name));
        const options = event.systemPromptOptions;
        options.selectedTools = options.selectedTools.filter(name => {
          if (!desktopTools.has(name) || (policy.planning && name === "submit_plan")) return true;
          suspended.add(name);
          return false;
        });
      }
      if (policy.planning || policy.mode === "readOnly") return {
        systemPrompt: event.systemPrompt + "\nRead only. Use built-in file inspection and tool search, bundled local guidance and clarifying questions only. " +
          (policy.planning ? "Investigate and propose a plan. Use submit_plan to present your proposed steps for review. Wait for explicit approval." : "Do not make changes."),
      };
    });
    pi.on("tool_call", async (event, ctx) => {
      const name = event.toolName;
      const source = pi.getAllTools().find(tool => tool.name === name)?.sourceInfo.path;
      const local = source === "<inline:workspace>";
      // Only our SDK dialog is a question by construction. A same-named
      // third-party tool still goes through the normal permission policy.
      if (name === "ask_user" && source === "<sdk:ask_user>") return;
      if (name === "ask_user_question" && (source === questions || (desktopQuestions && local))) return;
      if (name === "submit_plan" && local && policy.planning) return;
      const nativeName = source === "builtin:" + name ? name : workspaceAlias(name, source);
      const inspection = !!nativeName && inspections.has(nativeName);
      const args: Record<string, unknown> = event.input;
      const inspectionReason = inspection && policy.mode === "ask" && !policy.planning
        ? await inspectionReviewReason(ctx.cwd, args) : undefined;
      if ((policy.mode !== "request" || policy.planning) && ((inspection && !inspectionReason) ||
          (name === "tool_search" && source === "builtin:tool-search") ||
          ((name === "web_guidance" || name === "recall_output") && local))) return;
      if (policy.planning || policy.mode === "readOnly") {
        return { block: true, terminate: true, reason: policy.planning ? "Plan mode is read-only." : "This session is read-only." };
      }
      // The bundled delegate asks separately with its target model and request count.
      if ((name === "delegate_task" && local) || (name === "todo" && source === tasks && policy.mode !== "request")) return;
      if (name === "background_job" && local && args.action === "status" && policy.mode !== "request") return;
      const search = enabled.includes("search") && (source === web || /[\\/]pi-web-access[\\/]/.test(source ?? ""));
      // Continue through the checkpoint hook even when a routine edit needs no prompt.
      let approvalReason: string | undefined;
      if (policy.mode === "ask" && !search) {
        if (name === "background_job" && local) approvalReason = args.action === "stop"
          ? "This stops a background process." : "This process may keep running after the turn ends.";
        else if (inspectionReason) approvalReason = inspectionReason;
        else if (!nativeName) approvalReason = "This extension controls its own actions. Auto can’t verify their effects.";
        else if (name === "str_replace" && Array.isArray(args.replacements)) {
          approvalReason = args.replacements.some(change => !change || change.allowMultiple)
            ? "This replacement can change multiple matches."
            : await autoReviewReason(settings, ctx.cwd, "edit", { path: args.path, edits: targetedEdits(args.replacements) });
        } else if (name === "run_terminal_command" && (args.process_type === "BACKGROUND" ||
          (typeof args.cwd === "string" && path.resolve(ctx.cwd, args.cwd) !== path.resolve(ctx.cwd)))) {
          approvalReason = "This command requests background execution or a different working directory.";
        } else approvalReason = await autoReviewReason(settings, ctx.cwd, nativeName, args);
      }
      if (search || policy.mode === "request" || approvalReason) {
        const title = name === "background_job" && local
          ? args.action === "start" ? "Start a background command?" : args.action === "stop" ? "Stop a background command?" : "Read background output?"
          : search ? "Allow web access? External services and summary models may charge fees."
          : approvalTitles.get(nativeName ?? "") ?? "Allow Pi to use " + event.toolName + "?";
        const paths = Array.isArray(args.paths) ? args.paths.map(part => typeof part === "string" ? part : part?.path).join("\n") : undefined;
        const target = String(args.command ?? args.path ?? paths ?? args.query ?? args.id ?? args.cwd ?? ctx.cwd);
        // The preview summary names the verified operation and shows the entire
        // target. Keep ambiguous input and alternate execution contexts visible.
        const expandInput = !nativeName || !!args.cwd || !target || target.length > 4096;
        const input = ctx.cwd + "\n\n" + JSON.stringify(event.input, null, 2);
        // Only remember exact built-in calls in trusted projects. Never carry
        // a decision to another chat, extension, project, or permission mode.
        const key = !search && !inspectionReason && !sensitiveInspection({path:target}) && nativeName && ctx.isProjectTrusted() &&
          (inspection || nativeName === "bash" || nativeName === "powershell") && input.length <= 4096
          ? JSON.stringify([ctx.sessionManager.getSessionId(), policy.mode, source, input]) : undefined;
        if (!key || !remembered.has(key)) {
          const result = ctx.hasUI ? await dialog({
            method: "confirm", blockedKind: "permission", toolApproval: true, title, message: input, approvalReason, approvalTarget: target.slice(0, 4096), expandInput,
            approvalTool: nativeName, canRemember: !!key && remembered.size < 100,
          }, ctx.signal).catch(() => null) : null;
          if (!result || result.cancelled || result.confirmed !== true || ctx.signal?.aborted) {
            const feedback = typeof result?.feedback === "string" ? result.feedback.trim().slice(0, 1000) : "";
            return { block: true, terminate: !feedback, reason: "The user did not approve this tool call." +
              (feedback ? "\nUser feedback: " + feedback : "") };
          }
          if (key && result.remember === true && remembered.size < 100) {
            remembered.set(key, { id: randomUUID(), tool: name, target });
            policy.rememberedCount = remembered.size;
          }
        }
      }
      if ((nativeName === "write" || nativeName === "edit") && typeof args.path === "string") {
        if (!history.claim(args.path)) {
          const reason = "Another chat is editing " + args.path + ". Wait for its turn to finish or work in a separate Git worktree.";
          if (ctx.hasUI) ctx.ui.notify(reason, "warning");
          return { block: true, reason };
        }
        if (watch) await history.capture(event.toolCallId, args.path);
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
        const requests = delegates.get(policy) ?? new Map<string, AbortController>();
        delegates.set(policy, requests);
        const progress = tasks.map(() => ({ id: randomUUID(), status: "running", started: Date.now(), ended: 0 }));
        const notify = () => _update?.({
          content: [], details: { tasks: tasks.length, progress: progress.map(item => ({...item})) },
        });
        notify();
        const results = await Promise.allSettled(tasks.map(async (content, index) => {
          const item = progress[index];
          const controller = new AbortController();
          requests.set(item.id, controller);
          const upstream = signal ?? ctx.signal;
          const combined = upstream ? AbortSignal.any([controller.signal, upstream]) : controller.signal;
          try {
          const answer = await ctx.modelRegistry.complete(model, {
            systemPrompt: review ? "Review the supplied code. Report concrete bugs, impact and suggested fixes." : "Complete the supplied task concisely using only the supplied information.",
            messages: [{ role: "user", content, timestamp: Date.now() }],
          }, { maxTokens: 1024, maxRetries: 0, signal: combined });
          pi.appendUsage({ kind: "delegate", provider: answer.provider, model: answer.model, usage: answer.usage });
          if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error(answer.errorMessage || answer.stopReason);
          item.status = "completed";
          return answer.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
          } catch (error) {
            item.status = combined.aborted ? "cancelled" : "failed";
            throw error;
          } finally {
            requests.delete(item.id);
            item.ended = Date.now();
            notify();
          }
        }));
        return {
          content: results.map(result => ({ type: "text" as const, text: result.status === "fulfilled" ? result.value : "Task failed. " + String(result.reason) })),
          details: { tasks: results.length, progress, failed: results.filter(result => result.status === "rejected").length },
        };
      },
    });
  };
}
