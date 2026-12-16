type ContextDraft = { id: string; text: string; original: string; version: string };

// The panel allows one dirty file per workspace; drafts live only in this window.
export const contextDrafts = new Map<string, ContextDraft>();

export function hasUnsavedContextDrafts() {
  return contextDrafts.size !== 0;
}
