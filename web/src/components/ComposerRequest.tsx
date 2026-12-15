import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, FilePenLine, FileText, FolderOpen, Info, Pencil, Search, Terminal, Wrench } from "lucide-react";
import { tr } from "@/lib/language";
import { changeAnswer, dialogDeadline, type NativeAnswer } from "@/lib/native-dialog";
import { restoreRequestDraft, saveRequestDraft, type Evidence } from "@/lib/request-drafts";
import { Paperclip, X } from "lucide-react";
import { readDocument, textFileTypes } from "./ComposerContext";
import { readImage } from "./ComposerAttachments";
import type { DialogRequest } from "@/lib/store";
import { Button } from "./ui/button";

type Props = {
  sessionId?: string;
  persistent: boolean;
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

// Preview only text already supplied by the tool. Reading the destination would
// itself require a permission decision. The complete input stays available.
function ChangePreview({ request }: { request: DialogRequest }) {
  const { approvalCwd, approvalTool, message } = request;
  if (!approvalCwd || !message?.startsWith(approvalCwd + "\n\n") || message.length > 512000 ||
      (approvalTool !== "edit" && approvalTool !== "write")) return null;
  const lines: string[] = [];
  try {
    const args = JSON.parse(message.slice(approvalCwd.length + 2));
    if (approvalTool === "write" && typeof args.content === "string") {
      lines.push(args.content || tr("Empty file"));
    } else {
      const edits = args.edits ?? args.replacements ?? [args];
      if (!Array.isArray(edits)) return null;
      for (const change of edits.slice(0, 3)) {
        const before = change.oldText ?? change.oldString;
        const after = change.newText ?? change.newString;
        if (typeof before !== "string" || typeof after !== "string") return null;
        lines.push("- " + before.replaceAll("\n", "\n- "), "+ " + after.replaceAll("\n", "\n+ "));
      }
      if (edits.length > 3) lines.push("…");
    }
  } catch { return null; }
  const preview = lines.join("\n");
  return <details>
    <summary><ChevronRight className="preview-chevron" aria-hidden/>{tr("Proposed content")}</summary>
    <pre className="max-h-44 overflow-auto" dir="ltr">{preview.slice(0, 3000)}{preview.length > 3000 && "…"}</pre>
  </details>;
}

function ApprovalPreview({ request }: { request: DialogRequest }) {
  if (!request.toolApproval) return request.message ?
    <p className="select-text whitespace-pre-wrap">{request.message}</p> : null;
  const operation = operations.get(request.approvalTool ?? "");
  const Icon = operation?.icon ?? Wrench;
  return <div className="request-preview">
    {request.approvalReason && <p>{tr(request.approvalReason)}</p>}
    {request.approvalCwd && <p className="select-text text-xs text-muted-foreground">
      {tr("Working directory")} · <bdi dir="ltr">{request.approvalCwd}</bdi>
    </p>}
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
    <ChangePreview request={request}/>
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

function evidenceLabel(item: Evidence) {
  if ("missing" in item) return tr("Reattach or remove this file before sending.");
  if ("image" in item) return item.image.name || tr("Image");
  return item.label;
}

function evidenceBytes(item: Evidence) {
  if ("missing" in item) return 0;
  return "image" in item ? item.image.size ?? 0 : new TextEncoder().encode(item.text).length;
}

export function ComposerRequest({ request, sessionId, persistent, anchor, pending, error, respond }: Props) {
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [draft] = useState(() => restoreRequestDraft(request, sessionId, persistent));
  const [page, setPage] = useState(draft.page);
  const questions = request.questions ?? [];
  const [answers, setAnswers] = useState(draft.answers);
  const [evidence, setEvidence] = useState(draft.evidence);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [decision, setDecision] = useState<Decision>();
  const [feedback, setFeedback] = useState(draft.feedback);
  const approval = request.method === "confirm";
  const question = questions[page];
  const answer = answers[page];
  const multiple = questions.length > 1;
  const review = multiple && page === questions.length;
  const [editing, setEditing] = useState(draft.editing);
  useLayoutEffect(() => {
    saveRequestDraft(request, sessionId, persistent, { answers, page, feedback, editing, evidence });
  }, [request, sessionId, persistent, answers, page, feedback, editing, evidence]);
  const answered = (index: number) => !(evidence[index] && "missing" in evidence[index]) &&
    !!(answers[index]?.selectedOptions.length || answers[index]?.customInput?.trim());
  const answeredCount = answers.filter((_, i) => answered(i)).length;
  const ready = approval ? !!decision && (decision !== "feedback" || !!feedback.trim()) :
    !reading && (review ? answeredCount === questions.length : answered(page));
  const heading = approval ? !collapsed && request.toolApproval && operations.has(request.approvalTool ?? "")
    ? tr("Permission required") : request.title || tr("Permission required") :
    review ? tr("Review answers") : question?.question || tr("A question from Pi");
  const decisions: {id: Decision; label: string; detail: string}[] = [
    {id:"once", label:tr("Allow once"), detail:tr("Only this request")},
    ...(request.canRemember && request.toolApproval ? [
      {id:"remember" as const, label:tr("Allow for this chat"), detail:tr("Identical calls only, until the mode changes or the session ends")},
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

  async function attach(file?: File) {
    if (!file || reading || !question || !request.acceptsEvidence) return;
    setFileError("");
    setReading(true);
    try {
      const current = Object.entries(evidence).reduce((sum, [i, item]) =>
        Number(i) === page ? sum : sum + evidenceBytes(item), 0);
      if (current + file.size > 4 * 1024 * 1024) throw Error(tr("Question attachments can total up to 4 MB."));
      if (file.name.length > 255) throw Error(tr("Choose a shorter file name."));
      const image = file.type.startsWith("image/");
      if (image && (request.acceptsEvidence !== "image" || !["image/jpeg","image/png","image/webp"].includes(file.type))) {
        throw Error(tr("This image type is unavailable for this question."));
      }
      const item: Evidence = image ? { image: await readImage(file) } : await readDocument(file);
      setEvidence(previous => ({ ...previous, [page]: item }));
    } catch (reason) {
      setFileError(reason instanceof Error ? reason.message : tr("Couldn’t read this file."));
    } finally { setReading(false); }
  }

  function sendAnswers(replies: NativeAnswer[]) {
    if (reading || Object.values(evidence).some(item => "missing" in item)) return;
    respond({ answers: replies.map((reply, i) => {
      const item = evidence[i];
      if (!item) return reply;
      return { ...reply, evidence: "image" in item
        ? { data: item.image.data, mimeType: item.image.mimeType, label: evidenceLabel(item) } : item };
    }) });
  }

  function choose(label: string) {
    if (pending || reading || !question) return;
    const next = changeAnswer(answers, page, label, !!question.multi);
    setAnswers(next);
    if (question.multi) return;
    if (multiple) advance();
    else if (!evidence[page]) sendAnswers(next);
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
    } else sendAnswers(answers);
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
      const next = index === -1 ? direction === 1 ? 0 : options.length - 1 :
        (index + direction + options.length) % options.length;
      options[next]?.focus();
      if (approval) setDecision(decisions[next]?.id ?? "feedback");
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
              <button type="button" className="rounded px-1 hover:bg-muted" disabled={pending || review}
                aria-label={tr("Review answers")} title={tr("Review answers")}
                onClick={() => { setEditing(false); setPage(questions.length); }}>
                {review ? tr("Review") : (page+1) + " / " + questions.length}
              </button>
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
            {evidence[index] && <span className="max-w-1/3 truncate text-xs">{evidenceLabel(evidence[index])}</span>}
            {answered(index) && <Check className="size-4 shrink-0 text-primary" aria-label={tr("Answered")}/>}
            <Pencil className="size-4 shrink-0"/>
          </button>)}
        </div>}
        {!collapsed && !review && <div className="request-options" role={question?.multi ? "group" : "radiogroup"} aria-labelledby={titleId}>
          {approval ? decisions.map((item, index) =>
            <button type="button" key={item.id} className="request-row" data-request-option="" disabled={pending}
              role="radio" aria-checked={decision === item.id} onClick={() => setDecision(item.id)}>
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
        {!collapsed && question && evidence[page] && <details className="px-2 text-xs">
          <summary className="cursor-pointer break-all"><Paperclip className="me-1 inline size-3.5"/>{evidenceLabel(evidence[page])}</summary>
          {"image" in evidence[page] && <img className="my-2 max-h-40 rounded-lg" alt={evidenceLabel(evidence[page])}
            src={"data:" + evidence[page].image.mimeType + ";base64," + evidence[page].image.data}/>}
          {"text" in evidence[page] && <pre className="my-2 max-h-40 select-text overflow-auto whitespace-pre-wrap">{evidence[page].text}</pre>}
          <Button size="xs" variant="ghost" disabled={reading || pending} onClick={() => {
            setFileError("");
            setEvidence(previous => { const next = { ...previous }; delete next[page]; return next; });
          }}><X/>{tr("Remove")}</Button>
        </details>}
        {!collapsed && fileError && <p className="text-xs text-destructive" role="alert">{fileError}</p>}
      </div>
      {!collapsed && <footer>
        <span className="request-hint"><Info className="size-4 shrink-0"/>
          {multiple ? answeredCount + " / " + questions.length + " " + tr("answered") : tr(hint)}</span>
        {question && request.acceptsEvidence && <>
          <input ref={fileInput} hidden type="file" accept={textFileTypes + (request.acceptsEvidence === "image" ? ",image/jpeg,image/png,image/webp" : "")}
            onChange={event => { void attach(event.target.files?.[0]); event.target.value = ""; }}/>
          <Button size="icon-sm" variant="ghost" disabled={pending || reading}
            title={tr("Attach evidence before selecting an answer")} aria-label={tr("Attach evidence before selecting an answer")}
            onClick={() => fileInput.current?.click()}><Paperclip/></Button>
        </>}
        {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
        {!approval && <Button size="lg" variant="outline" disabled={pending} onClick={() => respond({cancelled:true})}>{tr("Dismiss")}</Button>}
        <Button size="lg" disabled={!ready || pending} onClick={submit} variant={approval && (decision === "deny" || decision === "feedback") ? "destructive" : "default"}>
          {tr(pending ? "Sending…" : approval ? decision === "once" ? "Allow once" :
            decision === "remember" ? "Allow for this chat" : decision ? "Deny" : "Confirm" :
            review ? "Send answers" : multiple ? editing || page === questions.length-1 ? "Review" : "Next" : "Send answer")}
        </Button>
      </footer>}
    </section>, anchor);
}
