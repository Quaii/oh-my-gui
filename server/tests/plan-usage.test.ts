import assert from "node:assert/strict";
import { test } from "node:test";
import { includeConnectedPlanAccounts, listConnectedPlanAccounts, planUsage } from "../src/plan-usage.ts";

test("connected account inventory lists configured Pi providers once each", async () => {
  const inventory = await listConnectedPlanAccounts({
    async list() {
      return [
        { id: "anthropic", authenticated: true },
        { id: "openai", authenticated: true },
        { id: "google", authenticated: false },
        { id: "anthropic", authenticated: true },
      ];
    },
  });
  assert.deepEqual(inventory, [
    { provider: "anthropic", count: 1 },
    { provider: "openai", count: 1 },
  ]);
  const existing = { provider: "anthropic", windows: [] };
  assert.deepEqual(includeConnectedPlanAccounts({ accounts: [existing], unavailable: true }, inventory), {
    accounts: [existing, { provider: "openai", windows: [] }],
    unavailable: true,
  });
});

test("Pi reports no subscription quota windows", async () => {
  assert.deepEqual(await planUsage(), { accounts: [], unavailable: true });
});
