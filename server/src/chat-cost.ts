import { calculateCost, type AnyModel, type Usage } from "@earendil-works/pi-ai";

const fields = ["input", "output", "cacheRead", "cacheWrite"] as const;
function positive(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

// Shared by the live budget, right rail and historical usage report.
// A provider can explicitly report zero. An absent price is a different case.
export function chatCost(usage: Usage, model?: AnyModel) {
  const cost = usage.cost;
  const reported = cost?.totalFromProvider === true && Number.isFinite(cost.total) && cost.total >= 0;
  let amount = reported ? cost.total : positive(cost) || positive(cost?.total) ||
    fields.reduce((sum, key) => sum + positive(cost?.[key]), 0);
  const tokens = fields.reduce((sum, key) => sum + positive(usage[key]), 0);
  if (!reported && !amount && tokens && model?.cost) {
    try {
      amount = positive(calculateCost(model, {
        ...usage, input: positive(usage.input), output: positive(usage.output),
        cacheRead: positive(usage.cacheRead), cacheWrite: positive(usage.cacheWrite),
        cost: { ...cost },
      }).total);
    } catch { /* Missing catalog information must remain visible as unpriced. */ }
  }
  return { amount, reported, estimated: !reported && amount > 0,
    unpriced: !reported && !amount, tokens: tokens || positive(usage.totalTokens) };
}
