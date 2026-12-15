import { dialogDeadline, initialAnswers, type NativeAnswer } from "./native-dialog";
import type { DialogRequest } from "./store";
import type { DraftImage } from "./composer-queue";

export type Evidence = { image: DraftImage } | { label: string; text: string } | { missing: true };
export type ResponseDraft = {
  page: number;
  answers: NativeAnswer[];
  feedback: string;
  editing: boolean;
  evidence: Record<number, Evidence>;
};

// The SDK creates a fresh UUID for each request and replays that UUID on reconnect.
// Never persist an approval selection, a prompt, an option label or a file payload.
const prefix = "omg:request:v1:";
const lifetime = 12 * 60 * 60 * 1000;
const limit = 16;
const cache = new Map<string, { sessionId: string; expires: number; draft: ResponseDraft }>();

export function clearRequestDraft(id: string) {
  cache.delete(id);
  try { sessionStorage.removeItem(prefix + id); } catch { /* Memory-only webview. */ }
}

export function reconcileRequestDrafts(sessionId: string, ids: string[]) {
  const active = new Set(ids);
  const stale = (id: string, item: { expires: number; sessionId: string }) =>
    !item || !(item.expires > Date.now()) || (sessionId === item.sessionId && !active.has(id));
  for (const [id, item] of cache) if (stale(id, item)) clearRequestDraft(id);
  try {
    const saved: { id: string; expires: number }[] = [];
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      try {
        const item = JSON.parse(sessionStorage.getItem(key) ?? "null");
        if (stale(id, item)) sessionStorage.removeItem(key);
        else saved.push({ id, expires: item.expires });
      } catch { sessionStorage.removeItem(key); }
    }
    for (const { id } of saved.sort((a, b) => b.expires - a.expires).slice(limit)) {
      sessionStorage.removeItem(prefix + id);
    }
  } catch { /* Storage unavailable. */ }
}

function eligible(request: DialogRequest) {
  return !request.secret && !request.projectTrust && !request.authProvider &&
    (request.method === "ask" || !!request.toolApproval);
}

export function restoreRequestDraft(request: DialogRequest, sessionId?: string, persistent?: boolean): ResponseDraft {
  const questions = request.questions ?? [];
  const empty: ResponseDraft = { answers: initialAnswers(questions, false), page: 0, editing: false, feedback: "", evidence: {} };
  if (!sessionId || !eligible(request)) return empty;
  const item = cache.get(request.id);
  if (item?.sessionId === sessionId && item.expires > Date.now()) return item.draft;
  if (!persistent) return empty;
  try {
    const saved = JSON.parse(sessionStorage.getItem(prefix + request.id) ?? "null");
    if (saved?.sessionId !== sessionId || !(saved.expires > Date.now()) ||
        !Number.isInteger(saved.page) || saved.page < 0 || saved.page > (questions.length > 1 ? questions.length : 0) ||
        !Array.isArray(saved.answers) || saved.answers.length !== questions.length) return empty;
    const evidence: ResponseDraft["evidence"] = {};
    const answers = questions.map((question, index) => {
      const entry = saved.answers[index];
      if (entry.id !== question.id || !Array.isArray(entry.choices)) throw Error();
      const selectedOptions = question.options.filter((_, n) => entry.choices.includes(n)).map(option => option.label);
      const customInput = typeof entry.text === "string" ? entry.text.slice(0, 8000) : "";
      if (!question.multi && selectedOptions.length + Number(!!customInput.trim()) > 1) throw Error();
      if (entry.attachment && request.acceptsEvidence) evidence[index] = { missing: true };
      return { id: question.id, selectedOptions, customInput };
    });
    return { answers, evidence, page: saved.page, editing: saved.editing === true,
      feedback: request.toolApproval && typeof saved.feedback === "string" ? saved.feedback.slice(0, 1000) : "" };
  } catch { return empty; }
}

export function saveRequestDraft(request: DialogRequest, sessionId: string | undefined, persistent: boolean, draft: ResponseDraft) {
  if (!sessionId || !eligible(request)) return;
  const { page, answers, feedback, editing, evidence } = draft;
  const expires = Math.min(dialogDeadline(request) ?? Infinity, Date.now() + lifetime);
  if (expires <= Date.now() || (!page && !feedback && !Object.keys(evidence).length &&
      answers.every(entry => !entry.customInput && !entry.selectedOptions.length))) {
    clearRequestDraft(request.id);
    return;
  }
  cache.delete(request.id);
  cache.set(request.id, { sessionId, expires, draft });
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
  if (!persistent) return;
  try {
    sessionStorage.setItem(prefix + request.id, JSON.stringify({
      sessionId, expires, page, feedback, editing,
      answers: answers.map((answer, i) => ({
        id: answer.id, text: answer.customInput, attachment: !!evidence[i],
        choices: answer.selectedOptions.map(label => request.questions![i].options.findIndex(option => option.label === label)),
      })),
    }));
  } catch {
    // Recover the latest version in memory. An older response must not reappear after reload.
    try { sessionStorage.removeItem(prefix + request.id); } catch { /* Storage unavailable. */ }
  }
}
