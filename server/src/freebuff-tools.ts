import { sandboxCommand } from "./sandbox-command.ts";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { Type } from "typebox";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { BackgroundJobs } from "./background.ts";
import type { ToolPolicy } from "../../shared/permissions.ts";
import {
  createBashTool, createEditTool, createFindTool, createGrepTool, createLsTool, createReadTool,
  createWriteTool, defineTool, type SettingsManager,
} from "@earendil-works/pi-coding-agent";

// Freebuff registers missing wire names on session_start. Supply workspace-bound
// Pi implementations before then. Only our own SDK tools get this normalization.
const aliases = new Map([
  ["list_directory", "ls"], ["read_files", "read"], ["glob", "find"], ["code_search", "grep"],
  ["write_file", "write"], ["str_replace", "edit"], ["run_terminal_command", "bash"],
]);

export function workspaceAlias(name: string, source?: string) {
  return source === "<sdk:" + name + ">" ? aliases.get(name) : undefined;
}

const replacement = Type.Object({
  oldString: Type.String({ minLength: 1 }), newString: Type.String(), allowMultiple: Type.Optional(Type.Boolean()),
});
export function targetedEdits(replacements: { oldString: string; newString: string }[]) {
  return replacements.map(({ oldString, newString }) => ({ oldText: oldString, newText: newString }));
}

export function freebuffWorkspaceTools(
  extensions: readonly { resolvedPath: string; tools: Map<string, unknown> }[], settings: SettingsManager,
  policyState: ToolPolicy,
  activeJobs?: () => { session: AgentSession; jobs: BackgroundJobs; policy: ToolPolicy },
) {
  if (!extensions.some(ext => /(?:^|\/)pi-freebuff\/extensions\/freebuff\.js$/i.test(ext.resolvedPath.replaceAll("\\", "/")))) return [];
  const file = Type.String({ minLength: 1 });
  const positive = Type.Integer({ minimum: 1 });
  const cwd = Type.Optional(Type.String());
  const tools = [
    defineTool({
      name: "list_directory", label: "List directory", description: "List files and folders relative to this workspace.",
      parameters: Type.Object({ path: Type.Optional(Type.String()) }),
      execute(id, args, signal, _, ctx) {
        return createLsTool(ctx.cwd).execute(id, { path: args.path || ".", limit: 500 }, signal);
      },
    }),
    defineTool({
      name: "read_files", label: "Read files", description: "Read text files with optional line ranges.",
      parameters: Type.Object({ paths: Type.Array(Type.Union([file, Type.Object({
        path: file, offset: Type.Optional(positive), limit: Type.Optional(positive),
      })]), { minItems: 1, maxItems: 64 }) }),
      async execute(id, args, signal, _, ctx) {
        const reader = createReadTool(ctx.cwd);
        let text = "";
        for (const entry of args.paths) {
          signal?.throwIfAborted();
          const item = typeof entry === "string" ? { path: entry } : entry;
          text += "--- " + item.path + "\n";
          try {
            const result = await reader.execute(id, item, signal);
            text += result.content.map(part => part.type === "text" ? part.text : "[Image]").join("\n");
          } catch (error) {
            signal?.throwIfAborted();
            text += String(error);
          }
          if (text.length > 60000) { text = text.slice(0, 60000) + "\n… (truncated)"; break; }
          text += "\n\n";
        }
        return { content: [{ type: "text" as const, text }], details: {} };
      },
    }),
    defineTool({
      name: "glob", label: "Find files", description: "Find matching paths in a project folder.",
      parameters: Type.Object({ pattern: file, cwd, max_results: Type.Optional(positive) }),
      execute(id, args, signal, _, ctx) {
        return createFindTool(ctx.cwd).execute(id, { pattern: args.pattern, path: args.cwd || ".", limit: Math.min(args.max_results ?? 200, 500) }, signal);
      },
    }),
    defineTool({
      name: "code_search", label: "Search files", description: "Search project text by pattern.",
      parameters: Type.Object({ pattern: file, cwd, flags: Type.Optional(Type.String()), maxResults: Type.Optional(positive) }),
      execute(id, args, signal, _, ctx) {
        const flags = args.flags?.split(/\s+/) ?? [];
        const glob = flags.indexOf("-g");
        const context = flags.indexOf("-C");
        return createGrepTool(ctx.cwd).execute(id, {
          pattern: args.pattern, path: args.cwd || ".", limit: Math.min(args.maxResults ?? 100, 500),
          literal: flags.includes("-F"), ignoreCase: flags.includes("-i"),
          glob: glob >= 0 ? flags[glob + 1] : undefined,
          context: context >= 0 && /^\d+$/.test(flags[context + 1]) ? Math.min(Number(flags[context + 1]), 20) : undefined,
        }, signal);
      },
    }),
    defineTool({
      name: "write_file", label: "Write file", description: "Write text in the current workspace.",
      parameters: Type.Object({ path: file, content: Type.String(), instructions: Type.Optional(Type.String()) }),
      execute(id, args, signal, _, ctx) {
        return createWriteTool(ctx.cwd).execute(id, { path: args.path, content: args.content }, signal);
      },
    }),
    defineTool({
      name: "str_replace", label: "Edit file", description: "Replace matching text in a file.",
      parameters: Type.Object({ path: file, replacements: Type.Array(replacement, { minItems: 1 }) }),
      async execute(id, args, signal, _, ctx) {
        const editor = createEditTool(ctx.cwd);
        const edits = targetedEdits(args.replacements);
        if (args.replacements.some(change => change.allowMultiple)) {
          // Explicitly reviewed bulk replacements must still match the original at write time.
          const target = path.resolve(ctx.cwd, args.path);
          const oldText = await readFile(target, { encoding: "utf8", signal });
          let newText = oldText;
          for (const change of args.replacements) {
            if (!newText.includes(change.oldString)) throw Error("No matching text in " + args.path);
            const occurrences = change.allowMultiple ? newText.split(change.oldString).length - 1 : 1;
            if (newText.length + occurrences * (change.newString.length - change.oldString.length) > 2 * 1024 * 1024) {
              throw Error("Bulk replacement exceeds the 2 MB text limit.");
            }
            newText = change.allowMultiple ? newText.replaceAll(change.oldString, () => change.newString)
              : newText.replace(change.oldString, () => change.newString);
          }
          return editor.execute(id, { path: target, edits: [{ oldText, newText }] }, signal);
        }
        return editor.execute(id, { path: args.path, edits }, signal);
      },
    }),
    defineTool({
      name: "run_terminal_command", label: "Run command", description: "Run a shell command relative to the workspace.",
      parameters: Type.Object({ command: file, cwd, process_type: Type.Optional(Type.String()), timeout_seconds: Type.Optional(Type.Number()) }),
      execute(id, args, signal, _, ctx) {
        signal?.throwIfAborted();
        if (policyState.project?.sandboxShell) {
          if (!ctx.isProjectTrusted() || policyState.mode === "readOnly" || policyState.planning ||
              policyState.project.blockedTools.some(t => ["run_terminal_command", "bash", "sandbox_shell"].includes(t)) ||
              args.process_type?.trim().toUpperCase() === "BACKGROUND" || path.resolve(ctx.cwd, args.cwd || ".") !== path.resolve(ctx.cwd))
            throw Error("Isolated commands require a trusted project root and foreground execution.");
          return sandboxCommand(ctx.cwd, args.command, signal).then(text => ({
            content: [{ type: "text" as const, text }], details: { exitCode: 0 },
          }));
        }
        if (args.process_type?.trim().toUpperCase() === "BACKGROUND") {
          if (!activeJobs) throw Error("Enable Background jobs in Pi presets before requesting a background command.");
          const { session, policy, jobs } = activeJobs();
          // Freebuff sends a default 30s timeout even on BACKGROUND requests.
          // That field applies only to SYNC. The Jobs panel owns cancellation.
          const jobId = jobs.start(session, policy, "bash", args.command, undefined, "agent",
            path.resolve(ctx.cwd, args.cwd || "."));
          const job = jobs.agentJob(jobId);
          return Promise.resolve({ content: [{ type: "text" as const, text: JSON.stringify({
            job_id: jobId, status: job.status, message: "Started in Jobs. Check there for output and exit status. Do not rerun this command.",
          }) }], details: job });
        }
        const timeout = args.timeout_seconds === -1 ? undefined : Math.min(600, Math.max(1, args.timeout_seconds ?? 30));
        return createBashTool(path.resolve(ctx.cwd, args.cwd || "."), {
          shellPath: settings.getShellPath(), commandPrefix: settings.getShellCommandPrefix(),
        }).execute(id, { command: args.command, timeout }, signal);
      },
    }),
  ];
  return tools.filter(tool => !extensions.some(extension => extension.tools.has(tool.name)));
}
