import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, RefreshCw } from 'lucide-react';
import { Button } from './ui/button';
import { ThemeSelector } from './ui/theme-selector';
import { PiPresets, usePiPresets } from "./PiPresets";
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
  const presets = usePiPresets();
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
      await presets.save();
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

  if (status?.installSupported && !status.available) {
    const install = async () => {
      setBusy(true);
      setError("");
      try {
        await post("/api/desktop/setup/install", {});
        window.location.reload();
      } catch (error) {
        setError((error as Error).message);
        setBusy(false);
      }
    };
    return <DesktopSetupFrame steps={["Pi runtime"]} current={0} busy={busy} onCancel={() => void closeSetup()}>
      <section>
        <h1>Install Pi</h1>
        <p>Download Pi {status.version} and its tools for your Windows account.</p>
        {error && <p role="alert" className="desktop-setup-feedback">{error}</p>}
      </section>
      <footer><Button disabled={busy} onClick={() => void install()}>{busy ? "Installing Pi…" : error ? "Retry" : "Install Pi"}</Button></footer>
    </DesktopSetupFrame>;
  }

  return <><div hidden={!ready} className="h-full min-h-0">{activated && children}</div>{!ready && <DesktopSetupFrame steps={['Welcome', 'Pi runtime', 'Tools', 'Appearance']} current={step} busy={busy} onCancel={() => void closeSetup()}>
      <div key={step} className="desktop-setup-content">
      {step === 0 && <section>
        <h1 id="setup-title">Set up Oh My GUI</h1>
        <p>Choose your Pi tools and appearance.</p>
        <div className="desktop-setup-inset"><h2>Bring your work with you</h2><p>Existing Pi chats, providers and settings stay where they are. You can add a project from Home when you’re ready.</p></div>
      </section>}
      {step === 1 && <section>
        <h1 id="setup-title">Pi runtime</h1>
        <div className="desktop-setup-inset">
          <div className="flex items-center gap-3">{status?.available ? <Check className="size-5 shrink-0 text-primary" /> : <RefreshCw className="size-5 shrink-0 text-muted-foreground" />}<h2>{status?.available ? 'Pi is ready' : 'Pi runtime unavailable'}</h2></div>
          {status?.available ? <p>Pi {status.sdkVersion ?? status.version}{status.cli?.available ? " · CLI available" : ""}</p> : <p>Run setup again to restore Pi.</p>}
          <div className="desktop-setup-runtime-actions flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void refresh()} disabled={busy}><RefreshCw className="size-4" />Check again</Button>
            <Button variant="ghost" asChild><a href="https://github.com/badlogic/pi-mono" target="_blank" rel="noreferrer">About Pi</a></Button>
          </div>
        </div>
      </section>}
      {step === 2 && <section>
        <h1 id="setup-title">Choose your Pi tools.</h1>
        <p>Customize a preset now or later in Settings → Marketplace.</p>
        <div className="mt-4"><PiPresets state={presets} setup /></div>
      </section>}
      {step === 3 && <section>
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
        {step < 3 ? <Button onClick={() => setStep(value => value + 1)} disabled={busy || !status || (step === 2 && !presets.loaded && !presets.error) || (step === 1 && !status.available)}>Continue<ArrowRight className="size-4" /></Button> : <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => void finish(false)}>Open workspace</Button><Button disabled={busy} onClick={() => void finish(true)}>Connect a provider<ArrowRight className="size-4" /></Button></div>}
      </footer>
  </DesktopSetupFrame>}</>;
}
