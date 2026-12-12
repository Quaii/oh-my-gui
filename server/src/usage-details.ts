import { usagePricing } from "./usage-pricing.ts";
import { calculateCost } from "@earendil-works/pi-ai";
import { ModelRegistry } from "@earendil-works/pi-coding-agent";
import { createModelRuntime } from "./providers.ts";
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
  totalCacheReadTokens: number; totalCacheWriteTokens: number; totalCost: number; unpricedRequests: number; estimatedRequests: number;
};
const emptyTotals = (): Totals => ({ totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCacheReadTokens: 0, totalCacheWriteTokens: 0, totalCost: 0, unpricedRequests: 0, estimatedRequests: 0 });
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
export async function readUsageDetails(agentDir: string, timeZone = "UTC", now = Date.now(), sessionsDir?: string, published = false) {
  try { new Intl.DateTimeFormat("en", { timeZone }); } catch { timeZone = "UTC"; }
  // Match the exact Pi registration, including local model overrides. Only
  // initialize the registry when a transcript actually needs pricing.
  const loadRates = async () => {
    const registry = new ModelRegistry(await createModelRuntime(agentDir));
    return new Map(registry.getAll().map(m => [m.provider+"\0"+m.id, m] as const));
  };
  let rates: Awaited<ReturnType<typeof loadRates>> | undefined;
  const overall = emptyTotals();
  const byModel = new Map<string, Totals & { provider: string; model: string }>();
  const series = new Map<string, { timestamp: number; provider: string; model: string; tokens: number; requests: number; cost: number }>();
  const missing=new Map<string,Totals & {model:string;provider:string;point:{cost:number};group:Totals}>();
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
      const summary = entry.type === "compaction" ? "Context compaction" : entry.type === "branch_summary" ? "Branch summary" : "";
      const provider = String(message.provider || entry.provider || (summary ? "Pi" : "Unattributed"));
      const model = String(message.model || message.modelId || entry.modelId || summary || "Unattributed");
      const input = num(usage.input), output = num(usage.output), cacheRead = num(usage.cacheRead), cacheWrite = num(usage.cacheWrite);
      const reported = usage.cost?.totalFromProvider === true && Number.isFinite(usage.cost.total);
      let cost = reported ? usage.cost.total : num(usage.cost) || num(usage.cost?.total) || ["input","output","cacheRead","cacheWrite"].reduce((sum,k)=>sum+num(usage.cost?.[k]),0);
      let estimated = false;
      if (!cost && !reported && !summary && model !== "Unattributed") {
        rates ??= await loadRates().catch(() => new Map());
        const match = rates?.get(provider+"\0"+model);
        if (match?.cost) {
          cost = num(calculateCost(match, {...usage,input,output,cacheRead,cacheWrite,cost:{}}).total);
          estimated = cost > 0;
        }
      }
      const tokens = input + output + cacheRead + cacheWrite;
      const add = (t: Totals) => {
        t.totalRequests++; t.totalInputTokens += input; t.totalOutputTokens += output;
        t.totalCacheReadTokens += cacheRead; t.totalCacheWriteTokens += cacheWrite; t.totalCost += cost;
        if (estimated) t.estimatedRequests++;
        if (cost === 0 && !reported && tokens > 0) t.unpricedRequests++;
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
      if (published && !cost && !reported && tokens && provider!=="Unattributed" && !summary) {
        const bucket=missing.get(seriesKey) ?? {...emptyTotals(),model,provider,point,group:byModel.get(modelKey)!};
        add(bucket);
        missing.set(seriesKey,bucket);
      }
      if (tokens > 0) activeDays.add(dayOf(stamp));
      sessionMs += num(message.durationMs);
    }
    longestSessionMs = Math.max(longestSessionMs, sessionMs);
  }

  // Match only the unpriced portion of each hour. Keep recorded charges intact.
  if(missing.size){
    const buckets=[...missing.values()];
    const catalog=await usagePricing(buckets).catch(()=>null);
    catalog?.rows.forEach(({reference,source,catalogId},i)=>{
      const b=buckets[i];
      if(reference===null || (source==="OpenRouter" && b.provider!=="openrouter" && catalogId!==b.provider+"/"+b.model))return;
      b.point.cost+=reference;
      for(const row of [overall,b.group]){
        row.totalCost+=reference;
        row.estimatedRequests+=b.totalRequests;
        row.unpricedRequests-=b.totalRequests;
      }
    });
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
