import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { RpcFrameDecoder } from './rpc-frames.ts';

export type RpcRecord = Record<string, any>;

const PI_PACKAGE = "@earendil-works/pi-coding-agent";
const CLI_RELATIVE = path.join("dist", "bundle", "cli.js");

/**
 * How to launch Pi. An npm install is a Node CLI script (spawn node with the
 * script, like Pi's own RpcClient); a bundled desktop runtime is a plain
 * executable. `prefixArgs` carries the script path for the node form.
 */
export interface PiRuntime {
  command: string;
  prefixArgs: string[];
  display: string;
}

export interface BridgeOptions {
  cwd: string;
  /** Extra CLI flags, e.g. --no-session, --model, --name */
  args?: string[];
  env?: Record<string, string>;
  runtime?: PiRuntime;
}

function nodeRuntime(cli: string): PiRuntime {
  return { command: process.execPath, prefixArgs: [cli], display: `pi (${cli})` };
}
function binaryRuntime(bin: string): PiRuntime {
  return { command: bin, prefixArgs: [], display: bin };
}
function cliBesideShim(shim: string): string | null {
  // npm Windows shims live at <prefix>/pi.cmd with the package under <prefix>/node_modules.
  const cli = path.join(path.dirname(shim), "node_modules", PI_PACKAGE, CLI_RELATIVE);
  return existsSync(cli) ? cli : null;
}
function runtimeForFile(file: string): PiRuntime | null {
  if (!existsSync(file)) return null;
  if (/\.(cmd|bat)$/i.test(file)) {
    const cli = cliBesideShim(file);
    return cli ? nodeRuntime(cli) : null;
  }
  let real = file;
  try { real = realpathSync(file); } catch {}
  if (real.endsWith("cli.js")) return nodeRuntime(real);
  const cli = cliBesideShim(file);
  if (cli) return nodeRuntime(cli);
  return binaryRuntime(file);
}
function pathShim(): string | null {
  try {
    const out = execFileSync(process.platform === "win32" ? "where" : "which", ["pi"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    return out.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? null;
  } catch { return null; }
}
function globalCli(): string | null {
  const roots = process.platform === "win32"
    ? [path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "npm")]
    : ["/usr/local", "/usr", path.join(os.homedir(), ".npm-global"), path.join(os.homedir(), ".local")];
  for (const root of roots) {
    const cli = path.join(root, process.platform === "win32" ? "node_modules" : "lib/node_modules", PI_PACKAGE, CLI_RELATIVE);
    if (existsSync(cli)) return cli;
  }
  return null;
}
function discoverRuntime(): PiRuntime {
  const explicit = process.env.PI_BIN || process.env.OMP_BIN;
  if (explicit) return runtimeForFile(explicit) ?? binaryRuntime(explicit);
  const managed = process.env.PI_DESKTOP_DATA || process.env.OMP_DESKTOP_DATA;
  if (managed) {
    const bin = path.join(managed, "runtime", process.platform === "win32" ? "pi.exe" : "pi");
    if (existsSync(bin)) return binaryRuntime(bin);
  }
  const cli = globalCli();
  if (cli) return nodeRuntime(cli);
  const shim = pathShim();
  if (shim) {
    const runtime = runtimeForFile(shim);
    if (runtime) return runtime;
  }
  return binaryRuntime("pi");
}

export let PI_RUNTIME: PiRuntime = discoverRuntime();
/** The executable to spawn; pair with piArgs() so node-form installs keep their script path. */
export let PI_BINARY = PI_RUNTIME.command;
export function selectPiRuntime(runtime: PiRuntime) {
  PI_RUNTIME = runtime;
  PI_BINARY = runtime.command;
}
export function selectPiBinary(executable: string) {
  selectPiRuntime(runtimeForFile(executable) ?? binaryRuntime(executable));
}
export function piArgs(args: string[]): string[] {
  return [...PI_RUNTIME.prefixArgs, ...args];
}
export function piDisplay(): string {
  return PI_RUNTIME.display;
}

interface Pending {
  resolve: (v: any) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  command: string;
}

/**
 * One Pi process speaking the RPC JSONL protocol on stdio.
 *
 * Pi has no ready handshake: commands written before startup finishes are
 * buffered by the pipe. Readiness is proven by the first successful get_state
 * response, which start() probes automatically and reports as "ready".
 *
 * Emits:
 *   "record"  -> every stdout record (response / event / extension_ui_request)
 *   "event"   -> session events only (no responses)
 *   "ready"   -> the first successful get_state probe
 *   "exit"    -> { code, signal }
 *   "stderr"  -> string
 */
export class PiBridge extends EventEmitter {
  readonly key: string;
  readonly cwd: string;
  proc: ChildProcessWithoutNullStreams | null = null;
  ready: RpcRecord | null = null;
  sessionId: string | null = null;

  #buf: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  #seq = 0;
  #pending = new Map<string, Pending>();
  #killed = false;
  #stderr = "";
  #frames = new RpcFrameDecoder();
  protocolVersion = 1;
  protocolReady: Promise<void> = Promise.resolve();
  lastActivity = Date.now();

  constructor(key: string, cwd: string) {
    super();
    this.key = key;
    this.cwd = cwd;
    this.setMaxListeners(0);
  }

  get alive(): boolean {
    return !!this.proc && !this.proc.killed && this.proc.exitCode === null;
  }

  get stderrTail(): string {
    return this.#stderr.slice(-8000);
  }

  start(opts: BridgeOptions) {
    if (this.proc) throw new Error("already started");
    const runtime = opts.runtime ?? PI_RUNTIME;
    const args = [...runtime.prefixArgs, "--mode", "rpc", ...(opts.args ?? [])];
    const proc = spawn(runtime.command, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.proc = proc as ChildProcessWithoutNullStreams;

    proc.stdout.on("data", (chunk: Buffer) => this.#onData(chunk));
    proc.stderr.on("data", (chunk: Buffer) => {
      const s = chunk.toString("utf8");
      this.#stderr = (this.#stderr + s).slice(-64000);
      this.emit("stderr", s);
    });
    proc.on("error", (err) => {
      this.emit("event", { type: "bridge_error", message: String(err) });
    });
    proc.on("exit", (code, signal) => {
      for (const [, p] of this.#pending) {
        clearTimeout(p.timer);
        p.reject(new Error(`pi exited before responding to ${p.command}`));
      }
      this.#pending.clear();
      this.emit("exit", { code, signal });
    });

    // Readiness probe: the first successful get_state proves the runtime bound
    // its session and loaded extensions. Startup dialogs (project trust) can
    // arrive as extension_ui_request before it completes; clients must answer
    // them through the normal UI channel.
    this.protocolReady = this.send({ type: "get_state" }, 60_000).then(state => {
      this.ready = { type: "ready", state };
      this.emit("ready", this.ready);
    }).catch(error => {
      this.emit("event", { type: "bridge_error", message: "Pi startup probe failed: " + error.message });
    });
    return this;
  }

  /** Split strict JSONL on LF only. */
  #onData(chunk: Buffer<ArrayBufferLike>) {
    this.lastActivity = Date.now();
    this.#buf = this.#buf.length ? Buffer.concat([this.#buf, chunk]) : chunk;
    let nl: number;
    while ((nl = this.#buf.indexOf(0x0a)) !== -1) {
      let line = this.#buf.subarray(0, nl);
      this.#buf = this.#buf.subarray(nl + 1);
      if (line.length && line[line.length - 1] === 0x0d) line = line.subarray(0, line.length - 1);
      if (!line.length) continue;
      let rec: RpcRecord;
      try {
        if (line.length > 64 * 1024 * 1024) throw new Error('Pi exceeded the maximum transport frame size');
        rec = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line));
        const decoded = this.#frames.accept(rec);
        if (!decoded) continue;
        rec = decoded;
      } catch (error: any) {
        this.#frames.reset();
        this.emit('event', { type: 'bridge_error', message: 'Invalid Pi frame: ' + error.message });
        for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
        this.#pending.clear();
        continue;
      }
      this.#dispatch(rec);
    }
    if (this.#buf.length > 64 * 1024 * 1024) {
      this.#buf = Buffer.alloc(0);
      this.#frames.reset();
      const error = new Error('Pi exceeded the maximum transport frame size');
      this.emit('event', { type: 'bridge_error', message: error.message });
      for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
      this.#pending.clear();
    }
  }

  #dispatch(rec: RpcRecord) {
    this.emit("record", rec);
    if (rec.type === "response") {
      const p = this.#pending.get(String(rec.id));
      if (p) {
        this.#pending.delete(String(rec.id));
        clearTimeout(p.timer);
        if (rec.success) p.resolve(rec.data ?? {});
        else p.reject(Object.assign(new Error(rec.error || `${rec.command} failed`), { code: rec.code }));
      }
      return;
    }
    if (rec.type === "extension_ui_request") {
      this.emit("ui_request", rec);
      return;
    }
    this.emit("event", rec);
  }

  /** Send a command and wait for its response record. */
  send<T = any>(cmd: RpcRecord, timeoutMs = 120_000): Promise<T> {
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.reject(new Error("pi process is not running"));
    }
    const id = cmd.id ?? `c${++this.#seq}`;
    const payload = JSON.stringify({ ...cmd, id }) + "\n";
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`timeout: ${cmd.type}`));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer, command: cmd.type });
      this.proc!.stdin.write(payload, (err) => {
        if (err) {
          this.#pending.delete(id);
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  /** Fire-and-forget write (used for extension_ui_response). */
  write(rec: RpcRecord) {
    if (!this.proc || !this.proc.stdin.writable) return;
    this.proc.stdin.write(JSON.stringify(rec) + "\n");
  }

  async stop(graceMs = 4000) {
    if (this.#killed) return;
    this.#killed = true;
    const proc = this.proc;
    if (!proc) return;
    try {
      proc.stdin.end();
    } catch {}
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {}
        resolve();
      }, graceMs);
      proc.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
}
