import { promises as fs } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { ConfigConflict, observedBytes, opaqueVersion, replaceObservedFile } from "./versioned-file.ts";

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
  version?: string;
  servers: Record<string, McpServerConfig>;
  error?: string;
  enabledServers?: string[];
  /** Reserved for additional read-only config files; Pi reads only .pi/mcp.json. */
  extra?: { path: string; servers: Record<string, McpServerConfig>; error?: string }[];
}

export function userMcpPath(): string {
  return path.join(getAgentDir(), "mcp.json");
}

export function projectMcpPath(cwd: string): string {
  return path.join(cwd, ".pi", "mcp.json");
}

function readDocument(bytes: Buffer | null, replaceMalformed = false): {
  document: Record<string, unknown>; servers: Record<string, McpServerConfig>;
} {
  const empty = { document: {}, servers: {} };
  const raw = (bytes?.toString("utf8") ?? "").replace(/^\uFEFF/, "");
  try {
    const document = raw.trim() ? JSON.parse(raw) : {};
    if (typeof document !== "object" || document === null || Array.isArray(document)) throw Error("mcp.json must be a JSON object");
    const servers = document.mcpServers === undefined ? {} : document.mcpServers;
    if (typeof servers !== "object" || servers === null || Array.isArray(servers)) throw Error('"mcpServers" must be an object');
    return { document, servers };
  } catch (error) {
    if (!replaceMalformed) throw error;
    return empty;
  }
}

async function readOne(file: string, scope: "user" | "project"): Promise<McpScope> {
  let bytes: Buffer | null;
  try { bytes = await observedBytes(file); }
  catch {
    // A disconnected or unreadable project mount must not hide valid user settings.
    return { path: file, scope, exists: false, servers: {}, error: "Could not read the file in this scope." };
  }
  const observed = { path: file, scope, exists: bytes !== null, version: opaqueVersion(path.resolve(file), bytes) };
  try {
    const { document, servers } = readDocument(bytes);
    return { ...observed, servers, enabledServers: Array.isArray(document.enabledServers) ? document.enabledServers.filter(name => typeof name === "string") : undefined };
  } catch (e: any) {
    return { ...observed, servers: {}, error: String(e?.message ?? e) };
  }
}

export async function readMcp(cwd: string, { includeProject = true } = {}): Promise<{ user: McpScope; project: McpScope }> {
  const pp = projectMcpPath(cwd);
  const [user, project] = await Promise.all([
    readOne(userMcpPath(), "user"),
    includeProject ? readOne(pp, "project") : { scope: "project" as const, path: pp, exists: false, servers: {} },
  ]);
  return { user, project };
}

let mcpWrite: Promise<unknown> = Promise.resolve();

function updateMcp(file: string, update: (current: ReturnType<typeof readDocument>) => Record<string, McpServerConfig> | undefined,
  replacement?: { version?: string }) {
  const write = mcpWrite.then(async () => {
    const bytes = await observedBytes(file);
    if (replacement && replacement.version !== opaqueVersion(path.resolve(file), bytes)) throw new ConfigConflict();
    const current = readDocument(bytes, !!replacement);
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
    const backup = bytes !== null ? file + ".bak" : undefined;
    await replaceObservedFile(file, bytes, JSON.stringify({ ...current.document, mcpServers: servers }, null, 2) + "\n", { privateFile: true });
    return { path: file, backup };
  });
  mcpWrite = write.catch(() => {});
  return write;
}

export function writeMcp(scope: "user" | "project", cwd: string, servers: Record<string, McpServerConfig>, version?: string) {
  const file = scope === "user" ? userMcpPath() : projectMcpPath(cwd);
  return updateMcp(file, () => servers, { version });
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
    let waitingForTools = false, waitingForResources = false;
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
    for (const stream of [child.stdin, child.stdout, child.stderr])
      stream?.on("error", () => finish({ ok: false, error: "The MCP process closed its input or output.", ms: 0 }));
    child.stderr?.on("data", (d) => {
      stderr += d.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on("close", (code) => {
      if (!settled) finish({ ok: false, error: "process exited (code " + code + ")" + (stderr ? ": " + stderr.trim().slice(-400) : ""), ms: 0, tools });
    });

    child.stdout?.on("data", (d) => {
      buf += d.toString();
      let nl: number;
      while (!settled && (nl = buf.indexOf("\n")) >= 0) {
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
          waitingForTools = !!msg.result.capabilities?.tools;
          waitingForResources = !!msg.result.capabilities?.resources;
          child.stdin?.write(rpcLine({ jsonrpc: "2.0", method: "notifications/initialized" }));
          if (waitingForTools) child.stdin?.write(rpcLine({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
          if (waitingForResources) child.stdin?.write(rpcLine({ jsonrpc: "2.0", id: 3, method: "resources/list" }));
        } else if (msg.id === 2 && waitingForTools) {
          if (msg.error || !Array.isArray(msg.result?.tools)) {
            finish({ ok: false, error: "The MCP process did not return a valid tool list.", ms: 0 });
            continue;
          }
          tools = msg.result.tools.slice(0, 200);
          waitingForTools = false;
        } else if (msg.id === 3 && waitingForResources) {
          if (msg.error || !Array.isArray(msg.result?.resources)) {
            finish({ ok: false, error: "The MCP process did not return a valid resource list.", ms: 0 });
            continue;
          }
          resources = msg.result.resources.length;
          waitingForResources = false;
        } else if (msg.error && msg.id === 1) {
          finish({ ok: false, error: "The MCP process rejected initialization.", ms: 0 });
        }
        if (protocolVersion && !waitingForTools && !waitingForResources)
          finish({ ok: true, serverInfo, protocolVersion, tools, resources, ms: 0 });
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
  const headers = new Headers(cfg.headers ?? {});
  headers.set("content-type", "application/json");
  headers.set("accept", "application/json, text/event-stream");
  // Negotiation parameters are set only from the initialize response.
  headers.delete("Mcp-Session-Id");
  headers.delete("Mcp-Protocol-Version");
  const signal = AbortSignal.timeout(timeoutMs);
  const post = (body: unknown) =>
    fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal, redirect: "error" });
  async function responseFor(response: Response, id: number, step: string) {
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw Error(response.status === 401 || response.status === 403 ?
        `Authentication required (HTTP ${response.status}).` : `${step} failed (HTTP ${response.status}).`);
    }
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    if (!reader) throw Error(`${step} returned no response.`);
    const sse = response.headers.get("content-type")?.includes("text/event-stream");
    let text = "", size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += Buffer.byteLength(value);
        if (size > 1024 * 1024) throw Error(`${step} response was too large.`);
        text += value;
        if (!sse) continue;
        for (;;) {
          const delimiter = /\r?\n\r?\n/.exec(text);
          if (!delimiter) break;
          const frame = text.slice(0, delimiter.index);
          text = text.slice(delimiter.index + delimiter[0].length);
          const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:"))
            .map(line => line.slice(5).replace(/^ /, "")).join("\n");
          if (!data) continue;
          let msg: any;
          try { msg = JSON.parse(data); } catch { continue; }
          if (msg.id !== id) continue;
          if (!msg.result || msg.error) throw Error(`${step} was rejected by the server.`);
          return msg.result;
        }
      }
      if (!sse) {
        let msg: any;
        try { msg = JSON.parse(text); } catch { /* Report a generic protocol error below. */ }
        if (msg?.id === id && msg.result && !msg.error) return msg.result;
      }
      throw Error(`${step} did not return a valid result.`);
    } finally { await reader.cancel().catch(() => {}); }
  }
  try {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "oh-my-gui", version: "0.2.0" } } });
    const details = await responseFor(init, 1, "Initialize");
    if (typeof details.protocolVersion !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(details.protocolVersion))
      throw Error("The server did not negotiate an MCP protocol version.");
    headers.set("Mcp-Protocol-Version", details.protocolVersion);
    const sessionId = init.headers.get("Mcp-Session-Id");
    if (sessionId) headers.set("Mcp-Session-Id", sessionId);
    const ready = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    await ready.body?.cancel().catch(() => {});
    if (!ready.ok) throw Error(`The server rejected initialization (HTTP ${ready.status}).`);
    const tools: { name: string; description?: string }[] = [];
    if (details.capabilities?.tools) {
      let cursor: string | undefined;
      const cursors = new Set<string>();
      do {
        const id = cursors.size + 2;
        const list = await responseFor(await post({ jsonrpc: "2.0", id, method: "tools/list",
          ...(cursor ? { params: { cursor } } : {}) }), id, "Tool list");
        if (!Array.isArray(list.tools)) throw Error("The server did not send a tool list.");
        for (const tool of list.tools) {
          if (typeof tool?.name === "string" && tools.length < 200)
            tools.push({ name: tool.name, ...(typeof tool.description === "string" ? { description: tool.description } : {}) });
        }
        cursor = typeof list.nextCursor === "string" && list.nextCursor ? list.nextCursor : undefined;
        if (cursor && (cursors.has(cursor) || cursors.size >= 15))
          throw Error("The server did not complete its paged tool list.");
        if (cursor) cursors.add(cursor);
      } while (cursor && tools.length < 200);
    }
    return { ok: true, serverInfo: details.serverInfo, protocolVersion: details.protocolVersion, tools, ms: Date.now() - started };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The MCP connection failed.", ms: Date.now() - started };
  } finally {
    if (headers.has("Mcp-Session-Id")) {
      try { await (await fetch(url, { method: "DELETE", headers, signal: AbortSignal.timeout(1000), redirect: "error" })).body?.cancel(); }
      catch { /* Session cleanup is best effort. */ }
    }
  }
}

export async function probeServer(cfg: McpServerConfig, timeoutMs = 15000): Promise<ProbeResult> {
  if (cfg.url) return probeHttp(cfg, timeoutMs);
  return probeStdio(cfg, timeoutMs);
}
