import { hasUnsavedContextDrafts } from "../lib/context-drafts";
import { hasUnsavedHistoryDrafts } from "../lib/history-drafts";
import { tr, localMessage } from "@/lib/language";
import { hasQueuedDrafts } from "../lib/use-composer-queue";
import { useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { api, post } from "../lib/api";
import { hasPendingEditorChanges } from "../lib/editor-session";

export function DesktopLifecycle() {
  const [warning, setWarning] = useState<{ running: number | null; unsaved: boolean; names?: string[] }>();
  const [error, setError] = useState("");
  const [acting, setActing] = useState(false);
  const actionPending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    const close = async () => {
      if (checking || actionPending.current || document.documentElement.dataset.desktopSetup === "true") return;
      setError("");
      checking = true;
      let running: number | null = null;
      let names: string[] = [];
      try {
        const status = await api<{ running: {name: string}[] }>("/api/desktop/tray", {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2500)]),
        });
        running = status.running.length;
        names = status.running.slice(0, 3).map(row => row.name);
      } catch {
        // Let the user choose if the backend cannot confirm the window is idle.
      }
      try {
        if (controller.signal.aborted) return;
        const unsaved = hasPendingEditorChanges() || hasQueuedDrafts() || hasUnsavedHistoryDrafts() || hasUnsavedContextDrafts();
        if (running === 0 && !unsaved) await post("/api/desktop/window", { action: "close-confirmed" });
        else setWarning({ running, unsaved, names });
      } catch {
        setWarning({ running, unsaved: hasPendingEditorChanges() || hasQueuedDrafts() || hasUnsavedHistoryDrafts() || hasUnsavedContextDrafts() });
        setError("Activity changed or the window could not close. Review your work before quitting.");
      } finally {
        checking = false;
      }
    };
    window.addEventListener("omp:close-requested", close);
    return () => {
      controller.abort();
      window.removeEventListener("omp:close-requested", close);
    };
  }, []);
  async function action(action: "hide" | "close-confirmed") {
    if (actionPending.current) return;
    actionPending.current = true;
    setActing(true);
    setError("");
    try {
      await post("/api/desktop/window", { action, explicitQuit: action === "close-confirmed" });
      setWarning(undefined);
    } catch {
      setError("The window action failed. Please retry.");
    } finally {
      actionPending.current = false;
      setActing(false);
    }
  }
  const running = warning?.running;
  const minimize = window.__OMP_MINIMIZE_INSTEAD_OF_TRAY__ === true;

  return (
    <Dialog open={!!warning} onOpenChange={(open) => { if (!open && !actionPending.current) setWarning(undefined); }}>
      <DialogContent className="gap-3 p-4 sm:max-w-sm">
        <DialogHeader className="text-left">
          <DialogTitle>{tr("Quit Oh My GUI?")}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              <p>
                {running === null
                  ? tr("Quitting stops any running sessions.")
                  : running
                    ? `Quitting will stop ${running} running session${running === 1 ? "" : "s"}.`
                    : !warning?.unsaved && tr("Quitting closes the app.")}
                {running !== 0 && warning?.unsaved && " "}
                {warning?.unsaved && tr("Unsaved edits and attachments may be lost. Recovered messages will stay paused.")}
              </p>
              {!!warning?.names?.length && <p className="truncate" title={warning.names.join(", ")}>{warning.names.join(" · ")}</p>}
              <p>
                {minimize
                  ? tr("You can minimize the window to keep the app running instead.")
                  : tr("You can keep the app running in the tray instead.")}
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert">{localMessage(error)}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" disabled={acting} onClick={() => void action("hide")}>
            {minimize ? tr("Minimize") : tr("Keep in tray")}
          </Button>
          <Button
            variant="destructive"
            disabled={acting}
            onClick={() => void action("close-confirmed")}
          >
            {tr("Quit Oh My GUI")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
