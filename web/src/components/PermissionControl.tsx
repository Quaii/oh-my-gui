import { localMessage, tr } from "@/lib/language";
import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldQuestion, ShieldAlert, ChevronDown } from 'lucide-react';
import { toolModes, trustDefault, type ToolPolicy } from '../../../shared/permissions';
import { get, put } from '../lib/api';
import { Popover, PopoverTrigger, PopoverContent } from './ui/popover';
import { Skeleton } from './ui/skeleton';

type Permissions = {
  trust: { stored: boolean | null; default: string; requiresDecision: boolean };
};

export function PermissionControl({ projectTrusted, override, chatKey, sessionId, policy, running, onPendingChange }: {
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
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const trusted = projectTrusted ?? data?.trust.stored ?? null;
  const fallback = trustDefault(data?.trust.default) ?? 'ask';
  const label = trusted === true ? 'Trusted project' : trusted === false ? 'Project not trusted' : fallback === 'always' ? 'Trust: always' : fallback === 'never' ? 'Trust: never' : 'Trust: ask';
  const Icon = trusted === true ? ShieldCheck : trusted === false ? ShieldAlert : ShieldQuestion;
  const mode = policy?.planning ? 'readOnly' : policy?.mode;
  const chip = mode ? tr(toolModes[mode]) : tr(label);

  async function changeMode(value: string) {
    if (!chatKey || !sessionId || !policy || saving) return;
    setSaving(true);
    onPendingChange(true);
    setError('');
    try {
      await put('/api/permissions?key=' + encodeURIComponent(chatKey), { sessionId, mode: value });
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
      onPendingChange(false);
    }
  }

  async function load() {
    setLoading(true);
    try {
      const query = chatKey ? '?key=' + encodeURIComponent(chatKey) : '';
      setData(await get<Permissions>('/api/permissions' + query));
      setError('');
    } catch {
      setError('Could not load permissions. Reopen to retry.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); onPendingChange(false); }, []);

  return (
    <Popover open={open} onOpenChange={value => { setOpen(value); if (value) void load(); }}>
      <PopoverTrigger asChild>
        <button type="button" className="composer-chip" data-permission={mode === 'default' || trusted === false ? 'yolo' : undefined} aria-label={'Permissions: ' + label + (mode ? ', ' + chip : '')} disabled={!mode || (loading && !data)}>
          <Icon className="size-3.5" />
          {loading && !data ? <Skeleton className="h-3 w-16" /> : <span className="hidden sm:inline">{chip}</span>}
          {mode && <ChevronDown className="size-3" />}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="permission-menu max-h-[min(80dvh,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl p-2">
        <div className="px-3 py-2">
          <h3 className="text-sm font-medium">{tr("Permissions")}</h3>
          {mode && <fieldset className="mt-2 space-y-1" disabled={saving || running || policy?.planning}>
            <legend className="sr-only">{tr("Model tool calls for this session")}</legend>
            {Object.entries(toolModes).filter(([key])=>key!=="readOnly").map(([key, title]) => (
              <label key={key} className="flex items-start gap-2 rounded-md py-1 text-[13px]">
                <input className="mt-1 accent-primary" type="radio" name="tool-mode" value={key} checked={mode === key} onChange={() => void changeMode(key)} />
                <span>{tr(title)}<span className="block text-xs leading-relaxed text-muted-foreground">
                  {key === 'request' ? tr("Ask before using tools, including file reads.") :
                    key === 'ask' ? tr("Allow routine edits and basic checks in trusted projects. Ask before overwrites, sensitive changes and other commands.") :
                    tr("Run enabled tools. Web and delegation still ask.")}
                </span></span>
              </label>
            ))}
            {(policy?.planning || running || saving) && (
              <p role="status" className="text-xs text-muted-foreground">
                {policy?.planning ? tr("Send /plan to exit plan mode.") : running ? tr("Wait for Pi to finish to switch modes.") : tr("Saving…")}
              </p>
            )}
          </fieldset>}
          {error && <p role="alert" className="mt-2 text-xs text-destructive">{localMessage(error)}</p>}
        </div>
        {override !== undefined && <p className="px-3 py-2 text-xs text-muted-foreground">{tr("Trust set by")} {override ? tr("--approve") : '--no-approve'}.</p>}
      </PopoverContent>
    </Popover>
  );
}
