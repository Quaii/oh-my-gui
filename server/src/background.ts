import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { getShellConfig } from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { createBashTool, createPowerShellTool, type AgentSession } from "@earendil-works/pi-coding-agent";
import type { BackgroundJob, JobKind } from "../../shared/session-tools.ts";
import type { ToolPolicy } from "../../shared/permissions.ts";

const text = (blocks: { type: string; text?: string }[]) =>
  blocks.filter(b => b.type === "text").map(b => b.text).join("\n").slice(-16000);

export class BackgroundJobs {
  private jobs: BackgroundJob[] = [];
  private shells = new Map<string, ChildProcessWithoutNullStreams>();

  input(id: string, line: string) {
    const child = this.shells.get(id);
    if (!child || !child.stdin.writable || this.controllers.get(id)?.signal.aborted) throw Error("Shell closed.");
    if (typeof line !== "string" || !line.trim() || line.length > 6000) throw Error("Enter up to 6,000 characters.");
    child.stdin.write(line + "\n");
  }

  private shell(job: BackgroundJob, session: AgentSession, signal: AbortSignal) {
    const { shell } = getShellConfig(session.settingsManager.getShellPath());
    return new Promise<void>((resolve, reject) => {
      const child = spawn(shell, ["-i"], {
        cwd: session.sessionManager.getCwd(), detached: process.platform !== "win32", windowsHide: true,
        env: { ...process.env, TERM: "dumb", NO_COLOR: "1", PS1: "$ " },
      });
      this.shells.set(job.id, child);
      const append = (chunk: string) => { job.output = (job.output + chunk).slice(-16000); };
      child.stdout.setEncoding("utf8").on("data", append);
      child.stderr.setEncoding("utf8").on("data", append);
      child.stdin.on("error", err => append(err.message));
      const stop = () => {
        if (!child.pid || child.exitCode !== null) return;
        if (process.platform === "win32") {
          spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" })
            .on("error", () => child.kill());
        } else {
          try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill(); }
        }
      };
      signal.addEventListener("abort", stop, {once:true});
      child.once("error", reject);
      child.once("close", code => {
        signal.removeEventListener("abort", stop);
        this.shells.delete(job.id);
        if (code !== null) job.exitCode = code;
        if (code && !signal.aborted) reject(Error("Shell exited with code " + code));
        else resolve();
      });
    });
  }
  private controllers = new Map<string, AbortController>();
  private changed: () => void;

  constructor(changed: () => void) { this.changed = changed; }

  get running() { return this.controllers.size; }
  list() { return this.jobs.map(job => ({ ...job })); }

  available(session: AgentSession, policy: ToolPolicy) {
    const kinds: JobKind[] = [];
    if (policy.mode === "readOnly" || policy.planning || policy.project?.blockedTools?.includes("background_job")) return kinds;
    if (session.model && session.model.provider !== "unknown" && session.model.id !== "unknown") kinds.push("model");
    if (!policy.project?.sandboxShell && session.settingsManager.isProjectTrusted()) {
      for (const kind of ["bash", "powershell"] as const) {
        if (!policy.project?.blockedTools?.includes(kind) && session.getActiveToolNames().includes(kind) &&
            session.getAllTools().some(t => t.name === kind && t.sourceInfo.path === "builtin:" + kind)) kinds.push(kind);
      }
    }
    return kinds;
  }

  start(session: AgentSession, policy: ToolPolicy, kind: JobKind, input: string, expectedModel?: string,
    origin: "agent" | "shell" | "user" = "user", freebuffCwd?: string) {
    if (!this.available(session, policy).includes(kind)) throw new Error("Background task unavailable for this session.");
    if (this.running >= 2) throw new Error("Two jobs are already running.");
    if (typeof input !== "string" || !input.trim() || input.length > 6000) throw new Error("Enter a task of up to 6,000 characters.");
    if (origin === "shell" && kind !== "bash") throw Error("Interactive shell requires Bash.");
    const model = session.model;
    if (kind === "model" && expectedModel !== model?.provider + "/" + model?.id) throw new Error("Model changed. Review the selected model.");
    const job: BackgroundJob = {
      id: randomUUID(), kind, started: Date.now(), title: input.slice(0, 120), status: "running", output: "",
      model: kind === "model" ? expectedModel : undefined,
      interactive: origin === "shell", agent: origin === "agent",
    };
    const controller = new AbortController();
    const signal = controller.signal;
    this.controllers.set(job.id, controller);
    this.jobs.unshift(job);
    if (this.jobs.length > 12) this.jobs.splice(this.jobs.findLastIndex(j => j.ended !== undefined), 1);
    this.changed();

    // Only text the user entered in this form reaches the model. There is no
    // autonomous continuation, transcript forwarding, tool access or child loop.
    const execute = async () => {
      if (job.interactive) return this.shell(job, session, signal);
      if (kind === "model" && model) {
        const answer = await session.modelRuntime.completeSimple(model, {
          messages: [{ role: "user", content: input, timestamp: Date.now() }],
        }, { signal, maxTokens: 1024, maxRetries: 0 });
        if (answer.usage) {
          job.cost = answer.usage.cost.total;
          session.sessionManager.appendUsage("background", answer.provider, answer.model, answer.usage);
        }
        if (answer.stopReason === "error" || answer.stopReason === "aborted") {
          throw new Error(answer.errorMessage || answer.stopReason);
        }
        job.output = text(answer.content);
      } else {
        const cwd = freebuffCwd ?? session.sessionManager.getCwd();
        const tool = kind === "powershell" ? createPowerShellTool(cwd) : createBashTool(cwd, {
          shellPath: session.settingsManager.getShellPath(), commandPrefix: session.settingsManager.getShellCommandPrefix(),
        });
        const timeout = freebuffCwd ? undefined : 1800;
        const result = await tool.execute(job.id, { command: input, timeout }, signal,
          update => { job.output = text(update.content); });
        job.output = text(result.content);
        const exit = (result.structuredContent as {exit_code?:number} | undefined)?.exit_code;
        if (typeof exit === "number") job.exitCode = exit;
        if (result.isError || exit) throw new Error(job.output || "Command failed.");
      }
    };
    void execute().then(() => {
      job.status = signal.aborted ? "cancelled" : "completed";
    }, error => {
      job.status = signal.aborted ? "cancelled" : "failed";
      if (!signal.aborted) {
        const message = String(error?.message ?? error);
        const code = /exited with code (\d+)/i.exec(message);
        if (code) job.exitCode = Number(code[1]);
        job.output = (job.interactive ? job.output + "\n" + message : message).slice(-16000);
      }
    }).finally(() => {
      job.ended = Date.now();
      this.controllers.delete(job.id);
      this.changed();
    });
    return job.id;
  }

  agentJob(id: string) {
    const job = this.jobs.find(item => item.agent && item.id === id);
    if (!job) throw Error("No matching agent job in this chat.");
    return { ...job };
  }

  cancel(id: string) {
    const controller = this.controllers.get(id);
    const job = this.jobs.find(j => j.id === id);
    if (!controller || !job) throw new Error("Job already finished.");
    job.status = "stopping";
    controller.abort();
    this.changed();
  }

  stop() { for (const id of this.controllers.keys()) this.cancel(id); }
}
