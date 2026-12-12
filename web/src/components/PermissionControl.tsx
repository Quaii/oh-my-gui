import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldQuestion, ShieldAlert, ChevronDown } from 'lucide-react';
import { effectiveToolSelection, toolModes, trustDefault, type ToolPolicy } from '../../../shared/permissions';
import { get, put } from '../lib/api';
import { Popover, PopoverTrigger, PopoverContent } from './ui/popover';
import { Skeleton } from './ui/skeleton';

type Permissions = {
  trust: { stored: boolean | null; default: string; requiresDecision: boolean };
  tools: { selection: string[] | null; active: string[] | null };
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
  const tools = effectiveToolSelection(data?.tools.selection);
  const mode = policy?.planning ? 'readOnly' : policy?.mode;
  const chip = mode ? toolModes[mode] : label;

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
        <button type="button" className="composer-chip" data-permission={trusted === false ? 'yolo' : undefined} aria-label={'Permissions: ' + label + (mode ? ', ' + chip : '')} disabled={loading && !data}>
          <Icon className="size-3.5" />
          {loading && !data ? <Skeleton className="h-3 w-16" /> : <span className="hidden sm:inline">{chip}</span>}
          <ChevronDown className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="permission-menu max-h-[min(80dvh,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl p-2">
        <div className="px-3 py-2">
          <h3 className="text-sm font-medium">Permissions</h3>
          {mode && <fieldset className="mt-2 space-y-1" disabled={saving || running || policy?.planning}>
            <legend className="sr-only">Model tool calls for this session</legend>
            {Object.entries(toolModes).map(([key, title]) => (
              <label key={key} className="flex items-start gap-2 rounded-md py-1 text-[13px]">
                <input className="mt-1 accent-primary" type="radio" name="tool-mode" value={key} checked={mode === key} onChange={() => void changeMode(key)} />
                <span>{title}<span className="block text-xs leading-relaxed text-muted-foreground">
                  {key === 'readOnly' ? 'Inspect files and ask questions.' :
                    key === 'ask' ? 'Approve commands, edits and external tools.' :
                    'Run enabled tools. Web and delegation still ask.'}
                </span></span>
              </label>
            ))}
            <p role="status" className="text-xs text-muted-foreground">{policy?.planning ? 'Send /plan to exit plan mode.' : running ? 'Wait for Pi to finish to switch modes.' : saving ? 'Saving…' : 'Resets to the preset on restart.'}</p>
          </fieldset>}
          {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
        </div>
        <div className="px-3 py-2 text-[13px]">
          <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">This project</span><span className="font-medium">{label}</span></div>
          <details className="text-muted-foreground">
          <summary className="cursor-pointer py-1.5">Trust and tools</summary>
          <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Default for new projects</span><span className="font-medium capitalize">{fallback}</span></div>
          <div className="flex items-center justify-between gap-3 py-1.5"><span className="shrink-0 text-muted-foreground">Default tools</span><span className="min-w-0 text-right font-medium [overflow-wrap:anywhere]">{tools.length ? tools.join(', ') : 'none'}</span></div>
          {data?.tools.active && <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Active in this session</span><span className="font-medium">{data.tools.active.length}</span></div>}
          <p className="mt-2 text-xs leading-relaxed">Trust controls project resources. Extensions and manual commands use your system permissions.</p>
          </details>
        </div>
        {override !== undefined && <p className="px-3 py-2 text-xs text-muted-foreground">Trust set by {override ? '--approve' : '--no-approve'}.</p>}
      </PopoverContent>
    </Popover>
  );
}
