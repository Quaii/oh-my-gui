import path from "node:path";
import { promises as fs } from "node:fs";

type DailyActivity = { day: string; tokens: number };
export function activitySummary(days: DailyActivity[], now = Date.now(), timeZone = "UTC") {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dayOf = (stamp: number) => { const p = format.formatToParts(stamp); return `${p.find(v => v.type === "year")!.value}-${p.find(v => v.type === "month")!.value}-${p.find(v => v.type === "day")!.value}`; };
  const active = [...new Set(days.filter(d => d.tokens > 0).map(d => d.day))].sort();
  const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
  let longestStreak = 0, run = 0, last = -Infinity;
  for (const day of active) { const n = dayNumber(day); run = n === last + 1 ? run + 1 : 1; longestStreak = Math.max(longestStreak, run); last = n; }
  const today = dayNumber(dayOf(now)), activeSet = new Set(active.map(dayNumber));
  let cursor = activeSet.has(today) ? today : today - 1, currentStreak = 0;
  while (activeSet.has(cursor--)) currentStreak++;
  return { currentStreak, longestStreak, activeDays: active.length };
}

type Totals = {
  totalRequests: number; totalInputTokens: number; totalOutputTokens: number;
  totalCacheReadTokens: number; totalCacheWriteTokens: number; totalCost: number; unpricedRequests: number;
};
const emptyTotals = (): Totals => ({ totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCacheReadTokens: 0, totalCacheWriteTokens: 0, totalCost: 0, unpricedRequests: 0 });
const num = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;

async function sessionFiles(dir: string, recursive: boolean): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (recursive && entry.isDirectory()) out.push(...await sessionFiles(full, true));
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) out.push(full);
  }
  return out;
}

/**
 * Aggregate usage from Pi session transcripts (~/.pi/agent/sessions). Pi has no
 * stats database. Match the SDK's message, standalone and summary usage records.
 * Read-only: never writes, migrates or mutates session files.
 */
export async function readUsageDetails(agentDir: string, timeZone = "UTC", now = Date.now(), sessionsDir?: string) {
  try { new Intl.DateTimeFormat("en", { timeZone }); } catch { timeZone = "UTC"; }
  const overall = emptyTotals();
  const byModel = new Map<string, Totals & { provider: string; model: string }>();
  const series = new Map<string, { timestamp: number; provider: string; model: string; tokens: number; requests: number; cost: number }>();
  const activeDays = new Set<string>();
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dayOf = (stamp: number) => { const p = format.formatToParts(stamp); return `${p.find(v => v.type === "year")!.value}-${p.find(v => v.type === "month")!.value}-${p.find(v => v.type === "day")!.value}`; };
  let longestSessionMs = 0;

  for (const file of await sessionFiles(sessionsDir ?? path.join(agentDir, "sessions"), !sessionsDir)) {
    let text: string;
    try { text = await fs.readFile(file, "utf8"); } catch { continue; }
    let sessionMs = 0;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let entry: any;
      try { entry = JSON.parse(line); } catch { continue; }
      const message = entry?.type === "message"
        ? (["assistant", "toolResult"].includes(entry.message?.role) ? entry.message : null)
        : (["usage", "compaction", "branch_summary"].includes(entry?.type) ? entry : null);
      if (!message?.usage) continue;
      const usage = message.usage;
      const stamp = num(message.timestamp) || Date.parse(entry.timestamp) || 0;
      if (!stamp) continue;
      const provider = String(message.provider ?? "unknown");
      const model = String(message.model ?? "unknown");
      const input = num(usage.input), output = num(usage.output), cacheRead = num(usage.cacheRead), cacheWrite = num(usage.cacheWrite);
      const cost = num(usage.cost?.total);
      const tokens = input + output + cacheRead + cacheWrite;
      const add = (t: Totals) => {
        t.totalRequests++; t.totalInputTokens += input; t.totalOutputTokens += output;
        t.totalCacheReadTokens += cacheRead; t.totalCacheWriteTokens += cacheWrite; t.totalCost += cost;
        if (cost === 0) t.unpricedRequests++;
      };
      add(overall);
      const modelKey = `${provider}\u0000${model}`;
      if (!byModel.has(modelKey)) byModel.set(modelKey, { ...emptyTotals(), provider, model });
      add(byModel.get(modelKey)!);
      const hour = Math.floor(stamp / 3_600_000) * 3_600_000;
      const seriesKey = `${hour}\u0000${modelKey}`;
      const point = series.get(seriesKey) ?? { timestamp: hour, provider, model, tokens: 0, requests: 0, cost: 0 };
      point.tokens += tokens; point.requests++; point.cost += cost;
      series.set(seriesKey, point);
      if (tokens > 0) activeDays.add(dayOf(stamp));
      sessionMs += num(message.durationMs);
    }
    longestSessionMs = Math.max(longestSessionMs, sessionMs);
  }

  const modelTokenSeries = [...series.values()].sort((a, b) => a.timestamp - b.timestamp || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  const hours = new Map<number, number>();
  for (const point of modelTokenSeries) hours.set(point.timestamp, (hours.get(point.timestamp) || 0) + point.tokens);
  return {
    overall,
    byModel: [...byModel.values()],
    modelTokenSeries,
    activity: {
      ...activitySummary([...activeDays].map(day => ({ day, tokens: 1 })), now, timeZone),
      peakHourlyTokens: [...hours.values()].reduce((n, v) => Math.max(n, v), 0),
      longestSessionMs,
      timeZone,
    },
    detailStatus: "available" as const,
  };
}
