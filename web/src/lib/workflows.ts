export type Workflow = { id: string; name: string; prompt: string; steps?: string[] };

const storageKey = "ompfe.workflows.v1";
const token = /\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)\s*\}\}/gu;

export function workflowFields(prompt: string) {
  return [...new Set(Array.from(prompt.matchAll(token), match => match[1]))];
}

export function fillWorkflow(prompt: string, values: Map<string, string>) {
  return prompt.replace(token, (original, key) => values.get(key) ?? original);
}

export function loadWorkflows(): Workflow[] {
  const raw = localStorage.getItem(storageKey);
  if (raw === null) return [
    { id: "review", name: "Review changes", prompt: "Review pending changes in {{area}}. Prioritize regressions and missing tests. Cite files and lines. Do not edit files." },
    { id: "digest", name: "Project digest", prompt: "Summarize commits from the last {{days}} days. Group related changes, cite commits and flag open follow-ups for {{audience}}." },
    { id: "plan", name: "Implementation plan", prompt: "Explore the project and outline an implementation plan for {{goal}}. Include affected modules, dependencies and verification steps. Wait for approval before editing." },
  ];
  const items = JSON.parse(raw);
  if (!Array.isArray(items) || !items.every(item => item && typeof item.id === "string" &&
    typeof item.name === "string" && typeof item.prompt === "string" && (item.steps === undefined || (Array.isArray(item.steps) && item.steps.length <= 5 && item.steps.every((v: unknown) => typeof v === "string")))) ||
    new Set(items.map(item => item.id)).size !== items.length) {
    throw new Error("Cannot read saved workflows.");
  }
  return items;
}

// Keep changes to other templates made in another window.
export function changeWorkflow(previous: Workflow | undefined, next?: Workflow) {
  const items = loadWorkflows();
  const index = items.findIndex(item => item.id === previous?.id);
  if (previous && (index < 0 || items[index].name !== previous.name || items[index].prompt !== previous.prompt || JSON.stringify(items[index].steps) !== JSON.stringify(previous.steps))) {
    throw new Error("Workflow changed elsewhere. Reopen workflows to refresh.");
  }
  if (next && (!next.name.trim() || !next.prompt.trim() || next.name.length > 100 || [next.prompt,...next.steps ?? []].join("").length > 8000 || next.steps?.some(step => !step.trim()))) {
    throw new Error("Check workflow name and prompt length.");
  }
  if (next && index < 0) items.unshift(next);
  else if (next) items[index] = next;
  else if (index >= 0) items.splice(index, 1);
  localStorage.setItem(storageKey, JSON.stringify(items));
  return items;
}
