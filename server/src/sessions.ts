import { promises as fs } from "node:fs";
import path from "node:path";
import { getAgentDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import { workspacePath } from "../../shared/workspace.ts";
import { forgetSearch } from "./chat-search.ts";
import { forgetFileHistory } from "./file-history.ts";
import { forgetDeliveries } from "./delivery-receipts.ts";

export const AGENT_DIR = getAgentDir();
export const SESSIONS_DIR = path.join(AGENT_DIR, "sessions");
export const CONFIG_PATH = path.join(AGENT_DIR, "settings.json");

/** Pi uses a flat directory for custom storage and per-project folders by default. */
export function customSessionDir(): string | undefined {
  const override = process.env.PI_CODING_AGENT_SESSION_DIR;
  const dir = override
    ? SettingsManager.inMemory({ sessionDir: override }).getSessionDir()
    : SettingsManager.create(process.cwd(), AGENT_DIR, { projectTrusted: false }).getSessionDir();
  return dir ? path.resolve(dir) : undefined;
}

export interface SessionSummary {
  /** Absolute path to the .jsonl file. */
  path: string;
  id: string;
  cwd: string;
  name?: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  preview: string;
  parentSession?: string;
  version?: number;
  /** True when a live bridge currently owns this file. */
  live?: boolean;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c: any) => (c && c.type === "text" ? c.text : c && c.type === "image" ? "[image]" : ""))
    .filter(Boolean)
    .join(" ")
    .trim();
}

// Cache metadata and usage only. Never retain prompts, tool payloads or images here.
type UsageRecord = {
  type: string;
  timestamp: string;
  message: {
    provider?: string; model?: string; timestamp?: number; durationMs?: number;
    usage: any;
  };
};
type IndexedSession = {
  signature: string;
  identity: string;
  bytes: number;
  boundary: Buffer;
  summary: SessionSummary | null;
  usage: UsageRecord[];
};
const summaries = new Map<string, IndexedSession>();
const reading = new Map<string, Promise<IndexedSession>>();
let cachedUsage = 0;

async function indexFile(file: string): Promise<IndexedSession> {
  const stat = await fs.stat(file);
  const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
  const signature = `${identity}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
  const previous = summaries.get(file);
  if (previous?.signature === signature) return previous;

  const handle = await fs.open(file, "r");
  try {
    let summary: SessionSummary | null = null;
    let usage: UsageRecord[] = [];
    let offset = 0;
    // Pi appends complete JSON lines. On truncation, replacement, a partial
    // last line or a changed boundary, fall back to a clean read.
    if (previous && previous.identity === identity && previous.bytes < stat.size &&
        previous.summary && previous.boundary.at(-1) === 10) {
      const probe = Buffer.alloc(previous.boundary.length);
      await handle.read(probe, 0, probe.length, previous.bytes - probe.length);
      if (probe.equals(previous.boundary)) {
        offset = previous.bytes;
        summary = { ...previous.summary, updatedAt: stat.mtime.toISOString() };
        usage = previous.usage.slice();
      }
    }
    const boundary = Buffer.alloc(Math.min(128, stat.size));
    await handle.read(boundary, 0, boundary.length, stat.size - boundary.length);
    let tail = "";
    if (stat.size > offset) {
      const input = handle.createReadStream({ start: offset, end: stat.size - 1, autoClose: false, encoding: "utf8" });
      for await (const chunk of input) {
        const lines = (tail + chunk).split("\n");
        tail = lines.pop()!;
        for (const line of lines) consume(line);
      }
      if (tail) consume(tail);
    }

    function consume(line: string) {
      if (!line) return;
      let entry: any;
      try { entry = JSON.parse(line); } catch { return; }
      if (!entry || typeof entry !== "object") return;
      if (entry.type === "session" && typeof entry.id === "string" && !summary) {
        summary = {
          path: file, id: entry.id, cwd: typeof entry.cwd === "string" ? entry.cwd : "",
          name: typeof entry.name === "string" ? entry.name : undefined,
          createdAt: typeof entry.timestamp === "string" ? entry.timestamp : stat.birthtime.toISOString(),
          updatedAt: stat.mtime.toISOString(),
          messageCount: 0, preview: "", parentSession: entry.parentSession, version: entry.version,
        };
      }
      if (summary) {
        if (["session_info", "session_info_changed"].includes(entry.type) && typeof entry.name === "string") summary.name = entry.name;
        if (entry.type === "title" && typeof entry.title === "string" && entry.title.trim()) summary.name = entry.title;
        if (entry.type === "message" && entry.message) {
          summary.messageCount++;
          if (!summary.preview && entry.message.role === "user" && !entry.message.synthetic) {
            summary.preview = textOf(entry.message.content).slice(0, 200).replace(/\s+/g, " ").trim();
          }
        }
      }
      const message = entry.type === "message"
        ? (["assistant", "toolResult"].includes(entry.message?.role) ? entry.message : null)
        : (["usage", "compaction", "branch_summary"].includes(entry.type) ? entry : null);
      if (message?.usage) usage.push({
        type: entry.type, timestamp: entry.timestamp,
        message: { timestamp: message.timestamp, provider: message.provider || entry.provider,
          model: message.model || message.modelId || entry.modelId, durationMs: message.durationMs, usage: message.usage },
      });
    }
    const result = { signature, identity, bytes: stat.size, boundary, summary, usage };
    cachedUsage += usage.length - (previous?.usage.length ?? 0);
    summaries.delete(file);
    summaries.set(file, result);
    while (summaries.size > 4096 || cachedUsage > 100_000) {
      const oldest = summaries.keys().next().value!;
      cachedUsage -= summaries.get(oldest)!.usage.length;
      summaries.delete(oldest);
    }
    return result;
  } finally {
    await handle.close();
  }
}

function indexed(file: string) {
  const current = reading.get(file);
  if (current) return current;
  const pending = indexFile(file).finally(() => reading.delete(file));
  reading.set(file, pending);
  return pending;
}

export async function readSession(file: string): Promise<SessionSummary | null> {
  const result = await indexed(file).catch(() => null);
  return result?.summary ? { ...result.summary } : null;
}

export async function sessionUsage(file: string) {
  return (await indexed(file)).usage;
}

export async function listSessions(cwd?: string): Promise<SessionSummary[]> {
  const custom = customSessionDir();
  const dirs = custom ? [custom] : (await fs.readdir(SESSIONS_DIR, { withFileTypes: true }).catch(() => []))
      .filter((d) => d.isDirectory())
      .map((d) => path.join(SESSIONS_DIR, d.name));
  const files: string[] = [];
  for (const dir of dirs) {
    try {
      for (const file of await fs.readdir(dir, { withFileTypes: true })) {
        if (file.isFile() && file.name.endsWith(".jsonl")) files.push(path.join(dir, file.name));
      }
    } catch {}
  }
  const all: SessionSummary[] = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(files.length, 8) }, async () => {
    while (cursor < files.length) {
      const session = await readSession(files[cursor++]);
      if (session) all.push(session);
    }
  }));
  const filtered = cwd ? all.filter((s) => workspacePath(s.cwd) === workspacePath(cwd)) : all;
  filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.path.localeCompare(b.path));
  return filtered;
}

export async function deleteSession(file: string): Promise<string> {
  const custom = customSessionDir();
  const root = await fs.realpath(custom ?? SESSIONS_DIR);
  const resolved = path.join(await fs.realpath(path.dirname(file)), path.basename(file));
  const relative = path.relative(root, resolved);
  if (path.isAbsolute(relative) || relative.split(path.sep)[0] === ".." ||
      relative.split(path.sep).length !== (custom ? 1 : 2) ||
      !resolved.endsWith(".jsonl") || !(await fs.lstat(resolved)).isFile()) {
    throw new Error("Refusing to delete a file outside the active Pi session list");
  }
  const session = await readSession(resolved);
  if (!session) throw new Error("Refusing to delete a file outside the active Pi session list");
  // If the filesystem refuses deletion, keep the still-visible chat and
  // its recovery/receipt data together.
  await fs.unlink(resolved);
  for (const cleanup of [
    () => forgetSearch(AGENT_DIR, resolved),
    () => forgetFileHistory(AGENT_DIR, session.id),
    () => forgetDeliveries(AGENT_DIR, session.id),
  ]) {
    try { cleanup(); }
    catch (error) { console.warn("Could not clear derived data for a deleted chat:", error instanceof Error ? error.message : "unknown error"); }
  }
  return session.id;
}
