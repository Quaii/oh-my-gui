import { localMessage, tr } from "@/lib/language";

import { Empty } from "../ui/feedback";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { useRemote, Notice } from "./ManagementShared";
import { Button } from "../ui/button";
import { useUpdateStatus } from "../../lib/app-updates";
import { Download, RefreshCw } from "lucide-react";

export function AppVersion({ compact = false, release }: { compact?: boolean; release?: { version: string; desktop: boolean; platform: string; arch: string } | null }) {
  const remote = useRemote(release === undefined ? "/api/app-release" : null);
  const data = release ?? remote.data;
  const error = remote.error;
  if (compact) {
    return (
      <span className="shrink-0 whitespace-nowrap text-right text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Oh My GUI</span>{" "}
        {data?.version ?? (error ? tr("Unavailable") : "…")}
      </span>
    );
  }
  return (
    <div className="mb-6 font-sans">
      <h2 className="settings-heading-title">
        Oh My GUI{" "}
        {data ? (
          <span className="text-muted-foreground">{data.version}</span>
        ) : (
          tr("version")
        )}
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {!data ? (error || release === null ? "" : tr("Reading version…")) : data.desktop
          ? `Desktop · ${data.platform} · ${data.arch}`
          : tr("Web interface")}
      </p>
      <Notice error={error} />
    </div>
  );
}
export default function UpdatesPanel() {
  const { data, loading, error, refresh } = useRemote("/api/app-release");
  const updates = useUpdateStatus();
  const busy =
    updates.status &&
    ["checking", "downloading", "verifying", "installing"].includes(
      updates.status.phase,
    );
  return (
    <div className="settings-stack">
      <section className="settings-card">
        <AppVersion release={data} />
        {window.__OMP_DESKTOP__ ? (
          <>
            <p role="status" className="text-sm text-muted-foreground">
              {updates.status?.message || tr("Loading update status…")}
            </p>
            {updates.status?.lastChecked && (
              <p className="mt-2 text-xs text-muted-foreground">
                {tr("Last checked")}{" "}
                {new Date(updates.status.lastChecked).toLocaleString()}
              </p>
            )}
            {updates.status?.remindUntil &&
              updates.status.remindUntil > Date.now() && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {tr("Next reminder")}{" "}
                  {new Date(updates.status.remindUntil).toLocaleString()}
                </p>
              )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={!updates.status?.configured || !!busy}
                onClick={() => void updates.action("check")}
              >
                <RefreshCw className="size-4" />
                {tr("Check app updates")}
              </Button>
              {["available", "ready", "downloading", "verifying"].includes(
                updates.status?.phase || "",
              ) && (
                <Button
                  onClick={() =>
                    window.dispatchEvent(new Event("omp:show-update"))
                  }
                >
                  <Download className="size-4" />
                  {tr("View update")} {updates.status?.version}
                </Button>
              )}
            </div>
            {updates.status?.preferencesWarning && (
              <p role="status" className="mt-2 text-sm text-muted-foreground">{tr(updates.status.preferencesWarning)}</p>
            )}
            <Notice error={updates.error} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {tr("The web interface updates when its server is upgraded. Desktop update controls are available in the installed app.")}
          </p>
        )}
      </section>

      <section className="settings-card-stack">
        <h2 className="settings-heading-title">{tr("Changelog")}</h2>
        <Notice title={tr("Couldn’t load release information")} error={error} retry={refresh} />
        <SkeletonReveal loading={loading && !data} label={tr("Loading release notes")} skeleton={
          <div className="settings-card-stack">
            {[0, 1].map(i => <article key={i} className="settings-card">
              <Skeleton className="my-1 h-4 w-44"/>
              <div className="mt-4 space-y-4 pl-5">
                <Skeleton className="h-3.5 w-4/5"/>
                <Skeleton className="h-3.5 w-11/12"/>
                <Skeleton className="h-3.5 w-2/3"/>
              </div>
            </article>)}
          </div>
        }>
        <div className="settings-card-stack empty:hidden">
          {data && !data.releases?.length && <Empty title={tr("No release notes")}>{tr("There are no notes bundled with this build.")}</Empty>}
          {data?.releases?.map((release: any) => (
            <article
              key={release.version}
              className="settings-card"
            >
              <h3 className="font-medium">
                {release.version} · {localMessage(release.title)}
              </h3>
              <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
                {release.changes.map((change: string) => (
                  <li key={change}>{localMessage(change)}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        </SkeletonReveal>
      </section>
    </div>
  );
}
