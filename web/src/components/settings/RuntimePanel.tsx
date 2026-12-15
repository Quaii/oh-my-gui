import { tr, localMessage } from "@/lib/language";
import { useState, useSyncExternalStore, useEffect } from "react";
import { archiveDays, archivePolicyKey, restoreAutomaticArchives, subscribeSessionMeta, automaticArchiveCount } from "@/lib/sessionmeta";
import { get, post } from "@/lib/api";
import { BackupPanel } from "./BackupPanel";
import { PiRelease } from "./PiRelease";
import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { Button } from "@/components/ui/button";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { useRemote, Notice } from "./ManagementShared";
import { Cpu, Layers, RefreshCw, SlidersHorizontal } from "lucide-react";

export function RuntimePanel({ chatKey, children }: { chatKey: string | null; children?: import("react").ReactNode }) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  async function changeIdle(minutes: number) {
    setSaving(true);
    setProblem("");
    try {
      await post("/api/runtime/idle", { minutes });
      refresh();
    } catch (reason) { setProblem((reason as Error).message); }
    finally { setSaving(false); }
  }
  const { data, loading, error, refresh } = useRemote(chatKey ? `/api/runtime?key=${encodeURIComponent(chatKey)}` : "/api/runtime");
  return <div className="settings-stack">
    <div className="flex justify-end">
      <Button variant="outline" size="sm" onClick={refresh} disabled={loading}><RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />{tr("Refresh runtime")}</Button>
    </div>
    <Notice title={tr("Couldn’t load the installation details")} error={error} retry={refresh} />
    <SkeletonReveal loading={loading && !data} skeleton={<PanelSkeleton panel="runtime"/>} label={tr("Inspecting Pi runtime")}>
      {data && <div className="settings-stack">
        <div className="grid gap-[var(--space-content)] sm:grid-cols-3">{[{ label: "Pi runtime", value: data.version, icon: Cpu }, { label: "Live sessions", value: data.bridges.filter((b: any) => b.alive).length, icon: Layers }, { label: "Settings fields", value: data.settingCount ?? "Not reported", icon: SlidersHorizontal }].map(s => <div key={s.label} className="settings-card"><s.icon className="mb-4 size-5 text-muted-foreground" /><div className="text-[22px] font-semibold tracking-tight">{s.value}</div><div className="mt-1 text-xs text-muted-foreground">{s.label}</div></div>)}</div>
        {data.idleOptions && <section className="settings-card flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-40 flex-1">
            <label htmlFor="idle-window" className="text-sm font-medium">{tr("Release idle sessions")}</label>
            <p className="mt-1 text-xs text-muted-foreground">{tr("Free server memory after leaving a saved chat. Running tasks, pending decisions and unsaved conversations stay open.")}</p>
            {problem && <p role="alert" className="mt-2 text-xs text-destructive">{problem}</p>}
          </div>
          <select id="idle-window" className="rounded-lg bg-secondary px-3 py-2 text-sm" disabled={saving || loading}
            value={data.idleMinutes} onChange={event => void changeIdle(Number(event.target.value))}>
            {data.idleOptions.map((minutes: number) => <option key={minutes} value={minutes}>{minutes} min</option>)}
          </select>
        </section>}
        {data.diagnostics && <details className="settings-card">
          <summary className="cursor-pointer text-sm font-medium">{tr("Runtime diagnostics")}</summary>
          <p className="my-3 text-xs text-muted-foreground">{tr("Memory covers the local Pi server. The desktop window and shell processes are measured separately by your operating system.")}</p>
          <dl className="grid gap-2 text-sm">
            {Object.entries({
              "Server memory": data.diagnostics.serverRssMiB + " MiB",
              "JavaScript heap in use": data.diagnostics.heapUsedMiB + " MiB",
              "Server uptime": data.diagnostics.uptimeMinutes + " min",
              "Busy sessions": data.diagnostics.busySessions,
              "Waiting for input": data.diagnostics.waitingSessions,
              "Background jobs": data.diagnostics.backgroundJobs,
              "Environment": [data.diagnostics.platform, data.diagnostics.arch, data.diagnostics.runtime].join(" · "),
            }).map(([label, value]) => <div key={label} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{tr(label)}</dt><dd>{String(value)}</dd>
            </div>)}
          </dl>
          <Button className="mt-4" variant="secondary" size="sm" onClick={() => {
            const url = URL.createObjectURL(new Blob([JSON.stringify(data.diagnostics, null, 2)], { type: "application/json" }));
            const link = document.createElement("a");
            link.href = url;
            link.download = "oh-my-gui-diagnostics.json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
          }}>{tr("Export diagnostics")}</Button>
        </details>}
        <section className="settings-card settings-card-list"><dl>{[["Runtime", data.runtimeKind === "pi-sdk-in-process" ? "Pi SDK (in-process)" : data.executable], ["Optional CLI", data.cliVersion || "Not detected · Chats use the SDK"], ["CLI executable", data.executable], ["Agent directory", data.agentDir], ["Configuration", data.configPath], ["Platform", data.platform], ["Node.js", data.nodeVersion], ["Available settings", data.settingCount], ["Session messages", data.state?.messageCount ?? "Not reported"], ["Pending messages", data.state?.pendingMessageCount ?? "Not reported"]].map(([label, value]) => <div className="setting-row" key={label}><dt className="text-[13px] text-muted-foreground">{localMessage(label)}</dt><dd className="break-all text-[13px]">{String(value ?? "Not reported")}</dd></div>)}</dl></section>
        <PiRelease version={data.version}/>
      </div>}
    </SkeletonReveal>
    <StoragePolicy/>
    <BackupPanel/>
    {children}
  </div>;
}

function StoragePolicy() {
  type Usage = { label: string; files: number; bytes: number; partial: boolean };
  const [usage, setUsage] = useState<Usage[]>();
  const [scanning, setScanning] = useState(false);
  async function measure() {
    setScanning(true);
    setError("");
    try { setUsage(await get<Usage[]>("/api/storage-usage")); }
    catch { setError(tr("Could not measure storage.")); }
    finally { setScanning(false); }
  }
  const [days,setDays] = useState(archiveDays);
  const count = useSyncExternalStore(subscribeSessionMeta, automaticArchiveCount);
  const [size,setSize] = useState<number>();
  const [error,setError] = useState("");
  useEffect(() => {
    void navigator.storage?.estimate?.().then(info => setSize(info.usage)).catch(() => {});
  }, []);
  return <section className="settings-card grid gap-3 p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">{tr("Storage and archiving")}</h3>
      <Button size="sm" variant="secondary" disabled={scanning} onClick={measure}>
        {scanning ? tr("Measuring…") : tr("Measure disk usage")}
      </Button>
    </div>
    {usage && <dl className="grid gap-2" aria-live="polite">
      {usage.map(row => <div key={row.label} className="flex justify-between gap-2">
        <dt>{tr(row.label)}</dt>
        <dd className="text-muted-foreground tabular-nums">{row.files.toLocaleString()} {tr("files")} · {(row.bytes / 1048576).toFixed(1)} MiB {row.partial && tr("(partial)")}</dd>
      </div>)}
    </dl>}
    {size !== undefined && <p className="text-muted-foreground">{tr("Interface storage on this device")} · {(size / 1048576).toFixed(1)} MiB</p>}
    <label className="flex flex-wrap items-center justify-between gap-2">
      {tr("Automatically archive inactive chats")}
      <select className="rounded-lg bg-secondary px-3 py-2" value={days} onChange={event => {
        try {
          localStorage.setItem(archivePolicyKey,event.target.value);
          setDays(Number(event.target.value)); setError(""); window.dispatchEvent(new Event("omp:archive-policy"));
        } catch { setError(tr("Could not save this preference.")); }
      }}>
        <option value="0">{tr("Off")}</option>
        {[7,14,30,60,90,180].map(n => <option value={n} key={n}>{n} {tr("Days")}</option>)}
      </select>
    </label>
    <p className="text-xs text-muted-foreground">{tr("Archiving hides older chats from the sidebar. It keeps chat files on disk and skips pinned chats, drafts and pending work.")}</p>
    {count > 0 && <Button variant="outline" className="justify-self-start" onClick={restoreAutomaticArchives}>{tr("Restore automatically archived chats")} · {count}</Button>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
