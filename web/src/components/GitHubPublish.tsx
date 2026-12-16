import { useState } from "react";
import { tr } from "../lib/language";
import { post } from "../lib/api";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import type { Publication, ReviewAnchor } from "../../../server/src/github-activity";

export type GitHubTarget = {
  chatKey: string;
  sessionId: string;
  commit: string;
  repository: string;
  branch: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
};

export type PullDraft = { title: string; base: string; draft: boolean; body: string };
const emptyPull: PullDraft = { title: "", base: "", draft: true, body: "" };

export function GitHubPublish({ target, comment, pullDraft, update, anchor, inlineBody, onPullPublished }: {
  anchor?: ReviewAnchor; inlineBody?: string;
  onPullPublished?: (url: string) => void;
  target: GitHubTarget; comment?: string; pullDraft?: PullDraft; update?: (next: PullDraft) => void;
}) {
  const { chatKey, sessionId, commit, repository, branch, busy, setBusy } = target;
  const { title, base, draft, body } = pullDraft ?? emptyPull;
  const edit = (patch: Partial<PullDraft>) => update?.({ ...emptyPull, ...pullDraft, ...patch });
  const [number, setNumber] = useState("");
  const [inline, setInline] = useState(false);
  const reviewBody = inline && anchor ? inlineBody ?? comment : comment;
  const [preview, setPreview] = useState<Publication>();
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const pull = comment === undefined;
  const valid = pull ? !!title.trim() && !!base.trim() && base.trim() !== branch :
    /^[1-9]\d{0,8}$/.test(number) && !!reviewBody?.trim() && reviewBody.length <= 12000;

  async function publish(item: Publication) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await post<{url: string}>("/api/workspace-review", {
        key: chatKey, sessionId, expectedHead: commit, expectedBranch: branch, publish: { ...item, confirm: true },
      });
      if (item.kind === "pull" && onPullPublished) onPullPublished(result.url);
      else {
        setLink(result.url);
        if (item.kind === "pull") update?.(emptyPull);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); setPreview(undefined); }
  }
  if (link) return <a className="text-xs underline" target="_blank" rel="noreferrer" href={link}>{tr("View on GitHub")}</a>;
  return <details className="space-y-2 rounded-lg bg-muted p-3 text-xs">
    <summary className="cursor-pointer">{tr(pull ? "Create GitHub pull request" : "Publish thread to GitHub")}</summary>
    <p className="break-all">{repository} · {branch} · {commit.slice(0, 8)}</p>
    {preview ? <>
      <p className="break-all">{preview.kind === "pull"
        ? (preview.draft ? tr("Draft pull request") : tr("Pull request")) + " → " + preview.base + " · " + preview.title
        : preview.anchor ? tr("Inline comment") + " #" + preview.number + " · " + preview.anchor.path +
          ":" + preview.anchor.line + " · " + tr(preview.anchor.side === "LEFT" ? "Deleted line" : "Current line")
        : tr("General review comment on pull request") + " #" + preview.number}</p>
      <pre className="max-h-44 select-text overflow-auto whitespace-pre-wrap break-words">{preview.body}</pre>
      <p>{tr("GitHub will share this with everyone who can view the repository. Mentions may send notifications.")}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void publish(preview)}>{tr("Confirm and publish to GitHub")}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPreview(undefined)}>{tr("Cancel")}</Button>
      </div>
    </> : <>
      {pull ? <>
        <p>{tr("Push this branch to origin first. Only the published commits will appear in the pull request.")}</p>
        <Input aria-label={tr("Base branch")} placeholder={tr("Base branch")} maxLength={255} value={base} onChange={e => edit({base: e.target.value})}/>
        <Input aria-label={tr("Pull request title")} placeholder={tr("Pull request title")} maxLength={256} value={title} onChange={e => edit({title: e.target.value})}/>
        <Textarea aria-label={tr("Description")} placeholder={tr("Description")} maxLength={12000} value={body} onChange={e => edit({body: e.target.value})}/>
        <label className="flex items-center gap-2"><input type="checkbox" checked={draft} onChange={e => edit({draft: e.target.checked})}/>{tr("Create as draft")}</label>
      </> : <>
        <p>{tr("Choose an open pull request at this commit.")}</p>
        {anchor ? <label className="flex items-center gap-2 break-all">
          <input type="checkbox" checked={inline} onChange={event => setInline(event.target.checked)}/>
          {tr("Comment inline")} · {anchor.path}:{anchor.line} · {tr(anchor.side === "LEFT" ? "Deleted line" : "Current line")}
        </label> : <p>{tr("Inline comments require a matching committed diff. This thread will be posted as a general comment.")}</p>}
        <Input aria-label={tr("Pull request number")} placeholder={tr("Pull request number")} inputMode="numeric" value={number} onChange={e => setNumber(e.target.value)}/>
        {(reviewBody?.length ?? 0) > 12000 && <p>{tr("This thread exceeds the 12,000-character limit.")}</p>}
      </>}
      <Button size="sm" variant="outline" disabled={!valid || busy} onClick={() => setPreview(pull
        ? { kind: "pull", repository, base: base.trim(), title: title.trim(), draft, body, confirm: false }
        : { kind: "review", repository, number: Number(number), body: reviewBody ?? "", anchor: inline ? anchor : undefined, confirm: false })}>{tr("Preview publication")}</Button>
    </>}
    {error && <p className="text-destructive" role="alert">{error}</p>}
  </details>;
}
