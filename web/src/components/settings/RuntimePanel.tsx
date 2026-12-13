import { tr, localMessage } from "@/lib/language";
import { PiRelease } from "./PiRelease";
import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { Button } from "@/components/ui/button";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { useRemote, Notice } from "./ManagementShared";
import { Cpu, Layers, RefreshCw, SlidersHorizontal } from "lucide-react";

export function RuntimePanel({ chatKey, children }: { chatKey: string | null; children?: import("react").ReactNode }) {
  const { data, loading, error, refresh } = useRemote(chatKey ? `/api/runtime?key=${encodeURIComponent(chatKey)}` : "/api/runtime");
  return <div className="settings-stack">
    <div className="flex justify-end">
      <Button variant="outline" size="sm" onClick={refresh} disabled={loading}><RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />{tr("Refresh runtime")}</Button>
    </div>
    <Notice title={tr("Couldn’t load the installation details")} error={error} retry={refresh} />
    <SkeletonReveal loading={loading && !data} skeleton={<PanelSkeleton panel="runtime"/>} label={tr("Inspecting Pi runtime")}>
      {data && <div className="settings-stack">
        <div className="grid gap-[var(--space-content)] sm:grid-cols-3">{[{ label: "Pi runtime", value: data.version, icon: Cpu }, { label: "Live sessions", value: data.bridges.filter((b: any) => b.alive).length, icon: Layers }, { label: "Settings fields", value: data.settingCount ?? "Not reported", icon: SlidersHorizontal }].map(s => <div key={s.label} className="settings-card"><s.icon className="mb-4 size-5 text-muted-foreground" /><div className="text-[22px] font-semibold tracking-tight">{s.value}</div><div className="mt-1 text-xs text-muted-foreground">{s.label}</div></div>)}</div>
        <section className="settings-card settings-card-list"><dl>{[["Runtime", data.runtimeKind === "pi-sdk-in-process" ? "Pi SDK (in-process)" : data.executable], ["Optional CLI", data.cliVersion || "Not detected · Chats use the SDK"], ["CLI executable", data.executable], ["Agent directory", data.agentDir], ["Configuration", data.configPath], ["Platform", data.platform], ["Node.js", data.nodeVersion], ["Available settings", data.settingCount], ["Session messages", data.state?.messageCount ?? "Not reported"], ["Pending messages", data.state?.pendingMessageCount ?? "Not reported"]].map(([label, value]) => <div className="setting-row" key={label}><dt className="text-[13px] text-muted-foreground">{localMessage(label)}</dt><dd className="break-all text-[13px]">{String(value ?? "Not reported")}</dd></div>)}</dl></section>
        <PiRelease version={data.version}/>
      </div>}
    </SkeletonReveal>
    {children}
  </div>;
}
