/**
 * Pi's authoritative permission surface: project trust plus tool selection.
 * Pi runs tools with the operating-system permissions of its process and has
 * no approval modes; trust decides whether project resources load. Approval
 * rules can be added by user-installed extensions (e.g. pi-permissions).
 */
export const DEFAULT_TOOLS = ['read', 'bash', 'edit', 'write'] as const;

// Per-session SDK tool-call policy. Independent of project trust and tool selection.
export const toolModes = { request: 'Request permission', ask: 'Auto mode', default: 'Full access', readOnly: 'Read only' } as const;
export type ToolMode = keyof typeof toolModes;
export type ApprovalEvent = {
  at: number;
  tool: string;
  mode: ToolMode;
  outcome: "Allowed once" | "Allowed for chat" | "Denied" | "Cancelled" | "Remembered" | "Automatic" | "Revoked";
  reason?: string;
};
export type PlanProposal = { id: string; title: string; steps: string[] };
export type AccessLimit = Exclude<ToolMode, "default">;
export type ProjectPolicy = {
  id: string;
  name: string;
  path: string;
  revision: number;
  limit: AccessLimit | null;
  chatBudget: number | null;
  dailyBudget?: number | null;
  blockedTools: string[];
  requireWorktree?: boolean;
  sandboxShell?: boolean;
  editable: boolean;
};

const priority: Record<ToolMode, number> = { readOnly: 0, request: 1, ask: 2, default: 3 };
export function limitMode(mode: ToolMode, limit?: AccessLimit | null): ToolMode {
  return limit && priority[mode] > priority[limit] ? limit : mode;
}

export type ToolPolicy = { project?: ProjectPolicy; workerLimit?: AccessLimit; mode: ToolMode; planning: boolean; proposal?: PlanProposal; rememberedCount?: number };

export type TrustDefault = 'ask' | 'always' | 'never';
export function trustDefault(value: unknown): TrustDefault | null {
  return value === 'ask' || value === 'always' || value === 'never' ? value : null;
}

/** Explicit per-run trust from launch flags; the last flag wins. */
export function trustLaunchOverride(flags: string[]): boolean | undefined {
  let result: boolean | undefined;
  for (const flag of flags) {
    if (flag === '--approve' || flag === '-a' || flag === '--approve=true') result = true;
    else if (flag === '--no-approve' || flag === '-na' || flag === '--approve=false') result = false;
  }
  return result;
}

/** Resolve a defaultTools selection (plain names replace; +name/-name adjust in order). */
export function effectiveToolSelection(selection: unknown): string[] {
  if (!Array.isArray(selection)) return [...DEFAULT_TOOLS];
  if (!selection.length) return [];
  const plain = selection.filter((entry): entry is string => typeof entry === 'string' && !entry.startsWith('+') && !entry.startsWith('-'));
  const set = new Set<string>(plain.length ? plain : DEFAULT_TOOLS);
  for (const entry of selection) {
    if (typeof entry !== 'string') continue;
    if (entry.startsWith('+')) set.add(entry.slice(1));
    else if (entry.startsWith('-')) set.delete(entry.slice(1));
  }
  return [...set];
}

/** Toggle one tool without discarding the user's delta-style (+/-) selection. */
export function toggleToolSelection(selection: unknown, name: string, on: boolean): string[] {
  const list = Array.isArray(selection) ? selection.filter((entry): entry is string => typeof entry === 'string') : [];
  if (list.some(entry => entry.startsWith('+') || entry.startsWith('-'))) {
    const kept = list.filter(entry => entry !== `+${name}` && entry !== `-${name}`);
    return [...kept, `${on ? '+' : '-'}${name}`];
  }
  const base = Array.isArray(selection) ? list : [...DEFAULT_TOOLS];
  const set = new Set(base);
  if (on) set.add(name); else set.delete(name);
  return [...set];
}
