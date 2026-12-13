import { localMessage, tr } from "@/lib/language";
import {LanguagePicker} from "./LanguagePicker";
import type { MouseEvent, ReactNode } from 'react';
import { X } from 'lucide-react';
import { Brand } from './Brand';
import { Button } from './ui/button';
import { post } from '../lib/api';

export function DesktopSetupFrame({ steps, current, busy, onCancel, children, allowCancelWhileBusy = false, panelClassName = '' }: {
  steps: string[]; current: number; busy: boolean; onCancel: () => void; children: ReactNode; allowCancelWhileBusy?: boolean; panelClassName?: string;
}) {
  const removing = !!window.__OMG_UNINSTALL__;
  const closeLabel = removing ? 'Close uninstaller' : window.__OMP_INSTALLER__ ? 'Cancel installation' : 'Close setup';
  const startDrag = (event: MouseEvent<HTMLElement>) => {
    if (!window.__OMP_CUSTOM_CHROME__ || event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button, a, input, textarea, select')) return;
    event.preventDefault();
    if (removing) {
      void import("@tauri-apps/api/core").then(({ invoke }) => invoke("removal_action", { action: "drag" })).catch(() => {});
    } else void post('/api/desktop/window', { action: 'drag' }).catch(() => {});
  };

  return <div className="desktop-setup-layout">
    {window.__OMP_CUSTOM_CHROME__ && <div className="desktop-setup-grab-area" aria-hidden="true" onMouseDown={startDrag} />}
    <aside className="desktop-setup-sidebar" aria-label={removing ? tr("Uninstall progress") : tr("Setup progress")}>
      <div className="desktop-setup-brand" onMouseDown={startDrag}><Brand /><div><strong>Oh My GUI</strong><span>{removing ? tr("Uninstall") : tr("Setup")}</span></div></div>
      <ol role="list">{steps.map((label, index) => <li key={label} data-state={index < current ? 'complete' : index === current ? 'current' : 'pending'} aria-current={index === current ? 'step' : undefined}>
        <span className="desktop-setup-step-marker" aria-hidden="true" />
        <span className="desktop-setup-step-label">{tr(label)}</span>
        {index < current && <span className="sr-only">{tr("Completed")}</span>}
      </li>)}</ol>
    </aside>
    <main className={`desktop-setup workspace-floating-surface ${panelClassName}`} aria-busy={busy}>
      <div className="desktop-setup-panel-header" onMouseDown={startDrag}><span className="min-w-0 flex-1 truncate">{tr(steps[current])}</span><LanguagePicker compact/><Button variant="ghost" size="icon-sm" disabled={busy && !allowCancelWhileBusy} aria-label={localMessage(closeLabel)} title={busy && !allowCancelWhileBusy ? tr("Wait for the current operation to finish") : localMessage(closeLabel)} onClick={onCancel}><X className="size-4" /></Button></div>
      {children}
    </main>
  </div>;
}
