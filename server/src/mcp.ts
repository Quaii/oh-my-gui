import { promises as fs } from "node:fs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import os from "node:os";

export const AGENT_DIR = process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");

export interface McpServerConfig {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  oauth?: Record<string, unknown>;
  timeout?: number;
  enabled?: boolean;
  exposure?: string;
  toolExposure?: string;
  description?: string;
  type?: string;
}

export interface McpScope {
  scope: "user" | "project";
  path: string;
  exists: boolean;
  servers: Record<string, McpServerConfig>;
  error?: string;
  enabledServers?: string[];
  /** Reserved for additional read-only config files; Pi reads only .pi/mcp.json. */
  extra?: { path: string; servers: Record<string, McpServerConfig>; error?: string }[];
}

export function userMcpPath(): string {
  return path.join(AGENT_DIR, "mcp.json");
}

export function projectMcpPath(cwd: string): string {
  return path.join(cwd, ".pi", "mcp.json");
}

async function readDocument(file: string, replaceMalformed = false): Promise<{ document: Record<string, unknown>; servers: Record<string, McpServerConfig>; exists: boolean }> {
  const empty = { document: {}, servers: {}, exists: false };
  const raw = await fs.readFile(file, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (raw === null) return empty;
  try {
    const document = raw.trim() ? JSON.parse(raw) : {};
    if (typeof document !== "object" || document === null || Array.isArray(document)) throw Error("mcp.json must be a JSON object");
    const servers = document.mcpServers === undefined ? {} : document.mcpServers;
    if (typeof servers !== "object" || servers === null || Array.isArray(servers)) throw Error('"mcpServers" must be an object');
    return { document, servers, exists: true };
  } catch (error) {
    if (!replaceMalformed) throw error;
    return { ...empty, exists: true };
  }
}

async function readOne(file: string): Promise<{ servers: Record<string, McpServerConfig>; enabledServers?: string[]; error?: string }> {
  try {
    const { document, servers } = await readDocument(file);
    return { servers, enabledServers: Array.isArray(document.enabledServers) ? document.enabledServers.filter(name => typeof name === "string") : undefined };
  } catch (e: any) {
    return { servers: {}, error: String(e?.message ?? e) };
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function readMcp(cwd: string, { includeProject = true } = {}): Promise<{ user: McpScope; project: McpScope }> {
  const up = userMcpPath();
  const pp = projectMcpPath(cwd);
  const [u, p, ue, pe] = await Promise.all([
    readOne(up), includeProject ? readOne(pp) : { servers: {}, error: undefined },
    exists(up), includeProject && exists(pp),
  ]);

  return {
    user: { scope: "user", path: up, exists: ue, ...u },
    project: { scope: "project", path: pp, exists: pe, servers: p.servers, error: p.error },
  };
}

let mcpWrite: Promise<unknown> = Promise.resolve();

function updateMcp(file: string, update: (current: Awaited<ReturnType<typeof readDocument>>) => Record<string, McpServerConfig> | undefined, replaceMalformed = false) {
  const write = mcpWrite.then(async () => {
    const current = await readDocument(file, replaceMalformed);
    const servers = update(current);
    if (!servers) return { path: file };
    for (const [name, server] of Object.entries(servers)) {
      if (!/^[A-Za-z0-9_-]+$/.test(name)) throw Error("Server names can contain letters, numbers, underscores and hyphens.");
      if (!server || typeof server !== "object" || Array.isArray(server)) throw Error(`Invalid server: ${name}`);
      if (server.timeout !== undefined && (!Number.isFinite(server.timeout) || server.timeout <= 0))
        throw Error(`${name} needs a positive timeout in seconds.`);
      if (server.type === "sse") throw Error(`${name} needs a streamable HTTP endpoint. Legacy SSE is unsupported.`);
      if (server.args !== undefined && (!Array.isArray(server.args) || server.args.some(arg => typeof arg !== "string")))
        throw Error(`${name} needs a list of string arguments.`);
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    const backup = current.exists ? file + ".bak" : undefined;
    const tmp = path.join(path.dirname(file), `.mcp-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(tmp, JSON.stringify({ ...current.document, mcpServers: servers }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      if (backup) await fs.copyFile(file, backup);
      await fs.rename(tmp, file);
    } finally {
      await fs.rm(tmp, { force: true });
    }
    return { path: file, backup };
  });
  mcpWrite = write.catch(() => {});
  return write;
}

export function writeMcp(scope: "user" | "project", cwd: string, servers: Record<string, McpServerConfig>) {
  const file = scope === "user" ? userMcpPath() : projectMcpPath(cwd);
  return updateMcp(file, () => servers, true);
}

export async function appendMcpServers(file: string, entries: Record<string, McpServerConfig>) {
  const imported: string[] = [];
  const skipped: string[] = [];
  await updateMcp(file, ({ servers, document }) => {
    const next = { ...servers };
    for (const [name, cfg] of Object.entries(entries)) {
      if (Object.hasOwn(next, name) || (Array.isArray(document.enabledServers) && document.enabledServers.includes(name))) {
        skipped.push(name);
        continue;
      }
      next[name] = cfg;
      imported.push(name);
    }
    return imported.length ? next : undefined;
  });
  return { imported, skipped };
}

/* ------------------------------------------------------------------ *
 * probe: connect to a server and list its tools without touching pi
 * ------------------------------------------------------------------ */

export interface ProbeResult {
  ok: boolean;
  serverInfo?: unknown;
  protocolVersion?: string;
  tools?: { name: string; description?: string }[];
  resources?: number;
  error?: string;
  ms: number;
}

function rpcLine(obj: unknown): string {
  return JSON.stringify(obj) + "\n";
}

async function probeStdio(cfg: McpServerConfig, timeoutMs: number): Promise<ProbeResult> {
  const started = Date.now();
  const command = cfg.command;
  if (!command) return { ok: false, error: "no command", ms: 0 };
  const env = { ...process.env, ...(cfg.env ?? {}) };
  const args = (cfg.args ?? []).map((a) => a.replace(/^~(?=$|\/)/, os.homedir()));
  const cwd = cfg.cwd ? cfg.cwd.replace(/^~(?=$|\/)/, os.homedir()) : undefined;

  return await new Promise<ProbeResult>((resolve) => {
    let settled = false;
    let buf = "";
    let tools: { name: string; description?: string }[] = [];
    let serverInfo: unknown;
    let protocolVersion: string | undefined;
    let resources = 0;
    const finish = (r: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {}
      resolve({ ...r, ms: Date.now() - started });
    };
    const timer = setTimeout(() => finish({ ok: false, error: "timed out after " + timeoutMs + "ms", ms: 0, tools }), timeoutMs);

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: process.platform === "win32",
      });
    } catch (e: any) {
      clearTimeout(timer);
      return resolve({ ok: false, error: String(e?.message ?? e), ms: Date.now() - started });
    }

    let stderr = "";
    child.on("error", (e: any) => finish({ ok: false, error: String(e?.message ?? e), ms: 0 }));
    child.stderr?.on("data", (d) => {
      stderr += d.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on("exit", (code) => {
      if (!settled) finish({ ok: false, error: "process exited (code " + code + ")" + (stderr ? ": " + stderr.trim().slice(-400) : ""), ms: 0, tools });
    });

    child.stdout?.on("data", (d) => {
      buf += d.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1 && msg.result) {
          serverInfo = msg.result.serverInfo;
          protocolVersion = msg.result.protocolVersion;
          child.stdin?.write(rpcLine({ jsonrpc: "2.0", method: "notifications/initialized" }));
          child.stdin?.write(rpcLine({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
          child.stdin?.write(rpcLine({ jsonrpc: "2.0", id: 3, method: "resources/list" }));
        } else if (msg.id === 2) {
          tools = msg.result?.tools ?? [];
        } else if (msg.id === 3) {
          resources = (msg.result?.resources ?? []).length;
          finish({ ok: true, serverInfo, protocolVersion, tools, resources, ms: 0 });
        } else if (msg.error && msg.id === 1) {
          finish({ ok: false, error: msg.error.message ?? JSON.stringify(msg.error), ms: 0 });
        }
      }
    });

    child.stdin?.write(
      rpcLine({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "oh-my-gui", version: "0.2.0" },
        },
      })
    );
  });
}

async function probeHttp(cfg: McpServerConfig, timeoutMs: number): Promise<ProbeResult> {
  const started = Date.now();
  const url = cfg.url;
  if (!url) return { ok: false, error: "no url", ms: 0 };
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(cfg.headers ?? {}),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const post = async (body: unknown) => {
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal });
    const text = await res.text();
    let json: any = null;
    // streamable HTTP may answer with SSE frames
    const dataLine = text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
    try {
      json = JSON.parse(text);
    } catch {
      try {
        json = JSON.parse(dataLine);
      } catch {}
    }
    return { res, json, text };
  };
  try {
    const init = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "oh-my-gui", version: "0.2.0" } },
    });
    if (init.res.status === 401 || init.res.status === 403) {
      clearTimeout(timer);
      return { ok: false, error: "authentication required (HTTP " + init.res.status + ")", ms: Date.now() - started };
    }
    if (!init.json?.result) {
      clearTimeout(timer);
      return { ok: false, error: "unexpected initialize response (HTTP " + init.res.status + ")", ms: Date.now() - started };
    }
    await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    clearTimeout(timer);
    return {
      ok: true,
      serverInfo: init.json.result.serverInfo,
      protocolVersion: init.json.result.protocolVersion,
      tools: list.json?.result?.tools ?? [],
      ms: Date.now() - started,
    };
  } catch (e: any) {
    clearTimeout(timer);
    return { ok: false, error: String(e?.message ?? e), ms: Date.now() - started };
  }
}

export async function probeServer(cfg: McpServerConfig, timeoutMs = 15000): Promise<ProbeResult> {
  if (cfg.url) return probeHttp(cfg, timeoutMs);
  return probeStdio(cfg, timeoutMs);
}
