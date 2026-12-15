import { localMessage, tr } from "@/lib/language";
import { deletedDraft, draftImagesFor, rememberImages, useSteeringDefault } from "../lib/use-composer-queue";
import { PermissionControl } from "./PermissionControl";
import { ComposerAnchor } from "./ComposerMenu";
import { PlanReview } from "./PlanReview";
import { QueuedMessages } from "./QueuedMessages";

import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import { ContextUsage } from "./ContextUsage";
import { AttachmentMenu } from "./WebPageAttachment";
import { VoiceInput } from "./VoiceInput";
import { useComposerContext, readDocument, textFileTypes } from "./ComposerContext";
import { localPanel, useComposerSuggestions, type SessionRef } from "./ComposerMentions";
import { ComposerAttachments, readImage } from "./ComposerAttachments";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type SetStateAction } from "react";
import { PromptBox } from "@/components/ui/prompt-box";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import type { ChatState } from "../lib/store";
import { Brain, ChevronDown, Pencil, Square, X } from "lucide-react";
import type { DraftImage } from "../lib/composer-queue";
import { WorkflowLibrary } from "./WorkflowLibrary";
import type { ComposerQueue } from "../lib/use-composer-queue";
import { ComposerStatus, type ComposerReports } from "./ComposerStatus";
import { ChatModelPicker, type ChatModelOption } from "./ChatModelPicker";

export interface ComposerEditor {
  begin(user: any, text: string): void;
}

type HistoryEdit = { user: any; text: string; images: DraftImage[]; leaf?: string };

export interface ComposerProps {
  reports: ComposerReports;
  interactionAnchor: (node: HTMLDivElement | null) => void;
  chat: ChatState;
  sessions: SessionRef[];
  projects: { id: string; path: string }[];
  cwd: string;
  stats?: any;
  commands: any[];
  models: ChatModelOption[];
  hiddenModels: string[];
  onModelVisibilityChange: (hidden: string[]) => void;
  thinkingLevels: string[];
  onSend: (text: string, images: any[]) => Promise<boolean>;
  onPlanCommand: (command: string) => Promise<boolean>;
  onAbort: () => void;
  queue: ComposerQueue;
  onModelChange: (provider: string, id: string) => void;
  onCompact: () => Promise<unknown>;
  onThinkingChange: (level: string) => void;
  onSlash: (name: string) => void;
  editorRef?: React.Ref<ComposerEditor>;
  onReplay: (user: any, text: string, edit: HistoryEdit) => Promise<boolean>;
}



const MAX_IMAGES = 6;
const MAX_BYTES = 8 * 1024 * 1024;
// Temporary sessions may switch views but never write drafts to disk.
const temporaryDrafts = new Map<string, string>();
const temporaryStorage = {
  getItem: (key: string) => temporaryDrafts.get(key) ?? null,
  removeItem: (key: string) => temporaryDrafts.delete(key),
  setItem(key: string, value: string) {
    temporaryDrafts.delete(key);
    temporaryDrafts.set(key, value);
    if (temporaryDrafts.size > 24) temporaryDrafts.delete(temporaryDrafts.keys().next().value!);
  },
};
const DRAFT_PREFIX = "ompfe.draft.";

function draftKey(key: string | null | undefined) {
  return key ? DRAFT_PREFIX + key : null;
}

export function Composer(props: ComposerProps) {
  const { chat, models, thinkingLevels, onSend, onAbort, queue } = props;
  const [submitting,setSubmitting]=useState(false);
  const [reading, setReading] = useState(false);
  const [permissionsPending,setPermissionsPending]=useState(false);
  const [compacting, setCompacting] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const [draftText, setDraftText] = useState("");
  const [draftImages, setDraftImages] = useState<DraftImage[]>(() => draftImagesFor(draftKey(chat.state?.sessionId ? "session:" + chat.state.sessionId : chat.key) ?? ""));
  const [historyEdit, setHistoryEdit] = useState<HistoryEdit | null>(null);
  const editId = historyEdit ? "history" : queue.editing?.id;
  const text = historyEdit?.text ?? queue.editing?.text ?? draftText;
  const images = historyEdit?.images ?? queue.editing?.images ?? draftImages;
  function setText(next: SetStateAction<string>) {
    if (historyEdit) setHistoryEdit(item => item && ({ ...item, text: typeof next === "function" ? next(item.text) : next }));
    else if (!editId) setDraftText(next);
    else queue.updateEdit(editId, item => ({ ...item, text: typeof next === "function" ? next(item.text) : next }));
  }
  function setImages(next: SetStateAction<DraftImage[]>) {
    if (historyEdit) setHistoryEdit(item => item && ({ ...item, images: typeof next === "function" ? next(item.images) : next }));
    else if (!editId) setDraftImages(next);
    else queue.updateEdit(editId, item => ({ ...item, images: typeof next === "function" ? next(item.images) : next }));
  }
  const [notice, setNotice] = useState<string | null>(null);
  const [extensionBackup, setExtensionBackup] = useState<string | null>(null);
  const editorEvent = useRef<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [thinkOpen, setThinkOpen] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<number | null>(null);
  const latestDraft = useRef(draftText);
  latestDraft.current = draftText;

  const st = chat.state;
  const running = !!st?.isStreaming || chat.running || st?.isSettled === false;
  const blocked = !!(chat.dialogs.length || st?.toolPolicy?.proposal);
  const busy = running || submitting || !!st?.interruptedTurn || !!st?.interruptedJobs || !!st?.isCompacting || !!st?.pendingMessageCount || blocked ||
    !!queue.sendingId || queue.items.length > 0;
  const enqueue = !editId && busy;
  const [steeringDefault] = useSteeringDefault();
  const canSteer = !!(enqueue && st?.isStreaming && !blocked && !submitting && !queue.paused &&
    !queue.sendingId && !/^\s*\/[^\s/]+(?:\s|$)/.test(text));
  const steer = canSteer && steeringDefault;
  const model = st?.model;
  const key = draftKey(chat.state?.sessionId ? "session:" + chat.state.sessionId : chat.key);
  const legacyKey = draftKey(chat.key);
  const temporary = st?.persistent === false || !st?.sessionId;
  const draftStorage = () => temporary ? temporaryStorage : localStorage;
  const context = useComposerContext(key, chat.loaded && st?.sessionId ? chat.key : null, !!editId, setNotice, () => taRef.current?.focus());
  const suggestions = useComposerSuggestions(props, taRef, text, setText, context.review, !!editId);
  const disabled = queue.restoring || compacting || permissionsPending || !chat.loaded || !st?.sessionId || (!!historyEdit && submitting);
  const hasDraft = !!text.trim() || !!images.length || context.hasContext;
  const showStop = running && !hasDraft && !editId;
  useEffect(() => { if (key) rememberImages(key, draftImages); }, [draftImages, key]);

  /* ---- per-thread draft persistence (spec §2.3 / §6.2) ---- */
  useEffect(() => {
    if (!key) return;
    try {
      const saved = draftStorage().getItem(key) ?? (legacyKey && draftStorage().getItem(legacyKey)) ?? "";
      latestDraft.current = saved;
      setDraftText(saved);
      if (legacyKey && key !== legacyKey && saved && !draftStorage().getItem(key)) {
        draftStorage().setItem(key, saved);
        draftStorage().removeItem(legacyKey);
      }
    } catch {
      setDraftText("");
    }
    setExtensionBackup(null);
    suggestions.close();
    function flush() {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      if (!key || deletedDraft(key)) return;
      try {
        if (latestDraft.current) draftStorage().setItem(key, latestDraft.current);
        else draftStorage().removeItem(key);
      } catch {}
    }
    const saveHidden = () => { if (document.hidden) flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", saveHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", saveHidden);
      flush();
    };
  }, [key, temporary]);

  useEffect(() => {
    if (!key) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      if (deletedDraft(key)) return;
      try {
        if (draftText) draftStorage().setItem(key, draftText);
        else draftStorage().removeItem(key);
      } catch {}
    }, 400);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [draftText, key, temporary]);

  useEffect(() => {
    if (editId) taRef.current?.focus();
  }, [editId]);

  useImperativeHandle(props.editorRef, () => ({
    begin(user, text) {
      if (editId || busy || reading || disabled) {
        setNotice(tr("Finish the current edit or pending messages first."));
        return;
      }
      const images = Array.isArray(user.content) ? user.content.filter((part: any) => part.type === "image") : [];
      setHistoryEdit({ user, text, images, leaf: st?.leafId });
      suggestions.close();
      requestAnimationFrame(() => taRef.current?.setSelectionRange(text.length, text.length));
    },
  }));

  function cancelEdit() {
    if (reading || (historyEdit && submitting)) return;
    if (historyEdit) setHistoryEdit(null);
    else queue.finishEdit(false);
    suggestions.close();
    taRef.current?.focus();
  }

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

  const submit = useCallback(
    (value?: string, alternate = false) => {
      const message = (value ?? text).trim();
      if (context.hasContext && /^\/[^\s/]+(?:\s|$)/.test(message)) {
        setNotice(tr("Send slash commands separately from text attachments."));
        return;
      }
      const panel = !editId && message.startsWith("/") && localPanel(message.slice(1), chat.commands ?? []);
      if (panel) {
        if (images.length || reading) return setNotice(tr("Send attachments separately from workspace commands."));
        latestDraft.current = "";
        setDraftText("");
        suggestions.close();
        props.onSlash(panel);
        return;
      }
      const prompt = context.compose(message);
      if (!prompt && images.length === 0) return;
      if (reading || disabled) return;
      if (historyEdit) {
        if (busy) {
          setNotice(tr("Wait for the current turn to finish before resending."));
          return;
        }
        setSubmitting(true);
        void props.onReplay(historyEdit.user, message, historyEdit).then(ok => {
          if (ok) setHistoryEdit(null);
          else setNotice(tr("The conversation changed. Your edit is still here."));
        }).catch(() => setNotice(tr("Couldn’t resend. Check the conversation before retrying.")))
          .finally(() => setSubmitting(false));
        return;
      }
      if (editId) {
        if (queue.editing?.missingImages && !images.length) {
          setNotice(tr("Reattach the missing images before saving."));
          return;
        }
        queue.finishEdit(true);
        return;
      }
      if (blocked && /^\/plan(?:\s|$)/.test(message)) {
        setNotice(tr("Use the plan review controls after responding to any pending questions."));
        return;
      }
      if (enqueue) {
        if (!queue.add(prompt, images, canSteer && (alternate ? !steer : steer))) return;
      } else {
        setSubmitting(true);
        // The parent keeps failed submissions with their original chat even if this editor unmounts.
        void onSend(prompt, images).then(ok => {
          if (ok) setExtensionBackup(null);
        }).finally(() => setSubmitting(false));
      }
      latestDraft.current = "";
      context.clear();
      suggestions.close();
      if (key) rememberImages(key, []);
      setDraftText("");
      setDraftImages([]);
      if (key) {
        try {
          draftStorage().removeItem(key);
        } catch {}
      }
    },
    [text, images, onSend, key, temporary, busy, enqueue, canSteer, steer, blocked, disabled, editId, queue, reading, context, suggestions, historyEdit, props.onReplay, props.onSlash, chat.commands]
  );

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // never swallow IME composition keys
    if (e.nativeEvent.isComposing) return;
    if (suggestions.onKeyDown(e)) return;
    if (e.key === "ArrowUp" && e.altKey && !disabled && !editId && !reading && !queue.sendingId && queue.items.length) {
      e.preventDefault();
      queue.edit(queue.items[queue.items.length - 1].id);
      return;
    }
    if (editId && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancelEdit();
      return;
    }
    if ((enqueue || editId) && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) submit(undefined, e.metaKey || e.ctrlKey);
      return;
    }
  }

  async function attach(files: FileList | null) {
    if (!files?.length || reading || disabled) return;
    const selected = Array.from(files);
    if (fileRef.current) fileRef.current.value = "";
    setReading(true);
    const next: DraftImage[] = [];
    for (const f of selected) {
      try {
        if (!f.type.startsWith("image/")) {
          if (editId) setNotice(tr("Finish editing the message first."));
          else context.add(await readDocument(f));
          continue;
        }
        if (images.length + next.length >= MAX_IMAGES) {
          setNotice(`up to ${MAX_IMAGES} images per message`);
          continue;
        }
        if (f.size > MAX_BYTES) {
          setNotice(`${f.name}: over ${MAX_BYTES / 1024 / 1024} MB`);
          continue;
        }
        next.push(await readImage(f));
      } catch (error) {
        setNotice(f.name + " · " + (error instanceof TypeError ? tr("Choose a UTF-8 text file.") : error instanceof Error ? error.message : tr("Couldn’t read this file.")));
      }
    }
    if (next.length) setImages((prev) => [...prev, ...next].slice(0, MAX_IMAGES));
    setReading(false);
    requestAnimationFrame(() => taRef.current?.focus());
  }

  useEffect(() => {
    const focus = () => taRef.current?.focus();
    window.addEventListener("omp:focus-composer", focus);
    return () => window.removeEventListener("omp:focus-composer", focus);
  }, []);

  const chip = "composer-chip";


  return (
    <div className="composer-stack relative w-full">
      {extensionBackup !== null && !editId && <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">{tr("Pi updated the draft.")}<button className="underline" onClick={() => { setDraftText(extensionBackup); setExtensionBackup(null); }}>{tr("Undo")}</button><button className="ml-auto" aria-label={tr("Dismiss draft update")} onClick={() => setExtensionBackup(null)}><X className="size-3" /></button></div>}
      {notice && (
        <div role="status" className="workspace-floating-surface mb-2 px-3 py-2 text-xs">
          {localMessage(notice)}
        </div>
      )}

      {context.view}
      <ComposerStatus chat={chat} reports={props.reports} running={running} />
      {st?.toolPolicy?.planning && <div className="composer-plan-slot" hidden={!!chat.dialogs.length}>
        <PlanReview key={st.toolPolicy.proposal?.id ?? st.sessionId} policy={st.toolPolicy}
          disabled={disabled || running || st.isSettled === false || submitting || !!queue.sendingId || !!editId}
          onCommand={command => {
            if (command === "/plan" && queue.items.length) queue.pause();
            return props.onPlanCommand(command);
          }} />
      </div>}
      <div ref={props.interactionAnchor} className="composer-interactions empty:hidden" />
      <QueuedMessages queue={queue} running={!!st?.isStreaming} pending={st?.pendingMessageCount ?? 0}
        blocked={blocked} focusEditor={() => taRef.current?.focus()} />
      <ComposerAnchor.Provider value={anchor}>
      {suggestions.menu}
      <div ref={anchor}>
      <PromptBox
          submitMode={historyEdit ? "resend" : editId ? "save" : steer ? "steer" : enqueue ? "queue" : "send"}
          attachments={<>
            {editId && <div role="status" className="mx-3 mt-3 flex min-w-0 items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
              <Pencil className="size-3.5" />
              <div className="min-w-0 flex-1">
                <p>{historyEdit ? tr("Editing message") : tr("Editing queued message")}</p>
                {historyEdit && <p className="mt-0.5 text-muted-foreground">
                  {tr("Resending starts a new branch here. Later replies stay in the original branch. Files on disk stay as they are.")}
                </p>}
              </div>
              <Button variant="ghost" size="xs" disabled={reading || (!!historyEdit && submitting)} onClick={cancelEdit}>
                {tr("Cancel")}
              </Button>
            </div>}
            <ComposerAttachments key={editId ?? "draft"} items={context.items} images={images} reading={reading}
            remove={context.remove} edit={context.edit} removeImage={index => setImages(prev => prev.filter((_, i) => i !== index))} /></>}
          data-dragging-files={dragging || undefined}
          onDragOver={event => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = disabled || reading ? "none" : "copy";
            setDragging(!disabled && !reading);
          }}
          onDragLeave={event => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
          }}
          onDrop={event => {
            setDragging(false);
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            void attach(event.dataTransfer.files);
          }}
          trailingActions={<>
            <WorkflowLibrary key={key ?? chat.key} target="draft" text={text} disabled={disabled || submitting || !!editId}
              onInsert={value => setText(value)} />
            <VoiceInput key={editId ?? "draft"} disabled={disabled || submitting} onText={value => {
              setText(previous => previous + (previous && !/\s$/.test(previous) ? " " : "") + value);
              taRef.current?.focus();
            }} />
            <ContextUsage usage={st?.contextUsage ?? props.stats?.contextUsage} stats={props.stats}
              compacting={compacting || !!st?.isCompacting}
              disabled={disabled || running || submitting || !!queue.items.length || !!chat.dialogs.length || !!st?.toolPolicy?.proposal}
              onCompact={async () => {
                setCompacting(true);
                try { await props.onCompact(); } finally { setCompacting(false); }
              }} />
            {running && !showStop && <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={tr("Stop")} onClick={onAbort}>
                  <Square className="size-3.5" fill="currentColor" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{tr("Stop")}</TooltipContent>
            </Tooltip>}
          </>}
        disabled={disabled || reading}
        value={text}
        onValueChange={setText}
        onSubmit={(prompt, effort) => {
          if (!editId && !enqueue && effort && thinkingLevels.includes(effort.id) && effort.id !== st?.thinkingLevel) props.onThinkingChange(effort.id);
          submit(prompt);
        }}
        hasContent={images.length>0 || context.hasContext}
        status={showStop ? "streaming" : "idle"}
        onStop={onAbort}
        efforts={enqueue || editId || thinkingLevels.length<2 ? [] : thinkingLevels.slice(Math.max(0, thinkingLevels.indexOf(st?.thinkingLevel ?? "Default"))).map((l) => ({ id: l, label: l }))}
        placeholder={historyEdit ? tr("Edit message…") : editId ? tr("Edit queued message…") : steer ? tr("Steer the current turn…") : enqueue ? tr("Queue a follow-up…") : tr("Ask Pi a question or type @ to add context…")}
        hint={null}
        inputRef={taRef as any}
        inputProps={{
          onKeyDown,
          ...suggestions.inputProps,
          onPaste(event) {
            if (event.clipboardData.files.length) {
              event.preventDefault();
              void attach(event.clipboardData.files);
            } else context.onPaste(event);
          },
          "aria-label": historyEdit ? "Edit message" : editId ? "Edit queued message" : "Message Pi",
        }}
        actions={
          <>
            <AttachmentMenu editing={!!editId} disabled={disabled || reading}
              maxBytes={MAX_BYTES} imageAvailable={images.length < MAX_IMAGES}
              addImage={image => setImages(prev => [...prev, image])}
              onFile={() => fileRef.current?.click()} add={context.add}/>
            <input
              ref={fileRef}
              type="file"
              accept={editId ? "image/*" : "image/*," + textFileTypes}
              multiple
              hidden
              onChange={(e) => attach(e.target.files)}
            />

            <ChatModelPicker className={chip} model={model} models={models} hidden={props.hiddenModels}
              onVisibilityChange={props.onModelVisibilityChange} onSelect={props.onModelChange} />
            {thinkingLevels.length>1 && <DropdownMenu open={thinkOpen} onOpenChange={setThinkOpen}><DropdownMenuTrigger asChild><button className={chip} aria-label={`Thinking level: ${st?.thinkingLevel ?? "Default"}`}><Brain className="size-3.5"/><span>{st?.thinkingLevel ?? tr("Default")}</span><ChevronDown className="size-3"/></button></DropdownMenuTrigger><DropdownMenuContent side="top" align="start" className="w-52 rounded-2xl p-2"><DropdownMenuLabel className="px-3 pb-2 pt-1 text-xs font-medium text-muted-foreground">{tr("Thinking level")}</DropdownMenuLabel><DropdownMenuRadioGroup value={st?.thinkingLevel || ""} onValueChange={props.onThinkingChange}>{thinkingLevels.map(level=><DropdownMenuRadioItem key={level} value={level} className="min-h-9 rounded-lg text-[13px] capitalize">{level}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuContent></DropdownMenu>}

            <PermissionControl key={chat.key} chatKey={chat.key} sessionId={st?.sessionId} policy={st?.toolPolicy}
              canPlan={st?.sessionFeatures?.includes("planning")} onCommand={command => st?.toolPolicy?.planning ? props.onPlanCommand(command) : onSend(command, [])}
              running={running || compacting || st?.isSettled === false || submitting || !!queue.items.length} projectTrusted={st?.projectTrusted} override={st?.trustOverride} onPendingChange={setPermissionsPending}/>
          </>
        }
      />


      </div>
      </ComposerAnchor.Provider>
    </div>
  );
}
