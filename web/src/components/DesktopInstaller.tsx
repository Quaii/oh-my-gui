import { localMessage, tr } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Copy, Download, LoaderCircle } from "lucide-react";
import { DesktopSetupFrame } from "./DesktopSetupFrame";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "./ui/dialog";
import { get, post } from "../lib/api";
import {
  INSTALL_STEPS,
  type InstallMode,
  type InstallProgress,
} from "../../../shared/install-progress";
import { revealDesktop } from "../lib/desktop";

type InstallerStatus = {
  destination: string;
  mode: InstallMode;
  version: string;
  previousVersion?: string;
  installed: boolean;
  installing: boolean;
  requiresAppClose?: boolean;
  progress?: InstallProgress;
};

const installerCopy = {
  install: { start: "Install Oh My GUI", done: "Installation complete", busy: "Installing…" },
  update: { start: "Update Oh My GUI", done: "Update complete", busy: "Updating…" },
  reinstall: { start: "Reinstall Oh My GUI", done: "Reinstall complete", busy: "Reinstalling…" },
  replace: { start: "Replace Oh My GUI", done: "Replacement complete", busy: "Replacing…" },
} satisfies Record<InstallMode, { start: string; done: string; busy: string }>;

export function DesktopInstaller() {
  const [status, setStatus] = useState<InstallerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [confirmAppClose, setConfirmAppClose] = useState(false);
  const [exitQueued, setExitQueued] = useState(false);
  const exitAfterInstall = useRef(false);
  const [error, setError] = useState("");
  const [copiedError, setCopiedError] = useState("");
  const load = () =>
    get<InstallerStatus>("/api/desktop/installer")
      .then(next => { setError(""); setStatus(next); })
      .catch((error) => setError(error.message));
  useEffect(() => {
    void load();
    return revealDesktop("installer");
  }, []);

  useEffect(() => {
    if (!busy) return;
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await get<InstallerStatus>("/api/desktop/installer");
        if (active) setStatus(value);
      } catch (error: any) {
        if (active) setError("Progress update unavailable: " + error.message);
      } finally {
        if (active) timer = setTimeout(poll, 300);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [busy]);
  const current = status?.installed
    ? INSTALL_STEPS.length - 1
    : Math.max(
        0,
        INSTALL_STEPS.findIndex((step) => step.id === status?.progress?.stage),
      );
  const verified = status?.progress?.totalBytes
    ? Math.min(
        100,
        Math.floor(
          ((status.progress.bytes || 0) / status.progress.totalBytes) * 100,
        ),
      )
    : null;
  const mode = status?.mode ?? "install";
  const copy = installerCopy[mode];
  const freshInstall = mode === "install";
  const launchLabel = freshInstall ? "Open setup" : "Open Oh My GUI";
  const steps = INSTALL_STEPS.map(step => step.id === "complete" ? launchLabel : step.label);
  const installerError = error || status?.progress?.error;
  const installDetail = exitQueued
    ? "This window will close when the current installation step finishes."
    : busy
      ? status?.progress?.stage === "package" && verified !== null
        ? `${tr("Checking package:")} ${verified}%`
        : status?.progress?.detail || "Starting installation…"
      : status?.progress?.runtimeVersion
        ? status.progress.runtimeWarning || `Pi ${status.progress.runtimeVersion} · ${tr("Verified")}`
        : "";

  async function close() {
    try {
      await post("/api/desktop/window", { action: "close-confirmed" });
    } catch (error: any) {
      setError(error.message);
    }
  }

  function requestExit() {
    setConfirmAppClose(false);
    if (busy || (started && !status?.installed)) setConfirmExit(true);
    else void close();
  }
  useEffect(() => {
    window.addEventListener("omp:close-requested", requestExit);
    return () => window.removeEventListener("omp:close-requested", requestExit);
  }, [busy, started, status?.installed]);

  async function action(kind: "install" | "launch", closeRunningApp = false) {
    setBusy(true);
    setError("");
    if (kind === "install") setStarted(true);
    try {
      const next = await post<InstallerStatus>("/api/desktop/installer", { action: kind, closeRunningApp });
      setStatus(next);
      if (next.requiresAppClose && !exitAfterInstall.current) setConfirmAppClose(true);
      if (kind === "launch") await close();
    } catch (error: any) {
      setError(error.message);
    } finally {
      setBusy(false);
      if (exitAfterInstall.current) await close();
    }
  }

  function confirmClose() {
    setConfirmExit(false);
    if (busy) {
      // NSIS owns file replacement and uninstall registration. Do not terminate
      // it midway through those writes; honor the exit at the safe boundary.
      exitAfterInstall.current = true;
      setExitQueued(true);
    } else void close();
  }

  return (
    <>
      <DesktopSetupFrame
        steps={steps}
        current={current}
        busy={busy}
        allowCancelWhileBusy
        onCancel={requestExit}
        panelClassName="desktop-installer"
      >
        <section>
          <h1 id="installer-title">
            {status?.installed ? localMessage(copy.done) : localMessage(copy.start)}
          </h1>
          <p>
            {status?.installed
              ? freshInstall ? tr("Choose your Pi tools and connect a provider.") : tr("Oh My GUI is ready to open.")
              : freshInstall ? tr("Setup checks for the latest compatible Pi and installs it for your Windows account.")
                : tr("Setup checks for Pi updates and installs them. Your chats and settings stay in place.")}
          </p>
          <div className="desktop-setup-inset desktop-installer-progress">
            <div className="flex items-center gap-3">
              {busy ? (
                <LoaderCircle className="size-5 animate-spin text-primary motion-reduce:animate-none" />
              ) : status?.installed ? (
                <Check className="size-5 text-primary" />
              ) : (
                <Download className="size-5 text-muted-foreground" />
              )}
              <h2>
                {exitQueued
                  ? tr("Finishing safely…")
                  : busy
                    ? localMessage(steps[current])
                    : status?.installed
                      ? tr("Installed in")
                      : freshInstall ? tr("Install location") : tr("Current install location")}
              </h2>
            </div>
            <p className="desktop-path" title={status?.destination}>
              {status?.destination || tr("Checking installation location…")}
            </p>
            {status && <p>{tr("Version")} {!status.installed && status.previousVersion && status.previousVersion !== status.version
              ? `${status.previousVersion} → ${status.version}` : status.version}</p>}
            {installDetail && <p className="wrap-anywhere" title={localMessage(installDetail)}>{localMessage(installDetail)}</p>}
            {(started || status?.installed) && (
              <div className="mt-2 space-y-1" aria-live="polite">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{tr("Installation stages completed")}</span>
                  <span>
                    {current} {tr("of")} {INSTALL_STEPS.length - 1}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={tr("Installation stages completed")}
                  aria-valuemin={0}
                  aria-valuemax={INSTALL_STEPS.length - 1}
                  aria-valuenow={current}
                  className="h-1.5 overflow-hidden rounded bg-primary/20"
                >
                  <div
                    className="h-full origin-left bg-primary"
                    style={{
                      transform: `scaleX(${current / (INSTALL_STEPS.length - 1)})`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </section>
        {installerError && (
          <div className="desktop-installer-error">
            <p role="alert" className="line-clamp-2 wrap-anywhere" title={localMessage(installerError)}>{localMessage(installerError)}</p>
            <Button variant="ghost" size="icon-sm" className="shrink-0"
              aria-label={copiedError === installerError ? tr("Error details copied") : tr("Copy error details")}
              title={copiedError === installerError ? tr("Copied") : tr("Copy error details")}
              onClick={() => void navigator.clipboard.writeText(installerError).then(
                () => setCopiedError(installerError),
                () => setCopiedError(""),
              )}>
              {copiedError === installerError ? <Check className="size-4" /> : <Copy className="size-4" />}
            </Button>
          </div>
        )}
        <footer>
          {!status && error ? (
            <Button variant="outline" onClick={() => void load()}>
              {tr("Retry")}
            </Button>
          ) : (
            <Button
              disabled={busy || !status || exitQueued}
              onClick={() =>
                void action(status?.installed ? "launch" : "install")
              }
            >
              {busy
                ? status?.installed
                  ? tr("Opening…")
                  : localMessage(copy.busy)
                : status?.installed
                  ? localMessage(launchLabel)
                  : localMessage(copy.start)}
              <ArrowRight className="size-4" />
            </Button>
          )}
        </footer>
      </DesktopSetupFrame>
      <Dialog open={confirmAppClose && !confirmExit} onOpenChange={setConfirmAppClose}>
        <DialogContent className="desktop-installer-confirm" showCloseButton={false}>
          <DialogTitle>{tr("Close Oh My GUI to continue?")}</DialogTitle>
          <DialogDescription>
            {tr("Closing the app will interrupt running tasks and discard unsaved changes. Cancel to save your work or wait for tasks to finish.")}
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" autoFocus onClick={() => setConfirmAppClose(false)}>{tr("Cancel")}</Button>
            <Button onClick={() => {
              setConfirmAppClose(false);
              void action("install", true);
            }}>{tr("Close Oh My GUI and continue")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmExit} onOpenChange={setConfirmExit}>
        <DialogContent
          className="desktop-installer-confirm"
          showCloseButton={false}
        >
          <DialogTitle>
            {busy ? tr("Close when finished?") : tr("Exit installer?")}
          </DialogTitle>
          <DialogDescription>
            {busy
              ? tr("The installer will close after this step finishes. Oh My GUI won’t open.")
              : status?.installed
                ? tr("Oh My GUI is installed. Close this window without opening setup?")
                : tr("Exit the installer? You can run it again to retry.")}
          </DialogDescription>
          <DialogFooter>
            <Button
              variant="outline"
              autoFocus
              onClick={() => setConfirmExit(false)}
            >
              {busy ? tr("Keep installing") : tr("Stay here")}
            </Button>
            <Button onClick={confirmClose}>
              {busy ? tr("Finish and exit") : tr("Exit installer")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
