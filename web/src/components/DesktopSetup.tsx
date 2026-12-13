import { tr, localMessage } from "@/lib/language";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { Onboarding } from "./Onboarding";
import { DesktopStarting } from "./DesktopStarting";
import { DesktopSetupFrame } from "./DesktopSetupFrame";
import { get, post } from "../lib/api";
import { revealDesktop } from "../lib/desktop";

type SetupStatus = { completed: boolean; available: boolean; version: string; installSupported: boolean };
export function DesktopSetup({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SetupStatus>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [replay, setReplay] = useState(false);

  async function refresh(signal?: AbortSignal) {
    setBusy(true);
    setError("");
    try {
      const value = await get<SetupStatus>("/api/desktop/setup?quick=1");
      if (signal?.aborted) return;
      setStatus(value);
      setReady(value.completed && value.available);
    } catch (error) { if (!signal?.aborted) setError((error as Error).message); }
    finally { if (!signal?.aborted) setBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, []);
  useEffect(() => {
    document.documentElement.dataset.desktopSetup = String(!ready || replay);
  }, [ready, replay]);
  useEffect(() => {
    if (status || error) return revealDesktop(status?.available ? "workspace" : "setup");
  }, [status, !!error]);
  useEffect(() => {
    if (!ready) return;
    const open = () => setReplay(true);
    window.addEventListener("omp:open-setup", open);
    return () => window.removeEventListener("omp:open-setup", open);
  }, [ready]);

  const close = async () => {
    if (busy) return;
    if (ready) setReplay(false);
    else await post("/api/desktop/window", { action: "close-confirmed" }).catch(error => setError(error.message));
  };
  useEffect(() => {
    if (!status && !error || status?.available) return;
    const request = () => void close();
    window.addEventListener("omp:close-requested", request);
    return () => window.removeEventListener("omp:close-requested", request);
  }, [status, busy, error]);

  async function repair() {
    setBusy(true);
    setError("");
    try {
      await post("/api/desktop/setup/install", {});
      window.location.reload();
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  }

  if (!status && !error) return <DesktopStarting />;
  if (!status?.available) {
    const install = !!status?.installSupported;
    return <DesktopSetupFrame steps={["Pi runtime"]} current={0} busy={busy} onCancel={close}>
      <section>
        <h1>{install ? tr("Install Pi") : status || error ? tr("Pi is unavailable") : tr("Checking Pi…")}</h1>
        {install && <p>{tr("Download Pi")} {status.version} {tr("and its tools for your Windows account.")}</p>}
        {error && <p role="alert" className="desktop-setup-feedback">{localMessage(error)}</p>}
      </section>
      <footer><Button disabled={busy} onClick={() => install ? repair() : refresh()}>
        {busy ? install ? tr("Installing Pi…") : tr("Checking…") : error ? tr("Retry") : install ? tr("Install Pi") : tr("Check again")}
      </Button></footer>
    </DesktopSetupFrame>;
  }

  const onboarding = !ready || replay;
  return <>
    <div inert={onboarding} className="h-full min-h-0">{children}</div>
    {onboarding && <Onboarding version={status.version} replay={replay}
      onDone={() => { setReady(true); setReplay(false); }} />}
  </>;
}
