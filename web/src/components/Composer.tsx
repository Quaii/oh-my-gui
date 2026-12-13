import { localMessage, tr } from "@/lib/language";
import { draftImagesFor, rememberImages } from "../lib/use-composer-queue";
import { PermissionControl } from "./PermissionControl";

import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import { ContextUsage } from "./ContextUsage";
import { Attachment, AttachmentContent, AttachmentTitle, AttachmentDescription, AttachmentMedia, AttachmentActions, AttachmentAction } from "@/components/ui/attachment";
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { PromptBox } from "@/components/ui/prompt-box";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import type { ChatState } from "../lib/store";
import { Brain, ChevronDown, ListPlus, Paperclip, Search, X } from "lucide-react";
import type { DraftImage } from "../lib/composer-queue";
import type { ComposerQueue } from "../lib/use-composer-queue";
import { QueuedMessages } from "./QueuedMessages";
import { ChatModelPicker, type ChatModelOption } from "./ChatModelPicker";

type SessionTask = { id: number; subject: string; status: "pending" | "in_progress" | "completed" };

function SessionTasks({ tasks }: { tasks: SessionTask[] }) {
  const completed = tasks.filter(task => task.status === "completed").length;
  const active = tasks.find(task => task.status === "in_progress");
  return (
    <details className="composer-queue px-3 py-1 text-xs text-muted-foreground">
      <summary className="cursor-pointer truncate py-1 hover:text-foreground">
        {tr("Tasks ·")} {completed} {tr("of")} {tasks.length} {tr("complete")}{active && " · " + active.subject}
      </summary>
      <ul className="max-h-[min(20dvh,10rem)] space-y-1 overflow-y-auto py-1">
        {tasks.map(task => <li key={task.id} className="flex items-start gap-2">
          <span className="w-16 shrink-0">{task.status === "completed" ? tr("Done") : task.status === "in_progress" ? tr("Working") : tr("Pending")}</span>
          <span className="min-w-0 text-foreground [overflow-wrap:anywhere]">{task.subject}</span>
        </li>)}
      </ul>
    </details>
  );
}

export interface ComposerProps {
  chat: ChatState;
  stats?: any;
  commands: any[];
  models: ChatModelOption[];
  hiddenModels: string[];
  onModelVisibilityChange: (hidden: string[]) => void;
  thinkingLevels: string[];
  onSend: (text: string, images: any[]) => Promise<boolean>;
  onAbort: () => void;
  queue: ComposerQueue;
  onModelChange: (provider: string, id: string) => void;
  onThinkingChange: (level: string) => void;
  onSlash: (name: string) => void;
  /** Text pushed in from "edit and resend"; n increments to force a reset. */
  seed?: { text: string; n: number } | null;
  onSeedConsumed?: () => void;
}



const MAX_IMAGES = 6;
const MAX_BYTES = 8 * 1024 * 1024;
const DRAFT_PREFIX = "ompfe.draft.";

function draftKey(key: string | null | undefined) {
  return key ? DRAFT_PREFIX + key : null;
}

export function Composer(props: ComposerProps) {
  const { chat, commands, models, thinkingLevels, onSend, onAbort, queue } = props;
  const [submitting,setSubmitting]=useState(false);
  const [permissionsPending,setPermissionsPending]=useState(false);
  const [draftText, setDraftText] = useState("");
  const [draftImages, setDraftImages] = useState<DraftImage[]>(() => draftImagesFor(draftKey(chat.state?.sessionId ? "session:" + chat.state.sessionId : chat.key) ?? ""));
  const editId = queue.editing?.id;
  const text = queue.editing?.text ?? draftText;
  const images = queue.editing?.images ?? draftImages;
  function setText(next: SetStateAction<string>) {
    if (!editId) setDraftText(next);
    else queue.updateEdit(editId, item => ({ ...item, text: typeof next === "function" ? next(item.text) : next }));
  }
  function setImages(next: SetStateAction<DraftImage[]>) {
    if (!editId) setDraftImages(next);
    else queue.updateEdit(editId, item => ({ ...item, images: typeof next === "function" ? next(item.images) : next }));
  }
  const [notice, setNotice] = useState<string | null>(null);
  const [extensionBackup, setExtensionBackup] = useState<string | null>(null);
  const editorEvent = useRef<string | null>(null);
  const [palette, setPalette] = useState<{ open: boolean; index: number }>({ open: false, index: 0 });
  const [thinkOpen, setThinkOpen] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<number | null>(null);
  const latestDraft = useRef(draftText);
  latestDraft.current = draftText;

  const st = chat.state;
  const running = !!st?.isStreaming || chat.running;
  const model = st?.model;
  const key = draftKey(chat.state?.sessionId ? "session:" + chat.state.sessionId : chat.key);
  const legacyKey = draftKey(chat.key);
  useEffect(() => { if (key) rememberImages(key, draftImages); }, [draftImages, key]);

  /* ---- per-thread draft persistence (spec §2.3 / §6.2) ---- */
  useEffect(() => {
    if (!key) return;
    try {
      const saved = localStorage.getItem(key) ?? (legacyKey && localStorage.getItem(legacyKey)) ?? "";
      latestDraft.current = saved;
      setDraftText(saved);
      if (legacyKey && key !== legacyKey && saved && !localStorage.getItem(key)) {
        localStorage.setItem(key, saved);
        localStorage.removeItem(legacyKey);
      }
    } catch {
      setDraftText("");
    }
    setExtensionBackup(null);
    setPalette({ open: false, index: 0 });
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      try {
        if (latestDraft.current) localStorage.setItem(key, latestDraft.current);
        else localStorage.removeItem(key);
      } catch {}
    };
  }, [key]);

  useEffect(() => {
    if (!key) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      try {
        if (draftText) localStorage.setItem(key, draftText);
        else localStorage.removeItem(key);
      } catch {}
    }, 400);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [draftText, key]);

  useEffect(() => {
    if (editId) taRef.current?.focus();
  }, [editId]);

  useEffect(() => {
    if (!props.seed) return;
    setDraftText(props.seed.text);
    props.onSeedConsumed?.();
    requestAnimationFrame(() => taRef.current?.focus());
  }, [props.seed?.n]);

  useEffect(() => {
    const update = chat.editorUpdate;
    if (!update || editorEvent.current === `${chat.key}:${update.id}`) return;
    editorEvent.current = `${chat.key}:${update.id}`;
    setExtensionBackup(draftText);
    setDraftText(update.text);
    requestAnimationFrame(() => taRef.current?.focus());
  }, [chat.editorUpdate, chat.key, draftText]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const slashMatches = useMemo(() => {
    if (editId || !text.startsWith("/")) return [];
    const q = text.slice(1).toLowerCase();
    return commands
      .filter((c) => c.name.toLowerCase().includes(q) || (c.aliases ?? []).some((a: string) => a.includes(q)))
      .slice(0, 12);
  }, [text, commands, editId]);

  useEffect(() => {
    setPalette((p) => ({ ...p, open: text.startsWith("/") && slashMatches.length > 0, index: 0 }));
  }, [text, editId]);

  const submit = useCallback(
    (value?: string) => {
      const prompt = (value ?? text).trim();
      if (!prompt && images.length === 0) return;
      if (submitting || permissionsPending || !chat.loaded || !st?.sessionId) return;
      if (editId) {
        queue.finishEdit(true);
        return;
      }
      if (running || queue.items.length) {
        if (!queue.add(prompt, images)) return;
      } else {
        setSubmitting(true);
        // The parent keeps failed submissions with their original chat even if this editor unmounts.
        void onSend(prompt, images).then(ok => {
          if (ok) setExtensionBackup(null);
        }).finally(() => setSubmitting(false));
      }
      latestDraft.current = "";
      if (key) rememberImages(key, []);
      setDraftText("");
      setDraftImages([]);
      setPalette({ open: false, index: 0 });
      if (key) {
        try {
          localStorage.removeItem(key);
        } catch {}
      }
    },
    [text, images, onSend, key, running, submitting, permissionsPending, editId, queue, chat.loaded, st?.sessionId]
  );

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // never swallow IME composition keys
    if (e.nativeEvent.isComposing) return;
    if (editId && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      queue.finishEdit(false);
      return;
    }
    if ((running || editId) && !palette.open && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) submit();
      return;
    }
    if (!palette.open) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setPalette((p) => ({ ...p, index: (p.index + 1) % slashMatches.length }));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setPalette((p) => ({ ...p, index: (p.index - 1 + slashMatches.length) % slashMatches.length }));
      return;
    }
    if (e.key === "Tab" || e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const cmd = slashMatches[palette.index];
      if (cmd) {
        setText(`/${cmd.name} `);
        setPalette({ open: false, index: 0 });
        taRef.current?.focus();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setPalette({ open: false, index: 0 });
    }
  }

  async function attach(files: FileList | null) {
    if (!files) return;
    const next: any[] = [];
    for (const f of Array.from(files)) {
      if (images.length + next.length >= MAX_IMAGES) {
        setNotice(`up to ${MAX_IMAGES} images per message`);
        break;
      }
      if (!f.type.startsWith("image/")) {
        setNotice(`${f.name}: only images can be attached`);
        continue;
      }
      if (f.size > MAX_BYTES) {
        setNotice(`${f.name}: over ${MAX_BYTES / 1024 / 1024} MB`);
        continue;
      }
      const buf = await f.arrayBuffer();
      let bin = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      next.push({ type: "image", data: btoa(bin), mimeType: f.type, name: f.name, size: f.size });
    }
    if (next.length) setImages((prev) => [...prev, ...next].slice(0, MAX_IMAGES));
    if (fileRef.current) fileRef.current.value = "";
  }

  const chip = "composer-chip";
  const menu =
    "composer-menus absolute bottom-full left-0 z-40 mb-2 overflow-hidden rounded-xl border border-border bg-popover elevate";

  return (
    <div className="w-full">
      {palette.open && (
        <div className="mb-2 overflow-hidden rounded-xl border border-border bg-popover elevate">
          <div className="label-cap px-3 pt-2 pb-1">{tr("commands")}</div>
          <div className="max-h-64 overflow-auto pb-1">
            {slashMatches.map((c, i) => (
              <button
                key={c.name}
                onMouseEnter={() => setPalette((p) => ({ ...p, index: i }))}
                onClick={() => {
                  setText(`/${c.name} `);
                  setPalette({ open: false, index: 0 });
                  taRef.current?.focus();
                }}
                className={`flex w-full items-center gap-3 px-3 py-1.5 text-left transition-colors t-fast ${
                  i === palette.index ? "bg-ink-750" : ""
                }`}
              >
                <span className="font-mono text-[12.5px] text-accent-300">/{c.name}</span>
                <span className="truncate text-[12.5px] text-fog-400">{c.description}</span>
                {c.input?.hint && (
                  <span className="ml-auto shrink-0 font-mono text-xs text-muted-foreground">{c.input.hint}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {extensionBackup !== null && !editId && <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">{tr("Pi updated the draft.")}<button className="underline" onClick={() => { setDraftText(extensionBackup); setExtensionBackup(null); }}>{tr("Undo")}</button><button className="ml-auto" aria-label={tr("Dismiss draft update")} onClick={() => setExtensionBackup(null)}><X className="size-3" /></button></div>}
      {notice && (
        <div className="mb-2 rounded-md border-0 bg-primary/10 px-2.5 py-1 text-xs text-primary">
          {localMessage(notice)}
        </div>
      )}

      {images.length>0&&<div className="mb-3 flex flex-wrap gap-2">{images.map((img,i)=><Attachment key={i} size="sm"><AttachmentMedia variant="image"><img src={`data:${img.mimeType};base64,${img.data}`} alt={img.name || tr("Attachment")} className="size-full object-cover"/></AttachmentMedia><AttachmentContent><AttachmentTitle>{img.name || tr("Image")}</AttachmentTitle><AttachmentDescription>{Math.round((img.size || 0)/1024)} {tr("KB · ready")}</AttachmentDescription></AttachmentContent><AttachmentActions><AttachmentAction aria-label={`Remove ${img.name || "attachment"}`} onClick={()=>setImages(p=>p.filter((_,j)=>j!==i))}><X className="size-3"/></AttachmentAction></AttachmentActions></Attachment>)}</div>}

      {st && st.tasks?.length > 0 && <SessionTasks key={st.sessionId} tasks={st.tasks} />}
      {chat.statuses.plan && <div role="status" className="px-3 py-1 text-xs text-muted-foreground">{chat.statuses.plan} {tr("· Send /plan to exit")}</div>}
      {!!chat.state?.pendingMessageCount && <div className="composer-queue-status" role="status">
        {chat.state.pendingMessageCount} {tr("pending in Pi")}
      </div>}
      <QueuedMessages queue={queue} running={running} />
      {editId && <div className="queued-edit-actions">
        <span>{tr("Editing queued message")}</span>
        <Button variant="ghost" size="xs" onClick={() => queue.finishEdit(false)}>{tr("Cancel")}</Button>
        <Button variant="secondary" size="xs" disabled={!text.trim() && images.length === 0} onClick={() => submit()}>{tr("Save")}</Button>
      </div>}
      <PromptBox
          trailingActions={<>
            <ContextUsage usage={props.stats?.contextUsage ?? st?.contextUsage} stats={props.stats}/>
            {running && !editId && (text.trim() || images.length > 0) && <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={tr("Queue message")} disabled={permissionsPending || submitting} onClick={() => submit()}>
                  <ListPlus className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{tr("Queue message")}</TooltipContent>
            </Tooltip>}
          </>}
        disabled={permissionsPending || !chat.loaded || !st?.sessionId}
        value={text}
        onValueChange={setText}
        onSubmit={(prompt, effort) => {
          if (!editId && !running && !queue.items.length && effort && effort.id !== st?.thinkingLevel) props.onThinkingChange(effort.id);
          submit(prompt);
        }}
        hasContent={images.length>0}
        status={running || submitting ? "streaming" : "idle"}
        onStop={onAbort}
        efforts={thinkingLevels.length<2 ? [] : thinkingLevels.slice(Math.max(0, thinkingLevels.indexOf(st?.thinkingLevel ?? "Default"))).map((l) => ({ id: l, label: l }))}
        placeholder={editId ? tr("Edit queued message…") : running ? tr("Queue a follow-up…") : tr("Give Pi a task, or ask a question…")}
        hint={null}
        inputRef={taRef as any}
        inputProps={{
          onKeyDown,
          "aria-label": editId ? "Edit queued message" : "Message Pi",
        }}
        actions={
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <button onClick={() => fileRef.current?.click()} className={chip} aria-label={tr("Attach images")}>
                  <Paperclip className="size-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{tr("Attach images")}</TooltipContent>
            </Tooltip>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => attach(e.target.files)}
            />

            <ChatModelPicker className={chip} model={model} models={models} hidden={props.hiddenModels}
              onVisibilityChange={props.onModelVisibilityChange} onSelect={props.onModelChange} />
            {thinkingLevels.length>1 && <DropdownMenu open={thinkOpen} onOpenChange={setThinkOpen}><DropdownMenuTrigger asChild><button className={chip} aria-label={`Thinking level: ${st?.thinkingLevel ?? "Default"}`}><Brain className="size-3.5"/><span>{st?.thinkingLevel ?? tr("Default")}</span><ChevronDown className="size-3"/></button></DropdownMenuTrigger><DropdownMenuContent side="top" align="start" className="w-52 rounded-2xl p-2"><DropdownMenuLabel className="px-3 pb-2 pt-1 text-xs font-medium text-muted-foreground">{tr("Thinking level")}</DropdownMenuLabel><DropdownMenuRadioGroup value={st?.thinkingLevel || ""} onValueChange={props.onThinkingChange}>{thinkingLevels.map(level=><DropdownMenuRadioItem key={level} value={level} className="min-h-9 rounded-lg text-[13px] capitalize">{level}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuContent></DropdownMenu>}

            <PermissionControl key={chat.key} chatKey={chat.key} sessionId={st?.sessionId} policy={st?.toolPolicy}
              running={running} projectTrusted={st?.projectTrusted} override={st?.trustOverride} onPendingChange={setPermissionsPending}/>
          </>
        }
      />


    </div>
  );
}
