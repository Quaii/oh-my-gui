import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, RefreshCw } from 'lucide-react';
import { Button } from './ui/button';
import { ThemeSelector } from './ui/theme-selector';
import { DesktopSetupFrame } from './DesktopSetupFrame';
import { APP_THEMES, applyTheme, getTheme } from '../lib/theme';
import { get, post } from '../lib/api';
import { navigate } from '../lib/route';
import { revealDesktop } from '../lib/desktop';

type SetupStatus = { completed: boolean; available: boolean; version: string | null; sdkVersion?: string; runtimeKind?: string; executable: string; cli?: { available: boolean; version: string | null }; installSupported: boolean };

export function DesktopSetup({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [ready, setReady] = useState(false);
  const [activated, setActivated] = useState(false);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [theme, setTheme] = useState(getTheme);

  async function refresh(initial = false) {
    setBusy(true); setError('');
    try {
      const value = await get<SetupStatus>('/api/desktop/setup');
      setStatus(value);
      if (initial && value.completed && value.available) { setActivated(true); setReady(true); }
    } catch (error: any) { setError(error.message); }
    finally { setBusy(false); }
  }

  useEffect(() => { void refresh(true); }, []);
  const setupLoaded = !!status || !!error;
  useEffect(() => {
    document.documentElement.dataset.desktopSetup = String(!ready);
    if (ready || setupLoaded) return revealDesktop(ready ? 'workspace' : 'setup');
    let cancelReveal: (() => void) | undefined;
    const timer = setTimeout(() => { cancelReveal = revealDesktop('setup'); }, 1200);
    return () => { clearTimeout(timer); cancelReveal?.(); };
  }, [setupLoaded, ready]);

  async function closeSetup() {
    if (busy) return;
    if (activated) setReady(true);
    else await post('/api/desktop/window', { action: 'close-confirmed' }).catch(error => setError(error.message));
  }

  useEffect(() => {
    if (ready) return;
    const close = () => void closeSetup();
    window.addEventListener('omp:close-requested', close);
    return () => window.removeEventListener('omp:close-requested', close);
  }, [ready, busy, activated]);

  async function finish(providers: boolean) {
    setBusy(true); setError('');
    try {
      await post('/api/desktop/setup', {});
      if (providers) {
        localStorage.setItem('ompfe.settings.panel', 'providers');
        window.dispatchEvent(new Event('omp:settings-panel'));
        navigate('/settings');
      }
      setActivated(true); setReady(true);
    } catch (error: any) { setError(error.message); }
    finally { setBusy(false); }
  }

  return <><div hidden={!ready} className="h-full min-h-0">{activated && children}</div>{!ready && <DesktopSetupFrame steps={['Welcome', 'Pi runtime', 'Appearance']} current={step} busy={busy} onCancel={() => void closeSetup()}>
      <div key={step} className="desktop-setup-content">
      {step === 0 && <section>
        <h1 id="setup-title">Set up Oh My GUI</h1>
        <p>Connect your agent and choose your appearance.</p>
        <div className="desktop-setup-inset"><h2>Bring your work with you</h2><p>Existing Pi chats, providers and settings stay where they are. You can add a project from Home when you’re ready.</p></div>
      </section>}
      {step === 1 && <section>
        <h1 id="setup-title">Connect your agent.</h1>
        <p>The Pi SDK is bundled with Oh My GUI and runs in-process. No separate runtime download is needed.</p>
        <div className="desktop-setup-inset">
          <div className="flex items-center gap-3">{status?.available ? <Check className="size-5 shrink-0 text-primary" /> : <RefreshCw className="size-5 shrink-0 text-muted-foreground" />}<h2>{status?.available ? 'Pi is ready' : 'Pi runtime unavailable'}</h2></div>
          {status?.available ? <><p>Pi SDK {status.sdkVersion ?? status.version} (in-process)</p><p className="text-xs text-muted-foreground">{status.cli?.available ? `Pi CLI ${status.cli.version} · ${status.executable}` : 'Pi CLI not found (optional; used for native maintenance operations).'}</p></> : <p>The bundled Pi SDK could not be loaded. Reinstall Oh My GUI, then check again.</p>}
          <div className="desktop-setup-runtime-actions flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void refresh()} disabled={busy}><RefreshCw className="size-4" />Check again</Button>
            <Button variant="ghost" asChild><a href="https://github.com/badlogic/pi-mono" target="_blank" rel="noreferrer">About Pi</a></Button>
          </div>
        </div>
      </section>}
      {step === 2 && <section>
        <h1 id="setup-title">Make it yours.</h1>
        <p>Choose a starting theme. Every detail can be changed in Appearance later.</p>
        <div className="desktop-setup-themes"><ThemeSelector className="grid grid-cols-3 gap-5 p-2" itemClassName="w-full" themes={APP_THEMES} value={theme} onChange={value => { setTheme(value); applyTheme(value); }} /></div>
        <p className="text-xs">Next, connect a provider in Settings or continue with your existing configuration. No model requests are made during setup.</p>
      </section>}
      {!status && <Button variant="outline" className="mt-5" onClick={() => void refresh()} disabled={busy}>{busy ? 'Checking setup…' : 'Retry connection'}</Button>}
      </div>
      {error && <p role="alert" className="desktop-setup-feedback text-destructive">{error}</p>}
      <footer className="desktop-setup-navigation">
        <Button variant="ghost" onClick={() => setStep(value => value - 1)} disabled={busy || step === 0}><ArrowLeft className="size-4" />Back</Button>
        {step < 2 ? <Button onClick={() => setStep(value => value + 1)} disabled={busy || !status || (step === 1 && !status.available)}>Continue<ArrowRight className="size-4" /></Button> : <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => void finish(false)}>Open workspace</Button><Button disabled={busy} onClick={() => void finish(true)}>Connect a provider<ArrowRight className="size-4" /></Button></div>}
      </footer>
  </DesktopSetupFrame>}</>;
}
