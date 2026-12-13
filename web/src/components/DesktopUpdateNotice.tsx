import { tr, localMessage } from "@/lib/language";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { useUpdateStatus } from "../lib/app-updates";
import { hasPendingEditorChanges } from "../lib/editor-session";
import { Download, RefreshCw } from "lucide-react";
import { Markdown } from "./Markdown";

export function DesktopUpdateNotice() {
  const { status, error, action } = useUpdateStatus();
  const [open, setOpen] = useState(false),
    [guard, setGuard] = useState("");
  useEffect(() => {
    const show = () => {
      setOpen(true);
      setGuard("");
    };
    window.addEventListener("omp:show-update", show);
    return () => window.removeEventListener("omp:show-update", show);
  }, []);
  useEffect(() => {
    if (!status?.configured) return;
    const check = () => {
      if (document.documentElement.dataset.desktopSetup !== "true")
        void action("check", true);
    };
    const first = setTimeout(check, 1500),
      timer = setInterval(check, 60 * 60 * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [status?.configured]);
  const busy = ["downloading", "verifying", "installing"].includes(
    status?.phase || "",
  );
  async function install() {
    if (hasPendingEditorChanges()) {
      setGuard("Save your editor changes before installing the update.");
      return;
    }
    setGuard("");
    await action("install");
  }
  const progress = status?.total
    ? Math.min(100, Math.floor(((status.downloaded || 0) / status.total) * 100))
    : undefined;
  return (
    <>
      {status?.notify &&
        !open &&
        document.documentElement.dataset.desktopSetup !== "true" && (
          <aside
            className="desktop-update-notice workspace-floating-surface"
            aria-label={tr("App update")}
          >
            <p className="text-sm font-medium">
              Oh My GUI {status.version} {tr("is available")}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setOpen(true)}>
                {tr("View update")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void action("remind")}
              >
                {tr("Remind me tomorrow")}
              </Button>
            </div>
          </aside>
        )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (status?.phase !== "installing") setOpen(value);
        }}
      >
        <DialogContent className="desktop-update-dialog">
          <DialogTitle>
            {tr("Update Oh My GUI")}{status?.version ? ` to ${status.version}` : ""}
          </DialogTitle>
          <DialogDescription>
            {tr("Install the latest version and restart. Your chats and settings are kept.")}
          </DialogDescription>
          {status?.notes && (
            <div
              className="max-h-56 overflow-y-auto text-sm leading-relaxed text-muted-foreground"
              aria-label={tr("Release notes")}
            >
              <Markdown text={status.notes} />
            </div>
          )}
          <p role="status" className="text-sm">
            {status?.message || tr("Loading update…")}
          </p>
          {status?.phase === "downloading" && (
            <div
              role="progressbar"
              aria-label={tr("Update download")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              className="h-1.5 overflow-hidden rounded bg-primary/20"
            >
              <div
                className="h-full bg-primary"
                style={{
                  width: progress === undefined ? "25%" : progress + "%",
                }}
              />
            </div>
          )}
          {(error || guard) && (
            <p role="alert" className="text-sm text-destructive">
              {guard || localMessage(error)}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="ghost"
              disabled={busy || !status?.version}
              onClick={() => {
                void action("remind");
                setOpen(false);
              }}
            >
              {tr("Remind me tomorrow")}
            </Button>
            {status?.phase === "ready" ? (
              <Button onClick={() => void install()}>
                <RefreshCw className="size-4" />
                {tr("Install and restart")}
              </Button>
            ) : (
              <Button
                disabled={busy || status?.phase === "disabled" || !status}
                onClick={() =>
                  void action(
                    status?.phase === "available" ? "download" : "check",
                  )
                }
              >
                <Download className="size-4" />
                {busy
                  ? status?.phase === "installing"
                    ? tr("Restarting…")
                    : tr("Preparing update…")
                  : status?.phase === "available"
                    ? tr("Update now")
                    : tr("Check again")}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
