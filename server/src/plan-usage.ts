import type { PlanUsageAccount, PlanUsageSnapshot } from "../../shared/plan-usage.ts";
import { listProviders } from "./providers.ts";

const providerId = (value: unknown) => {
  const id = typeof value === "string" ? value.trim().slice(0, 100) : "";
  return id && /^[a-z0-9][a-z0-9._-]*$/i.test(id) ? id.toLowerCase() : undefined;
};

type AccountReader = {
  list: () => Promise<{ id: string; authenticated: boolean }[]>;
};

/**
 * This inventory tracks connected providers and does not report subscription
 * quota windows. The inventory still lists configured providers so the menu
 * can show them honestly as "no limits reported".
 */
export async function listConnectedPlanAccounts(reader: AccountReader = { list: listProviders }) {
  const providers = await reader.list().catch(() => []);
  const seen = new Set<string>();
  const inventory: { provider: string; count: number }[] = [];
  for (const row of providers) {
    const provider = providerId(row?.id);
    if (!provider || row?.authenticated !== true || seen.has(provider)) continue;
    seen.add(provider);
    inventory.push({ provider, count: 1 });
  }
  return inventory;
}

export function includeConnectedPlanAccounts(
  snapshot: PlanUsageSnapshot,
  inventory: { provider: string; count: number }[],
): PlanUsageSnapshot {
  const accounts = [...snapshot.accounts];
  for (const { provider, count } of inventory) {
    const reported = accounts.filter(account => account.provider === provider).length;
    for (let i = reported; i < count; i++) accounts.push({ provider, windows: [] });
  }
  return { ...snapshot, accounts };
}

// Keep only numeric readings from the most recent response, never raw headers.
const readings = new Map<string, PlanUsageAccount>();
const lifetime = 15 * 60_000;
export function recordLimits(id: string | undefined, headers: Record<string, string>) {
  const provider = providerId(id);
  if (!provider || !headers) return;
  const fetchedAt = Date.now();
  const values = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  function number(name: string) {
    const value = values.get(name)?.trim();
    return value ? Number(value) : NaN;
  }
  const windows: PlanUsageAccount["windows"] = [];
  if (provider === "openai-codex" || provider === "openai-codex-device") {
    for (const kind of ["primary", "secondary"]) {
      const prefix = "x-codex-" + kind;
      const used = number(prefix + "-used-percent");
      if (!Number.isFinite(used) || used < 0) continue;
      const minutes = number(prefix + "-window-minutes");
      const reset = number(prefix + "-reset-at") * 1000;
      const duration = Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 525600 ? minutes : undefined;
      const label = !duration ? (kind === "primary" ? "Primary" : "Secondary")
        : duration % 1440 === 0 ? duration / 1440 + " days" : duration % 60 === 0 ? duration / 60 + "h" : duration + " min";
      windows.push({ label, remaining: Math.max(0, 100 - used), durationMs: duration && duration * 60_000,
        resetsAt: Number.isFinite(new Date(reset).getTime()) ? reset : undefined });
    }
  }
  for (const resource of ["requests", "tokens"]) {
    const total = number("anthropic-ratelimit-" + resource + "-limit");
    const left = number("anthropic-ratelimit-" + resource + "-remaining");
    const reset = Date.parse(values.get("anthropic-ratelimit-" + resource + "-reset") ?? "");
    if (total > 0 && Number.isFinite(total) && left >= 0 && left <= total && reset > fetchedAt)
      windows.push({ label: resource === "requests" ? "Request rate" : "Token rate", remaining: 100 * left / total, resetsAt: reset });
  }
  if (windows.length) readings.set(provider, { provider, fetchedAt, windows });
}

export async function planUsage(): Promise<PlanUsageSnapshot> {
  const now = Date.now();
  const accounts: PlanUsageAccount[] = [];
  for (const [provider, account] of readings) {
    const windows = account.windows.filter(w => !w.resetsAt || w.resetsAt > now);
    if (!windows.length || now - account.fetchedAt! >= lifetime) readings.delete(provider);
    else accounts.push({ ...account, windows });
  }
  return { accounts, unavailable: !accounts.length };
}

export function invalidatePlanUsage() {
  readings.clear();
}
