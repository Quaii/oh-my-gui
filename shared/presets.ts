export const features = {
  planning: { title: "Plan mode", detail: "Use /plan for read-only exploration." },
  approvals: { title: "Tool approvals", detail: "Start in Auto mode. Routine edits and basic checks in trusted projects can run without prompting." },
  checkpoints: { title: "Pause long runs", detail: "Confirm every 12 rounds of tool use." },
  questions: { title: "Clarifying questions", detail: "Choose an option or type an answer." },
  tasks: { title: "Task tracking", detail: "Show progress above the composer." },
  history: { title: "File checkpoints", detail: "Store up to 20 local file changes per chat." },
  diagnostics: { title: "Automatic diagnostics", detail: "Check JS, TypeScript and JSON after edits." },
  background: { title: "Background jobs", detail: "Run shell commands or separate model requests." },
  reduction: { title: "Reduce older tool output", detail: "Shorten older results and recall them on demand." },
  search: { title: "Web access", detail: "Approve searches and summaries. Fees may apply." },
  delegation: { title: "Delegate a task", detail: "Approve one extra model request per run." },
  parallel: { title: "Parallel review", detail: "Approve up to two delegated tasks per run." },
  guidance: { title: "Modern Web Guidance", detail: "Search Google’s bundled web development guides." },
};

export type Feature = keyof typeof features;
// These packages ship with the runtime, even when their features are disabled.
export const bundledPackages = {
  questions: "@juicesharp/rpiv-ask-user-question",
  tasks: "@juicesharp/rpiv-todo",
  search: "pi-web-access",
  guidance: "modern-web-guidance",
} as const satisfies Partial<Record<Feature, string>>;

export const featureKeys = Object.keys(features) as Feature[];
const recommended: Feature[] = ["planning", "approvals", "checkpoints", "questions", "tasks", "history", "diagnostics", "background", "search", "delegation"];
export const presets: Record<string, Feature[]> = {
  Essential: [],
  Recommended: recommended,
  "Power User": [...featureKeys],
};

export function validateFeatures(value: unknown): Feature[] {
  if (!Array.isArray(value) || value.some(key => !featureKeys.includes(key)) ||
      (value.includes("parallel") && !value.includes("delegation"))) {
    throw new Error("Invalid Pi feature selection");
  }
  return featureKeys.filter(key => value.includes(key));
}
