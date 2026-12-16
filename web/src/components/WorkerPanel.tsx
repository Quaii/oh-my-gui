import { useEffect, useRef, useState } from "react";
import { ArrowUpLeft, ChevronRight, CircleAlert, LoaderCircle, Paperclip, Square } from "lucide-react";
import { post } from "../lib/api";
import { hasPendingEditorChanges } from "../lib/editor-session";
import { hasSavedQueue } from "../lib/queue-storage";
import { draftImagesFor, draftContextFor, hasUnflushedDraftText, isReadingDraftAttachments } from "../lib/use-composer-queue";
import { tr } from "../lib/language";
import { chatModelKey, type ChatPickerModel } from "../lib/model-visibility";
import type { WorkerChat, WorkerOverview, WorkerRequest, WorkerScope } from "../../../shared/workers";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Switch } from "./ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

type Props = {
  chatKey: string;
  sessionId: string;
  visible?: boolean;
  models: ChatPickerModel[];
  allowChanges: boolean;
  onClose: () => void;
  onOpen: (chat: WorkerChat) => void;
  onChange: () => void;
};

type Profile = { name: string; instructions: string; model: string; scope: WorkerScope; worktree: boolean };
const profileKey = "ompfe.worker-profiles";
function savedProfiles(): Profile[] {
  const values = JSON.parse(localStorage.getItem(profileKey) || "[]");
  if (!Array.isArray(values) || !values.every(p => p && typeof p.name === "string" && p.name.trim() &&
    typeof p.instructions === "string" && typeof p.model === "string" && ["project", "readOnly"].includes(p.scope)
    && typeof p.worktree === "boolean")) throw Error(tr("Unable to read subagent profiles."));
  return values;
}

const statuses = { running: "Working", waiting: "Needs you", failed: "Stopped", idle: "Idle", offline: "Saved" };

export default function WorkerPanel({ chatKey, sessionId, visible = true, models, allowChanges, onOpen, onClose, onChange }: Props) {
  const [overview, setOverview] = useState<WorkerOverview>();
  const [error, setError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [task, setTask] = useState("");
  const [model, setModel] = useState("inherit");
  const [scope, setScope] = useState<WorkerScope>("readOnly");
  const [worktree, setWorktree] = useState(false);
  const forceTree = !!overview?.requireWorktree && allowChanges && scope === "project";
  const separate = worktree || forceTree;
  const [profiles, setProfiles] = useState(() => { try { return savedProfiles(); } catch { return []; } });
  const [profile, setProfile] = useState("");
  const [label, setLabel] = useState("");
  const [instructions, setInstructions] = useState("");
  const [deleting, setDeleting] = useState(false);
  const prompt = instructions.trim() ? "Role instructions\n" + instructions.trim() + "\n\nTask\n" + task.trim() : task.trim();

  function chooseProfile(p?: Profile) {
    setProfile(p?.name || ""); setLabel(p?.name || ""); setInstructions(p?.instructions || "");
    setModel(p?.model || "inherit"); setScope(allowChanges && p ? p.scope : "readOnly");
    setWorktree(p?.worktree ?? false); setDeleting(false); setError(""); setNotice("");
  }

  function storeProfile(remove = false) {
    try {
      const current = savedProfiles();
      const original = profiles.find(p => p.name === profile);
      if (JSON.stringify(original) !== JSON.stringify(current.find(p => p.name === profile)))
        throw Error(tr("Profiles changed in another window. Reopen Subagents."));
      const rest = current.filter(p => p.name !== profile);
      const name = label.trim();
      if (!remove && rest.some(p => p.name.toLowerCase() === name.toLowerCase()))
        throw Error(tr("Choose a different profile name."));
      if (!remove && !name) throw Error(tr("Enter a name for this profile."));
      const next = { name, instructions, model, scope, worktree };
      if (!remove) rest.push(next);
      localStorage.setItem(profileKey, JSON.stringify(rest));
      setProfiles(rest); chooseProfile(remove ? undefined : next);
      setNotice(tr(remove ? "Profile removed." : "Profile saved on this device."));
    } catch (e) { setError((e as Error).message); }
  }
  const [archive, setArchive] = useState<WorkerOverview["archive"]>();
  const [review, setReview] = useState<WorkerOverview["review"]>();
  const [removeAfterMerge, setRemoveAfterMerge] = useState(false);
  const [confirm, setConfirm] = useState<"integrate" | "cleanup">();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState("");
  const version = useRef(0);
  const mutating = useRef(false);
  const online = useRef(visible);
  online.current = visible;
  useEffect(() => () => { version.current++; }, [chatKey, sessionId]);

  useEffect(() => {
    if (!visible) return;
    let closed = false;
    let timer: number;
    async function refresh() {
      const current = version.current;
      if (online.current && !mutating.current && !document.hidden) {
        try {
          const data = await post<WorkerOverview>("/api/workers", { key: chatKey, sessionId, action: "status" });
          if (current === version.current && !closed) {
            setOverview(data);
            setSyncError("");
          }
        } catch (e) {
          if (!closed && current === version.current) setSyncError((e as Error).message);
        }
      }
      if (!closed) timer = window.setTimeout(refresh, 2500);
    }
    void refresh();
    return () => { closed = true; clearTimeout(timer); };
  }, [chatKey, sessionId, visible]);

  async function change(action: WorkerRequest["action"], id?: string) {
    if (!visible || mutating.current) return;
    setNotice("");
    setConfirm(undefined);
    const selected = models.find(m => chatModelKey(m) === model);
    if (action === "start" && separate && !overview?.worktreeAllowed) {
      setError(tr("Choose an available worktree or use the current folder."));
      return;
    }
    if (action === "start" && model !== "inherit" && !selected) {
      setError(tr("Choose an available model."));
      return;
    }
    const current = ++version.current;
    mutating.current = true;
    setPending(id || "start");
    setError("");
    try {
      const body: WorkerRequest = { key: chatKey, sessionId, action, id };
      if (action === "cleanup" || action === "integrate") {
        if (!review || review.id !== id || action !== confirm) return;
        if (hasPendingEditorChanges()) throw Error("Save or close unsaved editors before continuing.");
        const branch = overview?.children.find(c => c.id === id)?.worktree?.branch;
        if (!branch) throw Error("Refresh the worktree review.");
        for (const chat of overview?.children ?? []) {
          if (chat.worktree?.branch !== branch) continue;
          const owner = "session:" + chat.id;
          const draft = "ompfe.draft." + owner;
          if (hasSavedQueue(owner) || (action === "cleanup" && (localStorage.getItem(draft)?.trim() ||
              hasUnflushedDraftText(draft) || isReadingDraftAttachments(draft) || draftImagesFor(draft).length || draftContextFor(draft).length)))
            throw Error("Review unsent messages and attachments in the linked chat before continuing.");
        }
        body.snapshot = review.snapshot;
      }
      if (action === "start") Object.assign(body, { prompt, name: label.trim() ? label.trim() + " · " + task.trim() : undefined, worktree: separate, scope: allowChanges ? scope : "readOnly",
        provider: selected?.provider, modelId: selected?.id });
      let data = await post<WorkerOverview>("/api/workers", body);
      let cleanupIssue = "";
      if (action === "integrate" && removeAfterMerge && data.completed === "fastForward" && review && id) {
        try {
          if (!online.current || current !== version.current) throw Error(tr("Refresh the worktree review."));
          const fresh = await post<WorkerOverview>("/api/workers", { key: chatKey, sessionId, action: "review", id });
          const next = fresh.review;
          if (!next || next.workerHead !== review.workerHead || next.head !== review.workerHead ||
              next.outcome !== "included" || next.ignored || next.locked || next.localChanges.length ||
              current !== version.current || !online.current || hasPendingEditorChanges()) throw Error(tr("Refresh the worktree review."));
          const branch = fresh.children.find(chat => chat.id === id)?.worktree?.branch;
          if (!branch) throw Error(tr("Refresh the worktree review."));
          for (const chat of fresh.children) {
            if (chat.worktree?.branch !== branch) continue;
            const owner = "session:" + chat.id;
            const draft = "ompfe.draft." + owner;
            if (hasSavedQueue(owner) || localStorage.getItem(draft)?.trim() ||
                hasUnflushedDraftText(draft) || isReadingDraftAttachments(draft) || draftImagesFor(draft).length || draftContextFor(draft).length)
              throw Error(tr("Review unsent messages and attachments in the linked chat before continuing."));
          }
          data = await post<WorkerOverview>("/api/workers", { key: chatKey, sessionId, action: "cleanup", id, snapshot: next.snapshot });
        } catch (e) { cleanupIssue = (e as Error).message; }
      }
      if (action !== "archive" && action !== "review") onChange();
      if (current !== version.current) return;
      setOverview(data);
      setArchive(data.archive);
      setReview(data.review);
      if (cleanupIssue) setError(tr("Merge succeeded. Could not remove the checkout.") + " " + cleanupIssue);
      else if (data.completed) setNotice(tr(data.completed === "cleanup"
        ? "Worktree removed. The branch and saved replies are still available."
        : data.completed === "stage" ? "Changes staged. Review and commit them in the parent project."
        : "Parent branch updated. Refresh the review to remove the worktree when ready."));
      setSyncError("");
      if (action === "start") setTask("");
    } catch (e) {
      if (current === version.current) setError((e as Error).message);
    } finally {
      mutating.current = false;
      setPending("");
    }
  }

  function attach(worker: WorkerChat) {
    const event = new CustomEvent("omp:composer-context", { cancelable: true,
      detail: { chatKey, label: tr("Subagent") + " · " + worker.name, text: worker.result } });
    if (!window.dispatchEvent(event)) onClose();
    else setError(tr("Couldn’t attach this reply. Check your draft and attachment limits."));
  }

  return <Dialog open={visible} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className={review ? "sm:max-w-3xl" : "sm:max-w-xl"}>
      <DialogHeader>
        <DialogTitle>{tr("Subagents")}</DialogTitle>
        <DialogDescription>{tr("Each task runs in its own Pi chat in the same project. Only the task and role instructions are sent from this conversation.")}</DialogDescription>
      </DialogHeader>
      {(error || syncError) && <p role="alert" className="text-sm text-destructive">{error || syncError}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {!overview && !syncError && <p role="status" className="text-sm text-muted-foreground">{tr("Loading subagents…")}</p>}
      {overview?.parent && <Button variant="secondary" className="min-w-0 justify-start" onClick={() => onOpen(overview.parent!)}>
        <ArrowUpLeft/>{tr("Parent chat")}<span className="truncate">{overview.parent.name}</span>
      </Button>}
      {overview && (overview.canStart ? <form className="grid min-w-0 gap-3" onSubmit={e => { e.preventDefault(); void change("start"); }}>
        <Select disabled={!!pending} value={profile ? "saved:" + profile : "new"} onValueChange={v => chooseProfile(profiles.find(p => "saved:" + p.name === v))}>
          <SelectTrigger aria-label={tr("Subagent profile")} className="w-full"><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="new">{tr("No profile")}</SelectItem>
            {profiles.map(p => <SelectItem key={p.name} value={"saved:" + p.name}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <details key={profile} open={!!profile} className="text-sm">
          <summary className="cursor-pointer">{tr(profile ? "Edit profile" : "Create a reusable profile")}</summary>
          <fieldset disabled={!!pending} className="mt-2 grid gap-2">
            <input maxLength={60} value={label} onChange={e => setLabel(e.target.value)} aria-label={tr("Profile name")}
              placeholder={tr("Profile name")} className="rounded-lg bg-secondary px-3 py-2"/>
            <textarea maxLength={8000} value={instructions} onChange={e => setInstructions(e.target.value)}
              aria-label={tr("Role instructions")} placeholder={tr("Role instructions for every task…")} className="rounded-lg bg-secondary p-3"/>
            <p className="text-xs text-muted-foreground">{tr("Saves the role, model, tool access and worktree preference locally. Task text stays separate.")}</p>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={!label.trim()} onClick={() => storeProfile()}>{tr("Save profile")}</Button>
              {profile && <Button type="button" size="sm" variant="ghost" onClick={() => deleting ? storeProfile(true) : setDeleting(true)}>{tr(deleting ? "Confirm removal" : "Remove")}</Button>}
            </div>
          </fieldset>
        </details>
        {model !== "inherit" && !models.some(m => chatModelKey(m) === model) && <p role="alert" className="text-sm">{tr("Choose an available model.")}</p>}
        {forceTree && !overview.worktreeAllowed && <p role="alert" className="text-sm">{tr("Project limits require a separate Git worktree. Choose read only or open the Git root.")}</p>}
        {!forceTree && worktree && !overview.worktreeAllowed && <Button type="button" variant="outline" onClick={() => setWorktree(false)}>{tr("Worktree unavailable · use current folder instead")}</Button>}
        {prompt.length > 32000 && <p role="alert" className="text-sm">{tr("Shorten the task and instructions to 32,000 characters.")}</p>}
        <textarea aria-label={tr("Subagent task")} placeholder={tr("Describe a task and include any context it needs…")}
          maxLength={32000} value={task} disabled={!!pending} onChange={e => setTask(e.target.value)}
          className="min-h-24 w-full resize-y rounded-xl bg-secondary p-3 text-sm focus-visible:outline-primary"/>
        <div className="flex flex-wrap gap-2">
          <Select value={model} onValueChange={setModel} disabled={!!pending}>
            <SelectTrigger aria-label={tr("Subagent model")} className="min-w-36 flex-1 truncate"><SelectValue/></SelectTrigger>
            <SelectContent>
              <SelectItem value="inherit">{tr("Same model as parent")}</SelectItem>
              {models.map(m => <SelectItem key={chatModelKey(m)} value={chatModelKey(m)}>{m.name || m.id} · {m.provider}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={allowChanges ? scope : "readOnly"} onValueChange={v => setScope(v as WorkerScope)} disabled={!!pending || !allowChanges}>
            <SelectTrigger aria-label={tr("Tool access")}><SelectValue/></SelectTrigger>
            <SelectContent>
              <SelectItem value="readOnly">{tr("Read only")}</SelectItem>
              <SelectItem value="project">{tr("Project tools")}</SelectItem>
            </SelectContent>
          </Select>
          <Button type="submit" disabled={!!pending || !task.trim() || !!syncError || prompt.length > 32000 || (separate && !overview.worktreeAllowed)}>
            {pending === "start" && <LoaderCircle className="animate-spin"/>}{tr("Start task")}
          </Button>
        </div>
        {overview.worktreeAllowed && <div className="flex items-start gap-3 rounded-xl bg-secondary p-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="isolated-worker" className="text-sm font-medium">{tr("Separate Git worktree")}</label>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {tr("Start a new branch at HEAD in a trusted sibling folder. Local edits and untracked files stay here. The worktree remains after the chat closes.")}
            </p>
          </div>
          <Switch id="isolated-worker" checked={separate} onCheckedChange={setWorktree} disabled={!!pending || forceTree}/>
        </div>}
        <p className="text-xs leading-relaxed text-muted-foreground">{tr(scope === "project" && allowChanges
          ? separate && overview.worktreeAllowed ? "Edits stay separate by default. Both folders share Git history and OS permissions. Each chat uses its own tokens."
          : "Shares your working files. Other writable chats in this folder must wait until the subagent finishes."
          : "Uses inspection tools only. Each chat uses its own tokens. Tool limits do not provide OS isolation.")}</p>
      </form> : <p className="text-sm text-muted-foreground">{tr(overview.reason || "Subagents are unavailable.")}</p>)}
      {!!overview?.children.length && <section className="grid min-w-0 gap-2">
        <h3 className="text-sm font-medium">{tr("Linked chats")} · {overview.children.length}</h3>
        {overview.children.map(worker => {
          const saved = archive?.id === worker.id ? archive : undefined;
          const result = worker.status === "offline" ? saved?.result : worker.result;
          const active = worker.status === "running" || worker.status === "waiting";
          return <article key={worker.id} className="min-w-0 space-y-2 rounded-xl bg-secondary p-3">
            <div className="flex items-center gap-2">
              <button className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left hover:text-primary" disabled={!!pending}
                onClick={() => worker.worktree?.removed ? void change("archive", worker.id) : onOpen(worker)}>
                {worker.status === "waiting" ? <CircleAlert className="size-4 shrink-0 text-primary"/> :
                  active ? <LoaderCircle className="size-4 shrink-0 animate-spin"/> : <ChevronRight className="size-4 shrink-0"/>}
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium" title={worker.name}>{worker.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {tr(statuses[worker.status])} · {tr(worker.scope === "project" ? "Project tools" : "Read only")} · {worker.model}
                  </span>
                </span>
              </button>
              {active && <Button size="sm" variant="ghost" disabled={!!pending} onClick={() => void change("stop", worker.id)}><Square/>{tr("Stop")}</Button>}
            </div>
            {worker.worktree && <div className="break-all text-xs text-muted-foreground select-text">
              <strong>{worker.worktree.branch}</strong> · {tr("Base")} {worker.worktree.base.slice(0, 8)}
              <div>{worker.worktree.removed ? tr("Worktree unavailable · saved chat only") : worker.cwd}</div>
            </div>}
            {worker.worktree && !worker.worktree.removed && !active && <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Button size="xs" variant="outline" disabled={!!pending} onClick={() => void change("review", worker.id)}>
                  {tr(review?.id === worker.id ? "Refresh review" : "Review changes")}
                </Button>
                {review?.id === worker.id && <Button variant="ghost" size="xs" disabled={!!pending}
                  onClick={() => {setReview(undefined); setConfirm(undefined);}}>{tr("Hide changes")}</Button>}
              </div>
              {review?.id === worker.id && <div className="grid min-w-0 gap-2 text-sm">
                <p className="break-all text-xs text-muted-foreground">
                  {worker.worktree.branch} · {review.workerHead.slice(0,8)} → {review.branch} · {review.head.slice(0,8)}
                </p>
                <p>{tr({
                  pending: "Open the subagent and commit outstanding changes in Git review first. New files are listed by name.",
                  included: "This result is already in the parent project.",
                  conflicts: "These changes conflict with the parent branch. Resolve them in Git before integrating.",
                  fastForward: "Apply the reviewed commits directly to the parent branch.",
                  stage: "The parent has moved on. Stage the combined changes for review before committing.",
                }[review.outcome])}</p>
                {!!review.localChanges.length && <pre className="max-h-24 overflow-auto select-text text-xs">{review.localChanges.join("\n")}</pre>}
                {!!review.diff && <pre tabIndex={0} className="max-h-64 overflow-auto whitespace-pre rounded-lg bg-background p-3 font-mono text-xs leading-relaxed select-text">
                  {review.diff}
                </pre>}
                {review.parentDirty && <p className="text-xs text-muted-foreground">{tr("Commit or move local parent changes before integrating.")}</p>}
                {(review.ignored || review.locked) && <p className="text-xs text-muted-foreground">{tr(review.locked
                  ? "Unlock the worktree before removing it." : "Move ignored files out of the worktree before removing it.")}</p>}
                {allowChanges && (confirm ? <>
                  <p className="break-words">{tr(confirm === "cleanup"
                    ? "Remove this clean checkout and close its idle chats? The branch and saved conversations stay on disk."
                    : review.outcome === "stage" ? "Stage the reviewed changes in the parent project?" : "Advance the parent branch to the reviewed commit?")}</p>
                  {confirm === "integrate" && review.outcome === "fastForward" && !review.locked && !review.ignored &&
                    <label className="flex items-center justify-between gap-2">
                      {tr("Remove the clean checkout after merging. Keep the branch and saved chats.")}
                      <Switch checked={removeAfterMerge} onCheckedChange={setRemoveAfterMerge}/>
                    </label>}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={!!pending} onClick={() => setConfirm(undefined)}>{tr("Cancel")}</Button>
                    <Button size="sm" variant={confirm === "cleanup" ? "destructive" : "default"} disabled={!!pending}
                      onClick={() => void change(confirm, worker.id)}>{tr(confirm === "cleanup" ? "Remove worktree" : "Confirm changes")}</Button>
                  </div>
                </> : <div className="flex flex-wrap gap-2">
                  {(review.outcome === "stage" || review.outcome === "fastForward") &&
                    <Button size="sm" disabled={!!pending || review.parentDirty} onClick={() => { setRemoveAfterMerge(false); setConfirm("integrate"); }}>
                      {tr(review.outcome === "stage" ? "Stage in parent" : "Merge into parent")}
                    </Button>}
                  <Button size="sm" variant="outline" disabled={!!pending || !!review.localChanges.length || review.locked || review.ignored}
                    onClick={() => setConfirm("cleanup")}>{tr("Remove worktree")}</Button>
                </div>)}
              </div>}
            </div>}
            <Button size="xs" variant="ghost" disabled={!!pending} onClick={() => saved ? setArchive(undefined) : void change("archive", worker.id)}>
              {pending === worker.id && <LoaderCircle className="animate-spin"/>}
              {tr(saved ? "Hide task" : worker.status === "offline" ? "View saved task and reply" : "View original task")}
            </Button>
            {saved && <div className="max-h-40 overflow-auto whitespace-pre-wrap break-words select-text rounded-lg bg-background p-2 text-sm">
              {saved.task || tr("No saved task yet.")}
              {!active && !result && saved.task && overview?.canStart && !task && !instructions &&
                <div className="mt-2"><Button variant="outline" size="sm" disabled={!!pending}
                  onClick={() => { setTask(saved.task); setScope("readOnly"); setNotice(tr("Task copied for review. Check any existing changes before starting a new subagent.")); }}>
                  {tr("Recover task to draft")}
                </Button></div>}
              {!active && !result && <p className="mt-2 text-xs text-muted-foreground">{saved.failure || tr("No completed text reply was saved.")}</p>}
            </div>}
            {worker.failure && <p className="break-words text-xs text-destructive">{worker.failure}</p>}
            {result && <details className="text-sm" open={worker.status === "offline" ? true : undefined}>
              <summary className="cursor-pointer text-muted-foreground">{tr("Review reply")}</summary>
              <div className="my-2 max-h-48 overflow-auto whitespace-pre-wrap break-words select-text">{result}</div>
              <Button variant="outline" size="sm" onClick={() => attach({ ...worker, result })}><Paperclip/>{tr("Attach to draft")}</Button>
            </details>}
          </article>;
        })}
      </section>}
    </DialogContent>
  </Dialog>;
}
