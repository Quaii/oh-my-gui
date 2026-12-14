import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, FilePenLine, FileText, FolderOpen, Info, Pencil, Search, Terminal, Wrench } from "lucide-react";
import { tr } from "@/lib/language";
import { changeAnswer, dialogDeadline, initialAnswers } from "@/lib/native-dialog";
import type { DialogRequest } from "@/lib/store";
import { Button } from "./ui/button";

type Props = {
  request: DialogRequest;
  anchor: HTMLDivElement | null;
  pending: boolean;
  error: string;
  respond: (response: Record<string, unknown>) => void;
};

type Decision = "once" | "remember" | "deny" | "feedback";

const operations = new Map([
  ["write", { label: "Write file", icon: FilePenLine }],
  ["edit", { label: "Edit file", icon: Pencil }],
  ["read", { label: "Read", icon: FileText }],
  ["ls", { label: "List directory", icon: FolderOpen }],
  ["find", { label: "Find files", icon: Search }],
  ["grep", { label: "Search files", icon: Search }],
  ["bash", { label: "Run command", icon: Terminal }],
  ["powershell", { label: "Run PowerShell", icon: Terminal }],
]);

function ApprovalPreview({ request }: { request: DialogRequest }) {
  if (!request.toolApproval) return request.message ?
    <p className="select-text whitespace-pre-wrap">{request.message}</p> : null;
  const operation = operations.get(request.approvalTool ?? "");
  const Icon = operation?.icon ?? Wrench;
  return <div className="request-preview">
    {request.approvalReason && <p>{tr(request.approvalReason)}</p>}
    <details open={request.expandInput || !request.approvalTarget || undefined}>
      <summary title={tr("Working directory and full input")}>
        <Icon aria-hidden/>
        <span className="min-w-0">
          <strong>{operation ? tr(operation.label) : tr("Tool input")}</strong>
          {request.approvalTarget && <code dir="ltr">{request.approvalTarget}</code>}
        </span>
        <ChevronRight className="preview-chevron" aria-hidden/>
      </summary>
      <div className="request-raw-input">
        <p>{tr("Working directory and full input")}</p>
        <pre dir="ltr">{request.message}</pre>
      </div>
    </details>
  </div>;
}

function RequestDeadline({ request }: { request: DialogRequest }) {
  const end = dialogDeadline(request);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end === null) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= end) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  if (end === null) return null;
  const seconds = Math.max(0, Math.ceil((end - now) / 1000));
  return <span role="timer" title={tr("Time remaining")}>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>;
}

export function ComposerRequest({ request, anchor, pending, error, respond }: Props) {
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [page, setPage] = useState(0);
  const questions = request.questions ?? [];
  // Show recommendations as hints. Only an explicit choice counts as an answer.
  const [answers, setAnswers] = useState(() => initialAnswers(questions, false));
  const [decision, setDecision] = useState<Decision>();
  const [feedback, setFeedback] = useState("");
  const approval = request.method === "confirm";
  const question = questions[page];
  const answer = answers[page];
  const multiple = questions.length > 1;
  const review = multiple && page === questions.length;
  const [editing, setEditing] = useState(false);
  const answered = (index: number) => !!(answers[index]?.selectedOptions.length || answers[index]?.customInput?.trim());
  const ready = approval ? !!decision && (decision !== "feedback" || !!feedback.trim()) :
    review ? answers.every((_, index) => answered(index)) : answered(page);
  const heading = approval ? !collapsed && request.toolApproval && operations.has(request.approvalTool ?? "")
    ? tr("Permission required") : request.title || tr("Permission required") :
    review ? tr("Review answers") : question?.question || tr("A question from Pi");
  const decisions: {id: Decision; label: string; detail: string}[] = [
    {id:"once", label:tr("Allow once"), detail:tr("Only this request")},
    ...(request.canRemember && request.toolApproval ? [
      {id:"remember" as const, label:tr("Allow for this chat"), detail:tr("Only identical requests until the chat closes")},
    ] : []),
    {id:"deny", label:tr("Deny"), detail:tr("Do not perform this action")},
  ];

  useEffect(() => {
    if (!anchor || collapsed) return;
    // Keep an active editor or chat draft focused when a request arrives.
    if (document.activeElement === document.body || panel.current?.contains(document.activeElement)) {
      panel.current?.focus({preventScroll:true});
    }
  }, [page, anchor, collapsed]);

  function advance() {
    setPage(editing ? questions.length : page + 1);
    setEditing(false);
  }

  function choose(label: string) {
    if (pending || !question) return;
    const next = changeAnswer(answers, page, label, !!question.multi);
    setAnswers(next);
    if (question.multi) return;
    if (multiple) advance();
    else respond({answers:next});
  }

  function submit() {
    if (!ready || pending) return;
    if (approval) {
      if (decision === "deny" || decision === "feedback") {
        respond({confirmed:false, ...(decision === "feedback" ? {feedback:feedback.trim()} : {})});
      } else {
        respond({confirmed:true, ...(decision === "remember" ? {remember:true} : {})});
      }
    } else if (multiple && !review) {
      advance();
    } else respond({answers});
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (pending || event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.repeat && (event.key === "Enter" || event.key === " ") && !(event.target instanceof HTMLTextAreaElement)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Escape" && !collapsed) {
      event.preventDefault();
      event.stopPropagation();
      setCollapsed(true);
      toggle.current?.focus({preventScroll:true});
      return;
    }
    if (collapsed || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    const typing = target instanceof HTMLTextAreaElement;
    if (typing && approval && decision !== "feedback" && event.key === "Enter") {
      event.preventDefault();
      setDecision("feedback");
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submit();
      return;
    }
    if (review || event.ctrlKey || event.metaKey || target.closest("summary,footer,.request-heading")) return;
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-request-option]"));
    const index = options.indexOf(target);
    if (typing && (target.selectionStart !== target.selectionEnd ||
      (event.key === "ArrowUp" && target.selectionStart > 0) ||
      (event.key === "ArrowDown" && target.selectionEnd < target.value.length))) return;
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && options.length) {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      options[index === -1 ? direction === 1 ? 0 : options.length - 1 :
        (index + direction + options.length) % options.length]?.focus();
    } else if (!typing && !event.repeat && /^[1-9]$/.test(event.key)) {
      const row = options[Number(event.key) - 1];
      if (!row) return;
      event.preventDefault();
      row.focus();
      if (row instanceof HTMLButtonElement) row.click();
    } else if (event.key === "Enter" && !typing && index >= 0 &&
      (question?.multi ? ready : target.getAttribute("aria-checked") === "true")) {
      event.preventDefault();
      submit();
    } else if (event.key === "Enter" && typing) {
      event.preventDefault();
      submit();
    }
  }

  // Keep the response state alive when the composer is temporarily hidden.
  if (!anchor) return null;
  const text = approval ? feedback : answer?.customInput ?? "";
  const custom = approval ? decision === "feedback" : !!text.trim();
  const counter = approval ? decisions.length + 1 : (question?.options.length ?? 0) + 1;
  const hint = approval ? "↑ ↓ to choose · Enter to confirm" :
    review ? "Select an answer to edit it" : question?.multi ? "Space to select · Enter to continue" : "↑ ↓ to move · Enter to select";
  return createPortal(
    <section ref={panel} tabIndex={-1} aria-labelledby={titleId} data-collapsed={collapsed}
      data-approval={approval} className="composer-request" onKeyDown={onKeyDown}>
      <div className="request-scroll" key={page}>
        <div className="request-heading">
          <div className="min-w-0 flex-1">
            <h3 id={titleId} aria-live="polite">
              {question?.header && <span className="request-tag" title={question.header}>{question.header}</span>}
              {heading}
            </h3>
          </div>
          <div className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground">
            <RequestDeadline request={request}/>
            {multiple && !collapsed && <>
              <Button variant="ghost" size="icon-xs" aria-label={tr("Previous question")} disabled={pending || !page} onClick={() => {setEditing(false); setPage(page-1);}}><ChevronLeft/></Button>
              <span>{review ? tr("Review") : (page+1) + " / " + questions.length}</span>
              <Button variant="ghost" size="icon-xs" aria-label={tr("Next question")} disabled={pending || review} onClick={() => {setEditing(false); setPage(page+1);}}><ChevronRight/></Button>
            </>}
            <Button ref={toggle} variant="ghost" size="icon-xs" aria-label={tr(collapsed ? "Expand" : "Collapse")}
              aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <ChevronUp/> : <ChevronDown/>}</Button>
          </div>
        </div>
        {!collapsed && approval && <ApprovalPreview request={request} />}
        {!collapsed && review && <div className="request-options">
          {questions.map((q, index) => <button key={q.id} type="button" className="request-row" disabled={pending} onClick={() => {setEditing(true); setPage(index);}}>
            <span className="request-index">{index + 1}.</span>
            <span className="min-w-0 flex-1"><span className="block text-muted-foreground">{q.question}</span>
              {[...answers[index].selectedOptions, answers[index].customInput?.trim()].filter(Boolean).join(" · ") || tr("Answer required")}</span>
            <Pencil className="size-4 shrink-0"/>
          </button>)}
        </div>}
        {!collapsed && !review && <div className="request-options" role={question?.multi ? "group" : "radiogroup"} aria-labelledby={titleId}>
          {approval ? decisions.map((item, index) =>
            <button type="button" key={item.id} className="request-row" data-request-option="" disabled={pending}
              role="radio" aria-checked={decision === item.id} onFocus={() => setDecision(item.id)} onClick={() => setDecision(item.id)}>
              <span className="request-index">{index+1}.</span>
              <span><strong>{item.label}</strong><span className="request-detail">{item.detail}</span></span>
            </button>) : question?.options.map((option, index) => {
              const selected = answer.selectedOptions.includes(option.label);
              return <button type="button" key={option.label} className="request-row" data-request-option="" disabled={pending}
                role={question.multi ? "checkbox" : "radio"} aria-checked={selected}
                onClick={() => choose(option.label)}>
                {question.multi ? <span className="request-check">{selected && <Check className="size-3"/>}</span> :
                  <span className="request-index">{index + 1}.</span>}
                <span className="min-w-0 flex-1"><strong>{option.label}</strong>
                  {index === question.recommended && <span className="request-recommended">{tr("Recommended")}</span>}
                  {option.description && <span className="request-detail">{option.description}</span>}
                  {option.preview && <span className="mt-1 block select-text whitespace-pre-wrap font-mono text-xs">{option.preview}</span>}
                </span>
              </button>;
            })}
          {(!approval || request.toolApproval) && <label className="request-row request-input" data-selected={custom}>
            {question?.multi ? <span className="request-check">{custom && <Check className="size-3"/>}</span> :
              <span className="request-index">{counter}.</span>}
            <textarea rows={1} data-request-option="" maxLength={approval ? 1000 : 8000} disabled={pending}
              aria-label={tr(approval ? "Deny with feedback" : "Your own answer")}
              placeholder={tr(approval ? "Deny and tell Pi what to do instead…" : "Your own answer…")}
              value={text}
              onFocus={() => { if (approval && feedback.trim()) setDecision("feedback"); }}
              onChange={event => {
                const value = event.currentTarget.value;
                if (approval) { setFeedback(value); setDecision("feedback"); }
                else setAnswers(old => old.map((entry,i) => i !== page ? entry : {
                  ...entry, customInput:value, selectedOptions: !question.multi && value.trim() ? [] : entry.selectedOptions,
                }));
              }}/>
          </label>}
        </div>}
      </div>
      {!collapsed && <footer>
        <span className="request-hint"><Info className="size-4 shrink-0"/>{tr(hint)}</span>
        {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
        {!approval && <Button size="lg" variant="outline" disabled={pending} onClick={() => respond({cancelled:true})}>{tr("Dismiss")}</Button>}
        <Button size="lg" disabled={!ready || pending} onClick={submit} variant={approval && (decision === "deny" || decision === "feedback") ? "destructive" : "default"}>
          {tr(pending ? "Sending…" : approval ? "Confirm" :
            review ? "Send answers" : multiple ? editing || page === questions.length-1 ? "Review" : "Next" : "Send answer")}
        </Button>
      </footer>}
    </section>, anchor);
}
