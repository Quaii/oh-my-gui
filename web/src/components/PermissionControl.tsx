import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldQuestion, ShieldAlert, ChevronDown } from 'lucide-react';
import { effectiveToolSelection, trustDefault, trustLaunchOverride } from '../../../shared/permissions';
import { get } from '../lib/api';
import { Popover, PopoverTrigger, PopoverContent } from './ui/popover';
import { Skeleton } from './ui/skeleton';

type Permissions = {
  trust: { stored: boolean | null; default: string; requiresDecision: boolean };
  tools: { selection: string[] | null; active: string[] | null };
};

/**
 * Displays Pi's authoritative permission surface: project trust and tool
 * selection. Pi has no approval modes; loading this control changes nothing.
 * Approval rules can be added by user-installed extensions (pi-permissions).
 */
export function PermissionControl({ launchFlags, chatKey, onPendingChange }: { launchFlags: string[]; chatKey?: string | null; onPendingChange: (pending: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Permissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const override = trustLaunchOverride(launchFlags);
  const stored = override ?? data?.trust.stored ?? null;
  const fallback = trustDefault(data?.trust.default) ?? 'ask';
  const label = stored === true ? 'Trusted project' : stored === false ? 'Project not trusted' : fallback === 'always' ? 'Trust: always' : fallback === 'never' ? 'Trust: never' : 'Trust: ask';
  const Icon = stored === true ? ShieldCheck : stored === false ? ShieldAlert : ShieldQuestion;
  const tools = effectiveToolSelection(data?.tools.selection);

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
        <button type="button" className="composer-chip" data-permission={stored === false ? 'yolo' : undefined} aria-label={'Permissions: ' + label} disabled={loading && !data}>
          <Icon className="size-3.5" />
          {loading && !data ? <Skeleton className="h-3 w-16" /> : <span className="hidden sm:inline">{label}</span>}
          <ChevronDown className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 max-w-[calc(100vw-24px)] rounded-xl p-2">
        <div className="px-3 py-2">
          <h3 className="text-sm font-medium">Permissions</h3>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Pi runs tools with your operating-system permissions. Project trust decides whether project extensions, skills and settings load; it is not a tool sandbox.</p>
        </div>
        <div className="px-3 py-2 text-[13px]">
          <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">This project</span><span className="font-medium">{label}</span></div>
          <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Default for new projects</span><span className="font-medium capitalize">{fallback}</span></div>
          <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Enabled tools</span><span className="font-medium">{tools.length ? tools.join(', ') : 'none'}</span></div>
          {data?.tools.active && <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Active in this session</span><span className="font-medium">{data.tools.active.length}</span></div>}
        </div>
        {override !== undefined && <p className="px-3 py-2 text-xs text-muted-foreground">A launch flag sets trust for this run ({override ? '--approve' : '--no-approve'}). Change it in Settings → Launch flags.</p>}
        <p className="px-3 py-2 text-xs leading-relaxed text-muted-foreground">Manage tools in Settings → Tools and trust in Settings → Interaction. Approval rules can be added with extensions such as pi-permissions from the marketplace.</p>
        {error && <p role="alert" className="px-3 py-2 text-xs text-destructive">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}
