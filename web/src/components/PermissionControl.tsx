import { localMessage, tr } from "@/lib/language";
import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldQuestion, ShieldAlert, ChevronDown, Check, ListChecks, LockKeyhole } from 'lucide-react';
import { limitMode, toolModes, trustDefault, type ProjectPolicy, type AccessLimit, type ToolMode, type ToolPolicy, type ApprovalEvent } from '../../../shared/permissions';
import { get, post, put } from '../lib/api';
import { ComposerMenu } from './ComposerMenu';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

type Permissions = {
  trust: { stored: boolean | null; default: string; requiresDecision: boolean };
};

export function PermissionControl({ projectTrusted, override, chatKey, sessionId, policy, running, onPendingChange, canPlan, onCommand }: {
  canPlan?: boolean;
  onCommand: (command: string) => Promise<boolean>;
  sessionId?: string;
  policy?: ToolPolicy | null;
  running: boolean;
  projectTrusted?: boolean;
  override?: boolean;
  chatKey?: string | null;
  onPendingChange: (pending: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Permissions | null>(null);
  const [decisions, setDecisions] = useState<{id:string; tool:string; target:string}[]>([]);
  const [history, setHistory] = useState<ApprovalEvent[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  useEffect(() => {
    if (!open || !showHistory || !chatKey || !sessionId) { setHistory([]); return; }
    let active = true;
    post("/api/cmd", { key: chatKey, cmd: { type: "session_controls", sessionId, action: "approvalHistory" } })
      .then(reply => {
        if (!reply.ok) throw Error();
        if (active) setHistory(reply.data);
      })
      .catch(() => { if (active) setError("Could not read recent decisions."); });
    return () => { active = false; };
  }, [open, showHistory, chatKey, sessionId, decisions.length, running]);
  useEffect(() => {
    if (!open || !chatKey || !sessionId || !policy?.rememberedCount) { setDecisions([]); return; }
    let current = true;
    post("/api/cmd", { key: chatKey, cmd: { type: "session_controls", sessionId, action: "approvals" } })
      .then(reply => { if (!reply.ok) throw Error(); if (current) setDecisions(reply.data); })
      .catch(() => { if (current) setError("Could not read saved approvals."); });
    return () => { current = false; };
  }, [open, sessionId, chatKey, policy?.rememberedCount]);
  async function revoke(id: string) {
    setSaving(true);
    try {
      const result = await post("/api/cmd", { key: chatKey, cmd: { type: "session_controls", sessionId, action: "approvals", revoke: id } });
      if (!result.ok) throw Error(result.error);
      setDecisions(result.data);
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }
  const [confirmFull, setConfirmFull] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const trusted = projectTrusted ?? data?.trust.stored ?? null;
  const fallback = trustDefault(data?.trust.default) ?? 'ask';
  const label = trusted === true ? 'Trusted project' : trusted === false ? 'Project not trusted' : fallback === 'always' ? 'Trust: always' : fallback === 'never' ? 'Trust: never' : 'Trust: ask';
  const mode = policy?.mode;
  const Icon = policy?.planning ? ListChecks : mode === "default" ? ShieldAlert :
    mode === "ask" ? ShieldCheck : mode === "readOnly" ? LockKeyhole : ShieldQuestion;
  const chip = policy?.planning ? tr("Plan mode") : mode ? tr(toolModes[mode]) : tr(label);
  const locked = saving || running || !!policy?.planning;

  async function saveLimit(project: ProjectPolicy, limit: AccessLimit | null, chatBudget: number | null, blockedTools: string[], requireWorktree: boolean, sandboxShell: boolean, dailyBudget: number | null) {
    if (!chatKey || !sessionId || !project.editable || locked) return;
    setSaving(true);
    onPendingChange(true);
    setError("");
    try {
      await put("/api/permissions?key=" + encodeURIComponent(chatKey), {
        sessionId, scope: "project", projectId: project.id, revision: project.revision, limit, chatBudget, blockedTools, requireWorktree, sandboxShell, dailyBudget,
      });
      setOpen(false);
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); onPendingChange(false); }
  }

  async function changeMode(value: string) {
    if (!chatKey || !sessionId || !policy || saving) return;
    setSaving(true);
    onPendingChange(true);
    setError('');
    try {
      await put('/api/permissions?key=' + encodeURIComponent(chatKey), { sessionId, mode: value });
      setOpen(false);
      setConfirmFull(false);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
      onPendingChange(false);
    }
  }

  useEffect(() => {
    if (!open || projectTrusted !== undefined || !chatKey) return;
    let active = true;
    get<Permissions>('/api/permissions?key=' + encodeURIComponent(chatKey))
      .then(reply => { if (active) setData(reply); })
      .catch(() => { if (active) setError('Could not load permissions. Reopen to retry.'); });
    return () => { active = false; };
  }, [open, chatKey, projectTrusted]);
  useEffect(() => {
    setOpen(false);
    setConfirmFull(false);
    setData(null);
    setError("");
  }, [sessionId]);

  return <ComposerMenu title={tr("Permissions")} className="w-[23rem]" open={open}
    onOpenChange={next => {
      setOpen(next);
      setConfirmFull(false);
      setError("");
      setShowHistory(false);
    }}
    trigger={<button type="button" className="composer-chip"
      data-permission={!policy?.planning && mode === "default" ? "yolo" : undefined}
      aria-label={tr("Permissions") + " · " + chip} disabled={!mode || !sessionId}>
      <Icon className="size-3.5" />
      <span className="hidden sm:inline">{chip}</span>
      {mode && <ChevronDown className="size-3" />}
    </button>}>
    {confirmFull ? <div className="space-y-3 p-2">
      <h3 className="flex items-center gap-2 text-sm font-medium"><ShieldAlert className="size-4" />{tr("Enable full access?")}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {tr("Pi can change or delete files, run commands and send data outside this project without asking. Only enable this for work you trust.")}
      </p>
      <div className="flex gap-2">
        <Button size="sm" className="flex-1" variant="secondary" disabled={saving} onClick={() => setConfirmFull(false)}>{tr("Back")}</Button>
        <Button size="sm" className="flex-1" variant="destructive" disabled={locked}
          onClick={() => void changeMode("default")}>{tr("Enable full access")}</Button>
      </div>
    </div> : <>
      <h3 className="composer-menu-heading">
        {tr("Permissions")}
        <span className="ms-auto text-xs font-normal text-muted-foreground">{tr(label)}</span>
      </h3>
      {policy && <div role="group" aria-label={tr("Model tool calls for this session")}>
        {(Object.keys(toolModes) as ToolMode[]).filter(key => key === limitMode(limitMode(key, policy.workerLimit), policy.project?.limit) &&
          (key !== "readOnly" || mode === "readOnly")).map(key => {
          const title = toolModes[key];
          const selected = !policy.planning && mode === key;
          const ModeIcon = key === "readOnly" ? LockKeyhole : key === "ask" ? ShieldCheck : key === "request" ? ShieldQuestion : ShieldAlert;
          return <button key={key} type="button" className="composer-mode" aria-pressed={selected} disabled={locked}
            onClick={() => {
              if (selected) setOpen(false);
              else if (key === "default") setConfirmFull(true);
              else void changeMode(key);
            }}>
            <ModeIcon className="mt-0.5 size-4 shrink-0" />
            <span className="flex-1">{tr(title)}
              <span className="mt-0.5 block text-xs font-normal leading-relaxed text-muted-foreground">
                {key === "readOnly" ? tr("Only inspect project files and ask questions.") : key === "request" ? tr("Ask before tool calls, including file reads.") :
                  key === "ask" ? trusted === true
                    ? tr("Allow routine project edits and checks. Ask about risky or unrecognized actions.")
                    : tr("Allow file inspection. Ask before edits and commands until this project is trusted.")
                  : tr("Run enabled tools. Web and delegation still ask.")}
              </span>
            </span>
            {selected && <Check className="mt-0.5 size-4 shrink-0" />}
          </button>;
        })}
        {canPlan && <button type="button" className="composer-mode" aria-pressed={policy.planning}
          disabled={saving || running} onClick={() => { setOpen(false); void onCommand("/plan"); }}>
          <ListChecks className="mt-0.5 size-4 shrink-0" />
          <span className="flex-1">{tr(policy.planning ? "Exit plan mode" : "Plan mode")}
            <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
              {tr(policy.planning ? "Return to the previous mode without starting work." : "Inspect files and propose steps before editing.")}
            </span>
          </span>
          {policy.planning && <Check className="size-4" />}
        </button>}
      </div>}
      {policy?.project && <ProjectLimits key={policy.project.id + ":" + policy.project.revision}
        project={policy.project} locked={locked} onSave={saveLimit}/>}
      {decisions.length > 0 && <details className="mt-2 px-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground">{tr("Approved in this chat")} · {decisions.length}</summary>
        <div className="max-h-44 overflow-auto">{decisions.map(item =>
          <div key={item.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1"><strong>{item.tool}</strong><code className="block whitespace-pre-wrap break-all">{item.target}</code></div>
            <Button size="xs" variant="outline" disabled={saving} onClick={() => void revoke(item.id)}>{tr("Revoke")}</Button>
          </div>)}</div>
      </details>}
      {!!policy?.rememberedCount && <Button variant="ghost" size="sm" className="mt-1 w-full" disabled={saving || running}
        onClick={() => { setOpen(false); void onCommand("/forget-approvals"); }}>{tr("Forget approvals")} · {policy.rememberedCount}</Button>}
      <p className="px-2 py-1 text-xs leading-relaxed text-muted-foreground">
        {tr("Modes apply to this chat. Changing modes clears remembered approvals. Project trust controls which local resources Pi loads.")}
      </p>
      <details className="px-2 py-1 text-xs" open={showHistory}
        onToggle={event => setShowHistory(event.currentTarget.open)}>
        <summary className="cursor-pointer font-medium">{tr("Recent tool decisions")}</summary>
        <p className="my-2 text-muted-foreground">{tr("Up to 50 decisions from this session. Commands and file contents are omitted.")}</p>
        <div className="max-h-44 overflow-auto">
          {!history.length && <span className="text-muted-foreground">{tr("No recent decisions")}</span>}
          {history.map((item, index) => <div key={index} className="space-y-0.5 py-2">
            <div className="flex items-start gap-2">
              <code className="min-w-0 flex-1 break-all">{item.tool}</code>
              <span>{tr(item.outcome)}</span>
              <time className="text-muted-foreground">{new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
            </div>
            <p className="text-muted-foreground">{tr(toolModes[item.mode])}{item.reason && " · " + tr(item.reason)}</p>
          </div>)}
        </div>
      </details>
      {override !== undefined && <p className="px-2 py-1 text-xs text-muted-foreground">{tr("Trust set by")} {override ? "--approve" : "--no-approve"}.</p>}
    </>}
    {(running || saving) && <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
      {tr(saving ? "Saving…" : "Wait for Pi to finish to switch modes.")}
    </p>}
    {error && <p role="alert" className="p-2 text-xs text-destructive">{localMessage(error)}</p>}
  </ComposerMenu>;
}

function ProjectLimits({ project, locked, onSave }: {
  project: ProjectPolicy;
  locked: boolean;
  onSave: (project: ProjectPolicy, limit: AccessLimit | null, budget: number | null, blockedTools: string[], requireWorktree: boolean, sandboxShell: boolean, dailyBudget: number | null) => Promise<void>;
}) {
  const [limit, setLimit] = useState<AccessLimit | null>(project.limit);
  const [amount, setAmount] = useState(project.chatBudget?.toString() ?? "");
  const [daily, setDaily] = useState(project.dailyBudget?.toString() ?? "");
  const dailyBudget = daily.trim() ? Number(daily) : null;
  const budget = amount.trim() ? Number(amount) : null;
  const [sandboxShell, setSandboxShell] = useState(!!project.sandboxShell);
  const [requireWorktree, setRequireWorktree] = useState(!!project.requireWorktree);
  const savedTools = project.blockedTools ?? [];
  const [names, setNames] = useState(savedTools.join(", "));
  const blockedTools = [...new Set(names.split(/[,\s]+/).filter(Boolean))].sort();
  const changed = dailyBudget !== (project.dailyBudget ?? null) || sandboxShell !== !!project.sandboxShell || requireWorktree !== !!project.requireWorktree || limit !== project.limit || budget !== project.chatBudget ||
    JSON.stringify(blockedTools) !== JSON.stringify(savedTools);
  return <details className="mt-1 px-2 py-1 text-xs">
    <summary className="cursor-pointer font-medium">
      {tr("Project limits")} · {project.limit ? tr(toolModes[project.limit]) : tr("Inherit")}
      {project.sandboxShell && " · " + tr("Isolated shell")}
      {project.chatBudget !== null && " · $" + project.chatBudget}
      {project.dailyBudget != null && " · $" + project.dailyBudget + "/" + tr("day")}
    </summary>
    <div className="mt-3 grid gap-2">
      <div className="min-w-0">
        <p className="truncate font-medium">{project.name}</p>
        <p className="break-all text-muted-foreground">{project.path}</p>
      </div>
      {!project.editable && savedTools.length > 0 && <p className="break-all">{tr("Blocked tools")} · {savedTools.join(", ")}</p>}
      {!project.editable ? <p>{tr("Manage limits from the parent project chat.")}</p> :
        <form className="grid gap-2" onSubmit={e => { e.preventDefault(); void onSave(project, limit, budget, blockedTools, requireWorktree, sandboxShell, dailyBudget); }}>
          <div className="flex items-center justify-between gap-2">
            {tr("Maximum access")}
            <Select value={limit ?? "inherit"} disabled={locked}
              onValueChange={value => setLimit(value === "inherit" ? null : value as AccessLimit)}>
              <SelectTrigger aria-label={tr("Maximum access")} className="h-8 text-xs"><SelectValue/></SelectTrigger>
              <SelectContent>
                <SelectItem value="inherit">{tr("Inherit")}</SelectItem>
                {(["readOnly", "request", "ask"] as const).map(item =>
                  <SelectItem key={item} value={item}>{tr(toolModes[item])}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center justify-between gap-2">
            {tr("Require separate Git worktrees for subagent edits")}
            <input type="checkbox" checked={requireWorktree} disabled={locked} onChange={event => setRequireWorktree(event.target.checked)}/>
          </label>
          <label className="flex items-center justify-between gap-2">
            {tr("Sandbox agent shell commands")}
            <input type="checkbox" checked={sandboxShell} disabled={locked} onChange={event => setSandboxShell(event.target.checked)}/>
          </label>
          {sandboxShell && <p className="leading-relaxed text-muted-foreground">{tr("Requires local Docker with alpine:3.21 already installed. Commands use an offline Linux shell with a read-only project copy. Hidden files, links and build folders are excluded. Enabling this closes open terminals. Host shells, background commands and external tool calls are disabled. Pi file tools and loaded extension code still run locally.")}</p>}
          {requireWorktree && <p className="leading-relaxed text-muted-foreground">{tr("Shared-folder subagents become read-only. Worktrees start at the last commit and share system permissions.")}</p>}
          <label className="grid gap-1">
            {tr("Blocked tools")}
            <Input className="h-8 text-xs" disabled={locked} value={names} spellCheck={false}
              placeholder="bash, powershell, write" onChange={event => setNames(event.target.value)}/>
          </label>
          <p className="leading-relaxed text-muted-foreground">{tr("Exact tool names, separated by commas. Applies even in Full access. Blocking a shell closes its terminal tabs.")}</p>
          <label className="flex items-center justify-between gap-2">
            {tr("Budget per chat (USD)")}
            <Input className="h-8 w-28 text-xs" placeholder={tr("No limit")} disabled={locked}
              type="number" step="0.01" min="0.01" max="1000000" value={amount} onChange={e => setAmount(e.target.value)}/>
          </label>
          <p className="leading-relaxed text-muted-foreground">{tr("Applies to chats and subagents in this project. A lower limit restricts open chats. Raising it leaves their current mode unchanged.")}</p>
          {(limit === "readOnly" || project.limit === "readOnly") && <p>{tr("Read only stops interactive shells and allows routine project reads without asking.")}</p>}
          <label className="flex items-center justify-between gap-2">
            {tr("Daily project budget (USD)")}
            <Input className="h-8 w-28 text-xs" placeholder={tr("No limit")} disabled={locked}
              type="number" step="0.01" min="0.01" max="1000000" value={daily} onChange={e => setDaily(e.target.value)}/>
          </label>
          {daily && <p className="leading-relaxed text-muted-foreground">{tr("Counts new usage reported by project chats and subagents while enabled. Resets at 00:00 UTC. Missing prices pause new requests. Concurrent requests can exceed the estimate.")}</p>}
          {(amount || project.chatBudget) && <p className="leading-relaxed text-muted-foreground">{tr("Pauses when estimated spend reaches the limit or token usage cannot be priced. Each chat has its own budget. In-flight requests can overshoot and external charges are excluded.")}</p>}
          <Button type="submit" disabled={!changed || locked} size="sm">{tr("Save project limits")}</Button>
        </form>}
    </div>
  </details>;
}
