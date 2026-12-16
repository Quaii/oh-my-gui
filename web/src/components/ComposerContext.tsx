import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import { tr } from "@/lib/language";
import { deletedDraft, draftContextFor, rememberContext, subscribeDraftAttachments, type DraftContext as Context } from "@/lib/use-composer-queue";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

export const textFileTypes = "text/*,.md,.mdx,.log,.json,.jsonl,.yaml,.yml,.toml,.csv,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.css,.html,.xml,.sql,.sh,.ps1,.diff,.patch";
const maxLength = 65536;
const maxTotal = 100000;
const maxItems = 6;
type Review = Context & { index?: number; source?: string };
type Excerpt = { role: string; text: string; truncated: boolean };

export async function readDocument(file: File): Promise<Context> {
  if (file.size > maxLength) throw new Error(tr("Choose a text file up to 64 KB."));
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  if (text.includes("\0") || !text.trim()) throw new Error(tr("Choose a non-empty UTF-8 text file."));
  return { label: file.name, text };
}

export function useComposerContext(key: string | null, chatKey: string | null, sessionId: string | undefined, editing: boolean, notify: (message: string) => void, focus: () => void) {
  const sourceKey = key ?? "";
  const items = useSyncExternalStore(subscribeDraftAttachments, () => draftContextFor(sourceKey));
  const [review, setReview] = useState<Review | null>(null);
  const [choices, setChoices] = useState<Excerpt[]>([]);
  const [excerptStatus, setExcerptStatus] = useState("");
  useEffect(() => {
    setChoices([]);
    setExcerptStatus("");
    if (!review?.source || !chatKey || !sessionId) return;
    const controller = new AbortController();
    setExcerptStatus(tr("Loading recent messages…"));
    void api<{ messages: Excerpt[] }>("/api/sessions/excerpts", {
      method: "POST", body: JSON.stringify({ key: chatKey, expectedSession: sessionId, source: review.source }), signal: controller.signal,
    }).then(({ messages }) => {
      if (controller.signal.aborted) return;
      setChoices(messages);
      setExcerptStatus(messages.length ? "" : tr("No recent text messages."));
    }).catch(error => { if (!controller.signal.aborted) setExcerptStatus(error.message); });
    return () => controller.abort();
  }, [review?.source, chatKey, sessionId]);

  function store(next: Context[]) {
    if (key && !deletedDraft(key)) rememberContext(key, next);
  }

  function error({ text }: Context, index?: number) {
    if (!text.trim()) return tr("Enter some text to attach.");
    if (index === undefined && draftContextFor(sourceKey).length >= maxItems) return tr("Attach up to six text items per message.");
    if (text.length > maxLength) return tr("Each text attachment can have up to 65,536 characters.");
    const remaining = draftContextFor(sourceKey).reduce((n, item, i) => n + (index === i ? 0 : item.text.length), 0);
    if (remaining + text.length > maxTotal) return tr("Text attachments can total up to 100,000 characters.");
  }

  function add(item: Context, index?: number) {
    if (!key || deletedDraft(key)) return false;
    const problem = error(item, index);
    if (problem) { notify(problem); return; }
    const next = [...draftContextFor(sourceKey)];
    next[index ?? next.length] = { label: item.label, text: item.text };
    store(next);
    return true;
  }

  useEffect(() => {
    function receive(event: Event) {
      const detail = (event as CustomEvent<Context & { chatKey?: string }>).detail;
      if (!chatKey || !detail || typeof detail.text !== "string" || (detail.chatKey && detail.chatKey !== chatKey)) return;
      if (editing) { notify(tr("Finish editing the message first.")); return; }
      if (add({ label: detail.label || tr("Selection"), text: detail.text })) {
        event.preventDefault();
        focus();
      }
    }
    window.addEventListener("omp:composer-context", receive);
    return () => window.removeEventListener("omp:composer-context", receive);
  }, [key, chatKey, editing]);

  const problem = review && error(review, review.index);
  const view = !editing && <>
    {review && <Dialog open onOpenChange={open => { if (!open) setReview(null); }}>
      <DialogContent className="composer-attachment-review sm:max-w-2xl" onCloseAutoFocus={event => { event.preventDefault(); focus(); }}>
        <DialogHeader>
          <DialogTitle className="break-all pr-6">{review.label}</DialogTitle>
          <DialogDescription>{review.index === undefined
            ? tr("Only the excerpt below will be included. Edit it before attaching.")
            : tr("This copy will be sent as text with your message. Editing it leaves the original unchanged.")}</DialogDescription>
        </DialogHeader>
        {excerptStatus && <p className="text-xs text-muted-foreground" role="status">{excerptStatus}</p>}
        {choices.length > 0 && <select aria-label={tr("Choose a recent message")} value="" className="w-full min-w-0 rounded-lg bg-secondary px-3 py-2 text-sm"
          onChange={event => {
            const item = choices[Number(event.target.value)];
            if (item) setReview({ ...review, text: item.text });
          }}>
          <option value="" disabled>{tr("Replace excerpt with a recent message…")}</option>
          {choices.map((item, index) => <option key={index} value={index}>{item.role === "user" ? tr("You") : "Pi"} · {item.text.slice(0, 100)}{item.truncated ? " (excerpt)" : item.text.length > 100 ? "…" : ""}</option>)}
        </select>}
        <textarea className="h-[min(42dvh,26rem)] w-full resize-none rounded-xl bg-muted p-3 font-mono text-sm" aria-label={tr("Attached text")}
          value={review.text} onChange={event => setReview({ ...review, text: event.target.value })} />
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setReview(null)}>{tr("Cancel")}</Button>
          <Button disabled={!!problem} onClick={() => { add(review, review.index); setReview(null); }}>
            {review.index === undefined ? tr("Attach excerpt") : tr("Save changes")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;

  return {
    items: editing ? [] : items,
    remove: (index: number) => store(draftContextFor(sourceKey).filter((_, i) => i !== index)),
    edit: (index: number) => setReview({ ...items[index], index }),
    add, view, review: (item: Review) => setReview(item), clear: () => store([]),
    hasContext: !editing && items.length > 0,
    onPaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
      const pasted = event.clipboardData.getData("text/plain");
      if (editing || /^\/[^\s/]+(?:\s|$)/.test(event.currentTarget.value || pasted) ||
          event.currentTarget.selectionStart !== event.currentTarget.selectionEnd ||
          (pasted.length < 1500 && pasted.split("\n", 21).length < 21)) return;
      if (add({ label: tr("Pasted text"), text: pasted })) event.preventDefault();
    },
    compose(prompt: string) {
      const current = draftContextFor(sourceKey);
      if (editing || !current.length) return prompt;
      const blocks = current.map(({ label, text }) => {
        const fence = "~".repeat(1 + Math.max(2, ...Array.from(text.matchAll(/^ *~{3,}/gm), m => m[0].trim().length)));
        return [tr("Attached text") + " (" + label.replace(/[\r\n]/g, " ") + ")", fence, text, fence].join("\n");
      });
      return [prompt, ...blocks].filter(Boolean).join("\n\n");
    },
  };
}
