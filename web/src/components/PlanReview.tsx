import { useId, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ListChecks, LoaderCircle, MessageSquarePlus } from "lucide-react";
import type { ToolPolicy } from "../../../shared/permissions";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";

// Keep unsent comments while switching chats. Only this live proposal ID can
// recover them. Historical plans are read-only and can never authorize work.
type Feedback = { general: string; steps: Record<number, string> };
const drafts = new Map<string, Feedback>();

export function PlanReview({ policy, disabled, onCommand }: {
  policy: ToolPolicy;
  disabled: boolean;
  onCommand: (command: string) => Promise<boolean>;
}) {
  const title = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const approval = useRef<HTMLButtonElement>(null);
  const feedbackField = useRef<HTMLTextAreaElement>(null);
  const sending = useRef(false);
  const [collapsed, setCollapsed] = useState(false);
  const [comments, setComments] = useState<Feedback>(() => drafts.get(policy.proposal?.id ?? "") ?? { general: "", steps: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const plan = policy.proposal;
  const readOnly = policy.mode === "readOnly";
  const feedback = [comments.general.trim(), ...Object.entries(comments.steps)
    .filter(([, text]) => text.trim())
    .map(([index, text]) => tr("Step") + " " + (Number(index) + 1) + " — " + text.trim())
  ].filter(Boolean).join("\n\n");
  function update(next: Feedback) {
    setComments(next);
    if (!plan) return;
    drafts.delete(plan.id);
    if (drafts.size >= 24) drafts.delete(drafts.keys().next().value!);
    drafts.set(plan.id, next);
  }
  const revising = !!feedback;
  const locked = busy || disabled;
  const canConfirm = !locked && feedback.length <= 3000 && (revising || !readOnly);

  async function submit(command: string) {
    if (sending.current || locked) return;
    sending.current = true;
    setBusy(true);
    setError(false);
    try {
      if (!await onCommand(command)) setError(true);
      else if (plan) drafts.delete(plan.id);
    } catch {
      setError(true);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const exit = <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => void submit("/plan")}>
    {tr("Exit plan mode")}
  </Button>;
  const failure = error && <span role="alert" className="text-xs text-destructive">
    {tr("Could not confirm delivery. Check the current plan before retrying.")}
  </span>;
  if (!plan) return <div className="composer-planning">
    <ListChecks className="size-4 shrink-0" />
    <span role="status" className="min-w-0 flex-1 truncate">{tr("Plan mode · Describe what you want to do")}</span>
    {failure}{exit}
  </div>;

  function confirm() {
    if (!plan || !canConfirm) return;
    void submit(revising ? "/plan revise " + plan.id + " " + feedback.trim() : "/plan approve " + plan.id);
  }

  return <section aria-labelledby={title} className="composer-request plan-review"
    data-collapsed={collapsed} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.repeat) return;
      if (event.key === "Escape" && !collapsed) {
        event.preventDefault();
        event.stopPropagation();
        setCollapsed(true);
        toggle.current?.focus({preventScroll:true});
      } else if (!collapsed && event.target === feedbackField.current) {
        if (event.key === "Enter" && !event.shiftKey && revising) {
          event.preventDefault();
          confirm();
        } else if (event.key === "ArrowUp" && !feedback && !readOnly) {
          event.preventDefault();
          approval.current?.focus();
        }
      } else if (!collapsed && event.target === approval.current && event.key === "ArrowDown") {
        event.preventDefault();
        feedbackField.current?.focus();
      }
    }}>
    <div className="request-scroll">
      <div className="request-heading">
        <h3 id={title} className="min-w-0 flex-1"><span className="request-tag">{tr("Review plan")}</span>{plan.title}</h3>
        <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <span>{plan.steps.length} {tr(plan.steps.length === 1 ? "step" : "steps")}</span>
          <Button type="button" ref={toggle} variant="ghost" size="icon-xs" aria-expanded={!collapsed}
            aria-label={tr(collapsed ? "Expand plan" : "Collapse plan")} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <ChevronUp/> : <ChevronDown/>}
          </Button>
        </div>
      </div>
      {!collapsed && <ol className="plan-steps">
        {plan.steps.map((step, index) => <li key={index}>
          <span className="request-index" aria-hidden>{index+1}.</span>
          <div className="min-w-0 flex-1 select-text whitespace-pre-wrap">{step}
            {comments.steps[index] !== undefined && <textarea rows={2} autoFocus disabled={locked}
              className="mt-1 block w-full resize-y rounded-lg bg-secondary px-2 py-1 text-sm"
              maxLength={3000} placeholder={tr("Suggest a change to this step…")}
              aria-label={tr("Feedback for step") + " " + (index + 1)}
              value={comments.steps[index]} onChange={event => update({ ...comments, steps: { ...comments.steps, [index]: event.target.value } })}/>}
          </div>
          <Button size="icon-xs" variant="ghost" type="button" disabled={locked}
            aria-label={tr("Comment on step") + " " + (index + 1)}
            aria-expanded={comments.steps[index] !== undefined}
            onClick={event => {
              const steps = { ...comments.steps };
              if (steps[index] === undefined) steps[index] = "";
              else if (!steps[index]) delete steps[index];
              else { event.currentTarget.closest("li")?.querySelector("textarea")?.focus(); return; }
              update({ ...comments, steps });
            }}><MessageSquarePlus/></Button>
        </li>)}
      </ol>}
    </div>
    {!collapsed && <>
      <div className="request-options plan-decisions">
        {readOnly ? <p className="px-3 py-1 text-muted-foreground">{tr("This chat is read-only. You can request changes to the plan.")}</p> :
          <button type="button" className="request-row" ref={approval} disabled={locked || revising}
            onClick={confirm}>
            <span className="request-index">1.</span>
            <span><strong>{tr("Approve")}</strong><span className="request-detail">{tr("Start implementation with this chat’s current permissions")}</span></span>
          </button>}
        <label className="request-row request-input" data-selected={revising}>
          {!readOnly && <span className="request-index">2.</span>}
          <textarea ref={feedbackField} rows={1} maxLength={3000} disabled={busy} value={comments.general}
            placeholder={tr("Describe what Pi should change…")} aria-label={tr("Request plan changes")}
            onChange={event => update({ ...comments, general: event.target.value })} />
        </label>
      </div>
      <footer>
        <span className="mr-auto">{exit}</span>
        {feedback.length > 3000 && <span role="alert" className="text-xs text-destructive">{feedback.length}/3000</span>}
        {failure}
        <Button type="button" size="lg" disabled={!canConfirm} onClick={confirm}>
          {busy && <LoaderCircle className="size-4 motion-safe:animate-spin"/>}
          {tr(revising || readOnly ? "Request changes" : "Approve & start")}
        </Button>
      </footer>
    </>}
  </section>;
}
