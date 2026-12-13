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

/** Pi has no plan/quota report API; the snapshot is always unavailable. */
export function planUsage(): Promise<PlanUsageSnapshot> {
  return Promise.resolve({ accounts: [] as PlanUsageAccount[], unavailable: true });
}

export function invalidatePlanUsage() {
  // No cached quota readings exist for the Pi runtime.
}
