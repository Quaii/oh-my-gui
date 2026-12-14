import { localMessage, tr } from "@/lib/language";
import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldQuestion, ShieldAlert, ChevronDown, Check, ListChecks, LockKeyhole } from 'lucide-react';
import { toolModes, trustDefault, type ToolPolicy } from '../../../shared/permissions';
import { get, post, put } from '../lib/api';
import { ComposerMenu } from './ComposerMenu';
import { Button } from './ui/button';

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
  useEffect(() => {
    if (!open || !chatKey || !sessionId || !policy?.rememberedCount) { setDecisions([]); return; }
    let current = true;
    post("/api/cmd", { key: chatKey, cmd: { type: "session_controls", sessionId, action: "approvals" } })
      .then(reply => { if (current && reply.ok) setDecisions(reply.data); })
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

  async function load() {
    try {
      const query = chatKey ? '?key=' + encodeURIComponent(chatKey) : '';
      setData(await get<Permissions>('/api/permissions' + query));
      setError('');
    } catch {
      setError('Could not load permissions. Reopen to retry.');
    }
  }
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
      if (next && projectTrusted === undefined) void load();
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
        {Object.entries(toolModes).filter(([key]) => key !== "readOnly").map(([key, title]) => {
          const selected = !policy.planning && mode === key;
          const ModeIcon = key === "ask" ? ShieldCheck : key === "request" ? ShieldQuestion : ShieldAlert;
          return <button key={key} type="button" className="composer-mode" aria-pressed={selected} disabled={locked}
            onClick={() => {
              if (selected) setOpen(false);
              else if (key === "default") setConfirmFull(true);
              else void changeMode(key);
            }}>
            <ModeIcon className="mt-0.5 size-4 shrink-0" />
            <span className="flex-1">{tr(title)}
              <span className="mt-0.5 block text-xs font-normal leading-relaxed text-muted-foreground">
                {key === "request" ? tr("Ask before tool calls, including file reads.") :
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
      {override !== undefined && <p className="px-2 py-1 text-xs text-muted-foreground">{tr("Trust set by")} {override ? "--approve" : "--no-approve"}.</p>}
    </>}
    {(running || saving) && <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
      {tr(saving ? "Saving…" : "Wait for Pi to finish to switch modes.")}
    </p>}
    {error && <p role="alert" className="p-2 text-xs text-destructive">{localMessage(error)}</p>}
  </ComposerMenu>;
}
