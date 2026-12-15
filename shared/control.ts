export type ModelTarget = { id: string; provider: string; modelId: string; thinking?: string; position?: { x: number; y: number } };
export type RouteBranch = { id: string; label: string; target: string };
export type RoutingConfig = {
  enabled: boolean; name: string; classifier: { provider: string; modelId: string; prompt: string };
  branches: RouteBranch[]; targets: ModelTarget[];
  positions?: Record<string, { x: number; y: number }>;
  /** Classify every idle prompt (true) or only the first prompt of a session (false). */
  classifyEachMessage?: boolean;
  /** Target used when classification fails; null keeps the current model and fails the prompt. */
  fallback?: ModelTarget | null;
  /** Switch to this target after a successful edit/write tool call. */
  afterEdit?: ModelTarget | null;
  /** Switch to this target when an automatic provider retry starts. */
  retryOn?: ModelTarget | null;
};
export type Project = { chatModel?: { provider: string; modelId: string }; id: string; name: string; path: string; createdAt: string };
export const responseLanguages = ["Automatic", "English", "German", "Spanish", "French", "Chinese", "Russian", "Italian", "Portuguese", "Japanese", "Korean", "Dutch", "Polish", "Turkish", "Arabic", "Hindi", "Ukrainian"] as const;
export type WebControlConfig = { responseLanguage?: typeof responseLanguages[number]; routing: RoutingConfig; projects: Project[]; features?: import("./presets.ts").Feature[] };
export const DEFAULT_CONTROL_CONFIG: WebControlConfig = {
  routing: { enabled: false, name: "Engineering router", classifier: { provider: "", modelId: "", prompt: "Classify the software engineering request by its difficulty. Simple means small edits or questions. Standard means a bounded feature or bug fix. Complex means architecture, broad refactors, or difficult debugging." }, branches: [ { id: "simple", label: "Simple", target: "target-1" }, { id: "standard", label: "Standard", target: "target-2" }, { id: "complex", label: "Complex", target: "target-3" } ], targets: [ { id: "target-1", provider: "", modelId: "" }, { id: "target-2", provider: "", modelId: "" }, { id: "target-3", provider: "", modelId: "" } ] },
  projects: [],
};
