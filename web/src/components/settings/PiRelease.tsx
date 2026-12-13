import { localMessage as translateJob, tr } from "@/lib/language";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { get, post } from "../../lib/api";
import { Button } from "../ui/button";
import { Notice } from "../ui/feedback";

type Update = { managed: boolean; running: boolean; detail?: string; ready?: string; error?: string };
const endpoint = "/api/desktop/pi-update";
type Status = "current" | "available" | "ahead";
type Release = { installed: string; latest: string; status: Status; cli: {version: string; status: Status} | null };

export function PiRelease({ version }: { version: string }) {
  const [result, setResult] = useState<Release>();
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  const [job, setJob] = useState<Update>();
  const [revision, setRevision] = useState(0);
  const [statusFailed, setStatusFailed] = useState(false);
  useEffect(() => {
    if (!window.__OMP_DESKTOP__) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const current = await get<Update>(endpoint);
        if (!active) return;
        setJob(current);
        setStatusFailed(false);
        if (current.running) timer = setTimeout(refresh, 900);
      } catch {
        if (active) setStatusFailed(true);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [revision]);

  async function install() {
    if (!job?.managed || job.running || !result || result.status !== "available") return;
    setError("");
    setJob({ managed: true, running: true, detail: "Starting Pi update…" });
    try {
      setJob(await post<Update>(endpoint, { action: "update", version: result.latest }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t start the update. Check the update status.");
    } finally { setRevision(value => value + 1); }
  }

  async function check() {
    setJob(current => current && { ...current, error: undefined });
    setChecking(true);
    setResult(undefined);
    setError("");
    try {
      setResult(await get<Release>("/api/runtime/pi-release"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t check for Pi updates. Try again.");
    } finally {
      setChecking(false);
    }
  }

  const canInstall = job?.managed && result?.status === "available" && !job.error && !error;
  return <section className="settings-card settings-card-stack">
    <div className="settings-card-row">
      <div>
        <h2 className="settings-heading-title">{tr("Pi SDK")} {result?.installed ?? version}</h2>
        <p className="settings-heading-description" role="status">
          {statusFailed ? tr("Couldn’t read the update status. Refresh to see whether Pi is still updating.") :
            job?.ready ? `Pi ${job.ready} · ${tr("Installed. Finish your chats, quit Oh My GUI and reopen it to use the update.")}` :
            job?.running ? translateJob(job.detail) :
            checking ? tr("Checking npm for the latest stable Pi release…") :
            result?.status === "available" ? job?.managed
              ? `Pi ${result.latest} · ${tr("Available after updating and reopening the app. Your CLI will not change.")}`
              : `Pi ${result.latest} · ${tr("Update Oh My GUI to get a newer bundled SDK.")}` :
            result?.status === "current" ? tr("You’re using the latest stable version of Pi.") :
            result?.status === "ahead" ? `${tr("Your SDK is newer than the stable release on npm.")} (${result.latest})` :
            tr("Chats use this version of Pi. Updating a separate CLI won’t change it.")}
        </p>
      </div>
      {statusFailed ? <Button type="button" size="sm" variant="outline" onClick={() => setRevision(value => value + 1)}>{tr("Refresh status")}</Button>
        : job?.ready || job?.running ? null
        : canInstall ? <Button type="button" size="sm" onClick={install}>{tr("Update Pi to")} {result.latest}</Button>
        : <Button type="button" size="sm" variant="outline" disabled={checking} onClick={check}>
        <RefreshCw aria-hidden="true" className={checking ? "motion-safe:animate-spin" : ""}/>
        {checking ? tr("Checking…") : error ? tr("Retry Pi check") : tr("Check Pi updates")}
      </Button>}
    </div>
    {result?.cli && result.cli.version !== result.installed && (
      <p className="text-sm text-muted-foreground" role="status">
        {tr("Separate Pi CLI")} {result.cli.version} · {result.cli.status === "available"
          ? `Pi ${result.latest} · ${tr("Available through your CLI package manager.")}`
          : result.cli.status === "ahead" ? tr("Newer than the stable npm release.") : tr("Up to date.")}
      </p>
    )}
    <Notice error={error || job?.error || ""}/>
  </section>;
}
