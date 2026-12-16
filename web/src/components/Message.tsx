import { localMessage, tr } from "@/lib/language";
import {Button} from "./ui/button";
import {Textarea} from "./ui/textarea";
import {Attachment,AttachmentGroup,AttachmentMedia,AttachmentContent,AttachmentTitle,AttachmentDescription} from "./ui/attachment";
import { TerminalCommand } from "@/components/ui/ai-trace";
import { activityRows, activityToolKind, coalesceAssistantBlocks, splitAssistantTurn } from "../lib/transcript";
import { Reasoning, TraceRow } from "@/components/ui/ai-trace";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Markdown } from "./Markdown";
import { TurnReport } from "./TurnReport";
import { activityToolTitle, isToolRunning, ToolCard, ToolIcon, type ToolRunView } from "./ToolCard";
import { StreamingResponse } from "@/components/ui/streaming-response";
import { GridReveal } from "@/components/ui/grid-reveal";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { Volume2, Square, Check, ChevronRight, CircleDollarSign, Copy, Pencil, SquarePen, RefreshCw, Brain, FoldVertical, NotebookText, ListChecks, Undo2 } from "lucide-react";

// Route GFM tables through the same renderer as soon as the separator
// arrives, including tables without leading or trailing pipes.
function hasTable(text: string) {
  return text.includes("|") && /^(?=[^\n]*\|)[ \t]*(?:\|[ \t]*)?:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?\r?$/m.test(text);
}

function blockText(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((c) => c && c.type === "text")
    .map((c) => c.text)
    .join("");
}

function imagesOf(content: any): any[] {
  if (!Array.isArray(content)) return [];
  return content.filter((c) => c && c.type === "image");
}

/* ------------------------------------------------------------------ */
/* message utilities                                                    */
/* ------------------------------------------------------------------ */

function ActionButton({
  label,
  onClick,
  children,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          disabled={disabled}
          onClick={onClick}
          aria-label={label}
          className="grid size-6 place-items-center rounded text-muted-foreground transition-colors t-fast hover:bg-ink-750 hover:text-fog-100 disabled:opacity-40 disabled:pointer-events-none"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  );
}

function CopyAction({ label, text, copy }: { label: string; text: string; copy: (text: string) => Promise<void> }) {
  const [done, setDone] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const reset = useRef<number | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; window.clearTimeout(reset.current); };
  }, []);
  async function onCopy() {
    if (pending.current) return;
    pending.current = true;
    window.clearTimeout(reset.current);
    setDone(false);
    try {
      await copy(text);
      if (!mounted.current) return;
      setDone(true);
      reset.current = window.setTimeout(() => setDone(false), 1200);
    } catch {
      if (mounted.current) toast.error(tr("Select the text to copy it manually."));
    } finally { pending.current = false; }
  }
  return <>
    <ActionButton label={done ? tr("Copied") : label} onClick={() => void onCopy()}>
      {done ? <Check className="size-3" /> : <Copy className="size-3" />}
    </ActionButton>
    <span role="status" className="sr-only">{done ? tr("Copied") : ""}</span>
  </>;
}

let stopReading: (() => void) | undefined;

function ReadResponse({ text }: { text: string }) {
  const [reading, setReading] = useState(false);
  const own = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => own.current?.(), [text]);
  if (!("speechSynthesis" in window)) return null;

  function toggle() {
    if (own.current) return own.current();
    const speech = window.speechSynthesis;
    const voices = speech.getVoices().filter(v => v.localService);
    const voice = voices.find(v => v.lang === navigator.language) ??
      voices.find(v => v.lang.split("-")[0] === navigator.language.split("-")[0]) ?? voices[0];
    if (!voice) {
      toast.info(tr("No local voice available. Install a system speech voice and try again."));
      return;
    }
    stopReading?.();
    const stop = () => {
      if (own.current !== stop) return;
      own.current = stopReading = undefined;
      setReading(false);
      speech.cancel();
    };
    own.current = stopReading = stop;
    setReading(true);
    let remaining = text.trim();
    const next = () => {
      if (own.current !== stop) return;
      if (!remaining) return stop();
      const cut = remaining.length <= 240 ? remaining.length : remaining.lastIndexOf(" ", 240);
      const part = remaining.slice(0, cut > 0 ? cut : 240);
      remaining = remaining.slice(part.length).trimStart();
      const utterance = new SpeechSynthesisUtterance(part);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onend = next;
      utterance.onerror = () => {
        if (own.current !== stop) return;
        stop();
        toast.error(tr("Could not read the response aloud."));
      };
      speech.speak(utterance);
    };
    next();
  }

  return <ActionButton label={tr(reading ? "Stop reading" : "Read aloud")} onClick={toggle}>
    {reading ? <Square className="size-3"/> : <Volume2 className="size-3"/>}
  </ActionButton>;
}

function ActionBar({ children, inline=false }: { children: React.ReactNode; inline?:boolean }) {
  return (
    <div className={"message-actions absolute left-0 top-full z-10 mt-1 flex items-center gap-0.5 rounded-lg bg-background/90 opacity-0 transition-opacity t-base focus-within:opacity-100 group-hover/msg:opacity-100 "+(inline?"message-actions-inline":"")}>
      {children}
    </div>
  );
}

export interface MessageActions {
  onCopy?: (text: string) => Promise<void>;
  onRegenerate?: () => void;
  onEditInComposer?: (text: string) => void;
  onEdit?: (text: string) => Promise<boolean>;
  onRestore?: () => void;
  restoreDisabled?: boolean;
}

function RestoreAction({ actions }: { actions?: MessageActions }) {
  return actions?.onRestore ? (
    <ActionButton label={tr("Go back to this message (files stay unchanged)")} onClick={actions.onRestore} disabled={actions.restoreDisabled}>
      <Undo2 className="size-3" />
    </ActionButton>
  ) : null;
}

export function UserMessage({ message, actions }: { message: any; actions?: MessageActions }) {
  const text = blockText(message.content);
  const imgs = imagesOf(message.content);
  const [editing,setEditing]=useState(false),[draft,setDraft]=useState(text),[saving,setSaving]=useState(false),[editError,setEditError]=useState("");
  const editField=useRef<HTMLTextAreaElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const [editWidth, setEditWidth] = useState(0);
  useEffect(()=>{if(editing){editField.current?.focus();editField.current?.setSelectionRange(draft.length,draft.length);}},[editing]);
  async function resend(){if(saving||!draft.trim()||!actions?.onEdit)return;setSaving(true);setEditError("");try{if(await actions.onEdit(draft))setEditing(false);else setEditError("Message could not be sent. Your edit is still here.");}catch{setEditError("Message could not be sent. Try again.");}finally{setSaving(false);}}
  return (
    <div className="user-message group/msg relative flex flex-col items-end">
      <div ref={bubble} style={editing ? { width: Math.max(224, editWidth) } : undefined} className={"user-message-surface max-w-[min(720px,92%)] rounded-xl border border-border bg-ink-800 px-4 py-2.5 "+(editing?"is-editing":"")}>
        {imgs.length > 0 && (
          <AttachmentGroup className="mb-2">{imgs.map((img,i)=><Attachment key={i} size="sm"><AttachmentMedia variant="image"><img alt={img.name||tr("Attached image")} src={'data:'+(img.mimeType||'image/png')+';base64,'+img.data}/></AttachmentMedia><AttachmentContent><AttachmentTitle>{img.name||tr("Attached image")}</AttachmentTitle><AttachmentDescription>{(img.mimeType||'image/png').split('/')[1].toUpperCase()} · {Math.max(1,Math.round((img.data?.length||0)*.75/1024))} KB</AttachmentDescription></AttachmentContent></Attachment>)}</AttachmentGroup>
        )}
        {editing ? <>
          <Textarea ref={editField} aria-label={tr("Edit message")} value={draft} rows={1} disabled={saving}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setEditing(false);
              }
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void resend();
              }
            }} className="inline-message-edit chat-text" />
          {editError && <p role="alert" className="mt-2 text-xs text-destructive">{localMessage(editError)}</p>}
          <div className="message-edit-actions">
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setEditing(false)}>{tr("Cancel")}</Button>
            <Button size="sm" disabled={saving || !draft.trim()} onClick={() => void resend()}>{saving ? tr("Sending…") : tr("Send")}</Button>
          </div>
        </> : text && <div className="chat-text whitespace-pre-wrap break-words text-[15px] leading-[1.65] text-fog-100">{text}</div>}
      </div>
      {text && !editing && (
        <ActionBar>
          {actions?.onCopy && <CopyAction label={tr("Copy message")} text={text} copy={actions.onCopy}/>}
          <RestoreAction actions={actions} />
          {actions?.onEditInComposer && (
            <ActionButton label={tr("Edit in composer")} onClick={() => actions.onEditInComposer?.(text)}>
              <SquarePen className="size-3" />
            </ActionButton>
          )}
          {actions?.onEdit && (
            <ActionButton label={tr("Edit in place")} onClick={() => {setEditWidth(bubble.current?.getBoundingClientRect().width ?? 0);setDraft(text);setEditError("");setEditing(true);}}>
              <Pencil className="size-3" />
            </ActionButton>
          )}
        </ActionBar>
      )}
    </div>
  );
}

export interface AssistantViewProps {
  message: any;
  tools: Record<string, ToolRunView>;
  results: Record<string, any>;
  streaming?: boolean;
  running?: boolean;
  compact?: boolean;
  actions?: MessageActions;
}

function activityRun(block: any, tools: AssistantViewProps["tools"], results: AssistantViewProps["results"]): ToolRunView {
  const { id, name } = block;
  return tools[id] ?? {
    id, name, args: parseArgs(block.arguments), result: results[id]?.result,
    isError: results[id]?.isError, endedAt: results[id] ? 1 : undefined,
  };
}

function Failure({ error, retry }: { error: string; retry?: () => void }) {
  const local = /spawn(?:Sync)? .*ENOENT|command not found|executable not found/i.test(error);
  const quota = /insufficient[_ ](?:quota|credits)|quota exhausted|billing limit|payment required|\b402\b/i.test(error);
  const auth = /\b401\b|unauthenticated|invalid[_ ]api[_ ]key|token expired|expired token/i.test(error);
  const denied = /\b403\b|forbidden/i.test(error);
  const limited = /\b429\b|rate[_ ]limit|too many requests/i.test(error);
  const reason = local ? "A local tool could not start. Check the executable and working directory."
    : quota ? "The provider reported insufficient credits. Check billing or choose another model."
    : auth ? "The provider rejected your credentials. Reconnect your account or check the API key."
    : denied ? "The provider denied access. Check the account and model permissions."
    : limited ? "The provider is rate limiting requests. Wait before retrying or choose another model."
    : "The request stopped before completion.";
  return <div role="alert" className="workspace-floating-surface space-y-2 rounded-xl p-3 text-[13px]">
    <p className="text-destructive">{tr(reason)}</p>
    <details><summary className="cursor-pointer text-muted-foreground">{tr("Error details")}</summary>
      <pre className="mt-2 max-h-40 select-text overflow-auto whitespace-pre-wrap break-words text-xs">{error}</pre>
    </details>
    <div className="flex flex-wrap gap-2">
      {(local || auth || denied || quota) && <Button size="xs" variant="outline" onClick={() =>
        window.dispatchEvent(new CustomEvent("omp:failure-settings",{detail:local ? "runtime" : "providers"}))}>
        {tr(local ? "Installation" : "Providers")}
      </Button>}
      {!local && <Button size="xs" variant="outline" onClick={() => window.dispatchEvent(new Event("omp:pick-model"))}>{tr("Choose a model")}</Button>}
      {retry && <Button size="xs" variant="outline" onClick={retry}>{tr("Retry message")}</Button>}
    </div>
  </div>;
}

export function AssistantMessage({ message, tools, results, streaming, running, actions, compact }: AssistantViewProps) {
  const content=coalesceAssistantBlocks(message.content);
  const usage = message.usage;
  const plain = content
    .filter((b) => b?.type === "text")
    .map((b) => b.text ?? "")
    .join("\n\n");

  return (
    <div className={`assistant-message group/msg relative ${compact ? "turn-activity-message" : "assistant-reply"}`}>
      {content.map((block, i) => {
        if (!block) return null;
        if (block.type === "thinking") return <Reasoning key={i} text={block.thinking} running={!!streaming && i===content.length-1} compact={compact} />;
        if (block.type === "redactedThinking")
          return (
            <div key={i} className="text-[12px] text-muted-foreground">
              {tr("[redacted thinking]")}
            </div>
          );
        if (block.type === "text") {
          const text = block.text ?? "";
          if (!text) return null;
          if (hasTable(text)) return <Markdown key={i} text={text} className="chat-text text-[15px] text-fog-100" />;
          return (
            <StreamingResponse
              key={i}
              text={text}
              status={streaming ? "streaming" : "done"}
              actions={false}
              className="chat-text text-[15px] leading-[1.72]"
            />
          );
        }
        if (block.type === "toolCall") {
          return <ToolCard key={block.id ?? i} run={activityRun(block, tools, results)}
            compact={compact} pending={compact ? running : undefined} />;
        }
        if (block.type === "image") {
          return (
            <GridReveal
              key={i}
              src={`data:${block.mimeType || "image/png"};base64,${block.data}`}
              alt={tr("assistant image")}
              aspect={16 / 10}
              className="max-h-80 w-full max-w-lg"
            />
          );
        }
        return null;
      })}

      {message.stopReason === "error" && message.errorMessage && (
        <Failure error={String(message.errorMessage)} retry={!compact && !running && !actions?.restoreDisabled ? actions?.onRegenerate : undefined}/>
      )}

      {!compact && !streaming && plain.trim() && !content.some(b=>b.type==="toolCall") && (
        <ActionBar inline>
          {plain && actions?.onCopy && <CopyAction label={tr("Copy response")} text={plain} copy={actions.onCopy}/>}
          <ReadResponse text={plain}/>
          <RestoreAction actions={actions} />
          {actions?.onRegenerate && (
            <ActionButton label={tr("Regenerate response")} onClick={actions.onRegenerate}>
              <RefreshCw className="size-3" />
            </ActionButton>
          )}
          {usage?.cost?.total > 0 && (
            <span className="message-usage inline-flex items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground">
              <CircleDollarSign aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="sr-only">{tr("Cost in US dollars")} </span>
              {usage.cost.total.toFixed(4)}
            </span>
          )}
        </ActionBar>
      )}
    </div>
  );
}

export function activitySummary(activity: any[], tools: AssistantViewProps["tools"], results: AssistantViewProps["results"]) {
  const calls = new Map<string, any>();
  let notes = 0;
  for (const message of activity) {
    if (message.role !== "assistant") {
      notes++;
      continue;
    }
    for (const block of message.content) {
      if (block.type === "toolCall") calls.set(block.id ?? `call-${calls.size}`, block);
    }
  }
  const counts = { change: 0, command: 0, search: 0, inspect: 0, other: 0 };
  let failures = 0;
  for (const call of calls.values()) {
    if (tools[call.id]?.isError || results[call.id]?.isError) failures++;
    counts[activityToolKind(call.name)]++;
  }
  const countLabel = (count: number, word: string, plural = word + "s") =>
    count ? `${count} ${tr(count === 1 ? word : plural)}` : "";
  const steps = calls.size + notes;
  const details = [
    countLabel(counts.change, "edit"), countLabel(counts.command, "command"),
    countLabel(counts.search, "web search", "web searches"), countLabel(counts.inspect, "workspace check"),
    countLabel(counts.other, "tool call"), countLabel(notes, "note"),
  ].filter(Boolean).join(" · ");
  return { details, failures, steps, current: [...calls.values()].findLast(call => {
    const tool = tools[call.id];
    return tool && isToolRunning(tool);
  }) };
}

type ActivityProps = Pick<AssistantViewProps, "tools" | "results" | "running" | "streaming"> & { activity: any[] };

// Mounted only when the reader opens a group. Long runs can have hundreds of tool results.
function StepDetails({ activity, tools, results, running, streaming }: ActivityProps) {
  const [offset, setOffset] = useState(() => Math.max(0, activity.length - 24));
  return <div className="turn-step-details">
    {offset > 0 && <Button variant="ghost" size="xs" onClick={() => setOffset(Math.max(0, offset - 24))}>
      {tr("Show earlier activity")}
    </Button>}
    {activity.slice(offset).map((message, index) =>
      <AssistantMessage key={index + offset} message={message} tools={tools} results={results}
        compact running={running} streaming={!!streaming && index + offset === activity.length - 1} />)}
  </div>;
}

function StepGroup(props: ActivityProps) {
  const { activity, tools, results, running, streaming } = props;
  const calls = activity.map(message => message.content[0]).filter(block => block.type === "toolCall");
  if (!calls.length) {
    return <Reasoning compact running={!!streaming}
      text={activity.map(message => message.content[0].thinking).join("\n\n")} />;
  }
  const current = running && calls.findLast(block => isToolRunning(activityRun(block, tools, results)));
  const last = current || calls.at(-1);
  const title = activityToolTitle(activityRun(last, tools, results), !!current);
  const counts = calls.length > 1 ? activitySummary(activity, tools, results).details : "";
  const label = counts && current ? title + " · " + counts : counts || title;
  return <div data-activity={activityToolKind(last.name)}>
    <TraceRow compact title={label} running={!!current} icon={<ToolIcon name={last.name} />}>
      <StepDetails {...props} />
    </TraceRow>
  </div>;
}

export function ActivityList({ activity, tools, results, running, streaming, follow }: ActivityProps & { follow?: { current: boolean } }) {
  const rows = activityRows(activity, id => !!(tools[id]?.isError || results[id]?.isError));
  const [initialStart, setStart] = useState(() => Math.max(0, rows.length - 24));
  const start = Math.min(initialStart, Math.max(0, rows.length - 24));
  useLayoutEffect(() => {
    // Page by visible groups, never split a run of tools at a message boundary.
    if (follow?.current && rows.length - start > 48) setStart(rows.length - 24);
  }, [follow, rows.length, start]);
  return (
    <div className="turn-activity-list">
      {start > 0 && <Button className="justify-self-start" variant="ghost" size="xs"
        onClick={() => setStart(Math.max(0, start - 24))}>{tr("Show earlier activity")}</Button>}
      {rows.slice(start).map(({ key, kind, messages: items, lastIndex }) => {
        if (kind === "notes") return (
          <TraceRow key={key} title={items.length > 1 ? items.length + " " + tr("notes") : /incomplete todo|unfinished/i.test(noteText(items[0])) ? tr("Task reminder") : tr("Note")} icon={<NotebookText className="size-3.5" />} compact>
            <div className="space-y-2">{items.map((note, index) => <Markdown key={index} text={noteText(note)} />)}</div>
          </TraceRow>
        );
        const live = !!streaming && lastIndex === activity.length - 1 && key === rows.at(-1)?.key;
        if (kind === "steps" && items.length > 1) return (
          <StepGroup key={key} activity={items} tools={tools} results={results} running={running} streaming={live} />
        );
        return <AssistantMessage key={key} message={items[0]} tools={tools} results={results} compact
          running={running} streaming={live} />;
      })}
    </div>
  );
}

function LiveActivity(props: ActivityProps) {
  const view = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const node = view.current;
    if (!node) return;
    const sync = () => { if (follow.current) node.scrollTop = node.scrollHeight; };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node.firstElementChild!);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div className="turn-live-activity" ref={view}
    onClickCapture={event => {
      if ((event.target as Element).closest("button")) follow.current = false;
    }}
    onScroll={event => {
      const node = event.currentTarget;
      follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 28;
    }}>
    <ActivityList {...props} running follow={follow} />
  </div>;
}

function ActivityTime({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.floor((now - start) / 1000);
  if (seconds < 3) return null;
  return <span className="shrink-0 tabular-nums">{seconds >= 60 ? Math.floor(seconds/60) + "m " : ""}{seconds % 60}s</span>;
}

export function AssistantTurn({ message, ...props }: AssistantViewProps) {
  const messages = message.turnMessages ?? [message];
  const active = !!(props.running || props.streaming);
  const { activity, reply } = splitAssistantTurn(messages);
  const thinking = active && !reply;
  const [open, setOpen] = useState(false);
  const summary = activitySummary(activity, props.tools, props.results);
  const { failures, current, steps } = summary;
  const currentRun = thinking && current ? props.tools[current.id] : undefined;
  const details = open ? "" : currentRun ? activityToolTitle(currentRun, true)
    : steps > 4 ? steps + " " + tr("steps") : summary.details;

  return (
    <div className="assistant-turn">
      {thinking && !activity.length && <div role="status" className="turn-activity-trigger">
        <Brain className="size-3.5 shrink-0" /><span className="shimmer motion-reduce:shimmer-none">{tr("Thinking")}</span>
      </div>}
      {activity.length > 0 && (
        <Collapsible open={open} onOpenChange={setOpen} className="turn-activity">
          <CollapsibleTrigger className="turn-activity-trigger" title={summary.details || undefined}>
            {thinking ? <Brain className="size-3.5 shrink-0" /> : <ListChecks className="size-3.5 shrink-0" />}
            <span className={thinking ? "shrink-0 shimmer motion-reduce:shimmer-none" : "shrink-0"} aria-live="polite">{tr(thinking ? "Thinking" : "Agent activity")}</span>
            {details && <span className="turn-activity-summary">{details}</span>}
            {thinking && Number.isFinite(activity[0]?.timestamp) && <ActivityTime start={activity[0].timestamp}/>}
            {failures>0 && <span className="shrink-0 text-destructive">{failures} {failures===1?tr("failed call"):tr("failed calls")}</span>}
            <ChevronRight className="turn-activity-chevron size-3.5 shrink-0" />
          </CollapsibleTrigger>
          <CollapsibleContent className="turn-activity-content">
            {active ? <LiveActivity activity={activity} tools={props.tools} results={props.results}
              streaming={!!props.streaming && !reply} /> :
              <ActivityList activity={activity} tools={props.tools} results={props.results} />}
          </CollapsibleContent>
        </Collapsible>
      )}
      {reply && <AssistantMessage message={reply} {...props} />}
    </div>
  );
}

export function parseArgs(args: any): any {
  if (!args) return {};
  if (typeof args === "object") return args;
  try {
    return JSON.parse(args);
  } catch {
    return { raw: String(args) };
  }
}

export function summaryText(message: any): string {
  return blockText(message.content).trim() || (typeof message.summary === "string" ? message.summary.trim() : "");
}

export function SummaryContent({ text }: { text: string }) {
  return <Markdown className="chat-text min-w-0 px-2 py-1 text-[13px] [overflow-wrap:anywhere]" text={text} />;
}

export function SummaryCard({ kind, text }: { kind: string; text: string }) {
  const icon = <FoldVertical className="size-4 shrink-0" />;
  if (!text) return <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground">
    {icon}{tr(kind === "Compaction summary" ? "Context compacted" : "Branch summarized")}
  </div>;
  return <TurnReport className="transcript-summary" label={tr(kind)} icon={icon}>
    <SummaryContent text={text} />
  </TurnReport>;
}

export function ShellCard({message}:{message:any}){return <TerminalCommand command={message.command || "Shell command"} output={message.output ?? message.stdout ?? ""} running={false} exitCode={message.exitCode} isError={!!message.exitCode}/>;}

function noteText(message: any) {
  return (blockText(message.content) || message.text || "").replace(/<\/?system-reminder>/gi, "").trim();
}

export function NoteLine({ message }: { message: any }) {
  const text = noteText(message);
  if (!text) return null;
  if(["developer","custom","hookMessage"].includes(message.role))return <TraceRow title={/incomplete todo|unfinished/i.test(text)?tr("Task reminder"):tr("System note")} icon={<NotebookText className="size-3.5"/>}><Markdown text={text}/></TraceRow>;
  return (
    <div className="border-l-2 border-ink-600 pl-3 text-[12.5px] leading-relaxed text-fog-400">
      <Markdown text={text} />
    </div>
  );
}

export function buildResultMap(messages: any[]) {
  const map: Record<string, { result: any; details?: any; isError: boolean }> = {};
  for (const m of messages) {
    if (m?.role === "toolResult") {
      const id = m.toolCallId ?? m.tool_use_id ?? m.id;
      if (id) map[id] = { result: m, details: m.details, isError: !!m.isError };
    }
  }
  return map;
}

export function MessageRow({
  message,
  tools,
  results,
  actions,
  streaming,
  running,
}: {
  message: any;
  streaming?: boolean;
  running?: boolean;
  tools: Record<string, ToolRunView>;
  results: Record<string, any>;
  actions?: MessageActions;
}) {
  const role = message.role;
  switch (role) {
    case "user":
      return <UserMessage message={message} actions={actions} />;
    case "assistant":
    case "turnActivity":
      return <AssistantTurn message={message} tools={tools} results={results} actions={actions} streaming={streaming} running={running}/>;
    case "toolResult":
      return null;
    case "bashExecution":
    case "pythonExecution":
      return <ShellCard message={message} />;
    case "compactionSummary":
      return <SummaryCard kind="Compaction summary" text={summaryText(message)} />;
    case "branchSummary":
      return <SummaryCard kind="Branch summary" text={summaryText(message)} />;
    case "custom":
    case "hookMessage":
    case "developer":
      return <NoteLine message={message} />;
    default:
      return <NoteLine message={message} />;
  }
}
