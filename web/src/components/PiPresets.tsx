import { localMessage, tr } from "@/lib/language";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { useEffect, useState } from "react";
import { get, put } from "@/lib/api";
import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
import { featureKeys, features, presets, type Feature } from "../../../shared/presets";
import type { WebControlConfig } from "../../../shared/control";

type VersionedControl = WebControlConfig & { featuresVersion: string };

export function usePiPresets(onApplied?:()=>void) {
  const [saved, setSaved] = useState<Feature[] | null>(null);
  const [selected, setSelected] = useState<Feature[]>([]);
  const [featuresVersion, setFeaturesVersion] = useState("");
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    get<VersionedControl>("/api/control").then(config => {
      if (!active) return;
      setSelected(config.features ?? presets.Recommended);
      setSaved(config.features ?? presets.Recommended);
      setFeaturesVersion(config.featuresVersion);
    }).catch(error => { if (active) setError(error.message); })
      .finally(() => { if (active) setReloading(false); });
    return () => { active = false; };
  }, [attempt]);
  const retry = () => { setError(""); setUpdated(false); setReloading(true); setAttempt(value => value + 1); };
  const dirty = saved !== null && selected.join() !== saved.join();
  async function save() {
    if (!dirty) return;
    setBusy(true);
    setError("");
    try {
      if (reloading || !featuresVersion) throw Error("Reload Pi presets before saving.");
      const result = await put<VersionedControl>("/api/control", { features: selected, featuresVersion });
      setSaved(result.features ?? []);
      setFeaturesVersion(result.featuresVersion);
      setUpdated(true);
      onApplied?.();
    } catch (error) {
      setError((error as Error).message);
      throw error;
    } finally { setBusy(false); }
  }
  return { selected, setSelected, dirty, busy: busy || reloading, reloading, updated, save, error, retry, loaded: saved !== null };
}

const groups: { title: string; keys: Feature[] }[] = [
  { title: "Conversation", keys: ["planning", "questions", "tasks", "reduction"] },
  { title: "Permissions & safeguards", keys: ["approvals", "checkpoints", "history", "diagnostics"] },
  { title: "Background work", keys: ["background", "delegation", "parallel"] },
  { title: "Web & reference", keys: ["search", "guidance"] },
];

export function PiPresets({ state, setup = false }: { state: ReturnType<typeof usePiPresets>; setup?: boolean }) {
  const { selected, setSelected, busy, error, loaded } = state;
  function toggle(key: Feature, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(key);
    else next.delete(key);
    if (!next.has("delegation")) next.delete("parallel");
    setSelected(featureKeys.filter(key => next.has(key)));
  }
  const sections = setup ? [{title: "", keys: featureKeys}] : groups;
  if (!loaded && error) return <p role="alert" className="text-xs text-destructive">{localMessage(error)}</p>;
  return <SkeletonReveal loading={!loaded} label={tr("Loading presets")} skeleton={
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {Object.keys(presets).map(name => <Skeleton key={name} className="h-8 rounded-[var(--radius-control)]" style={{width: 24 + name.length * 7}}/>)}
      </div>
      <div className={setup ? "" : "preset-groups"}>
        {sections.map(({title, keys}) => <div key={title}>
        {title && <Skeleton className="mb-2 h-4 w-32"/>}
        {keys.map(key => <div key={key} className="flex items-center justify-between gap-4 py-2">
          <div className="flex-1 space-y-2 py-1"><Skeleton className="h-3 w-36"/><Skeleton className="h-3 w-4/5"/></div>
          <Skeleton className="h-4 w-7 rounded-full"/>
        </div>)}
        </div>)}
      </div>
    </div>
  }>
    {loaded && <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label={tr("Pi presets")} className="flex flex-wrap gap-1">
        {Object.entries(presets).map(([name, keys]) => {
          const active = selected.join() === keys.join();
          return <Button key={name} size="sm" variant={active ? "default" : "outline"} aria-pressed={active} disabled={busy} onClick={() => setSelected(keys)}>{tr(name)}</Button>;
        })}
      </div>
      {!setup && <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={busy || !state.dirty} onClick={() => void state.save().catch(() => {})}>{busy ? tr("Saving…") : tr("Save changes")}</Button>
        <span className="text-xs text-muted-foreground" role="status">{state.updated && !state.dirty ? tr("Saved. New sessions will use these features.") : tr("Applies to new sessions in Oh My GUI.")}</span>
      </div>}
    </div>
    <div className={setup ? "" : "preset-groups"}>
      {sections.map(({title, keys}) => <fieldset key={title} className="min-w-0">
        {title && <legend className="mb-1 text-sm font-semibold">{tr(title)}</legend>}
        {keys.map(key => <label key={key} className="flex cursor-pointer items-center justify-between gap-4 py-2">
          <span className="min-w-0 text-[13px] font-medium">{tr(features[key].title)}
            <span className="block text-xs font-normal leading-relaxed text-muted-foreground">{tr(features[key].detail)}</span>
          </span>
          <Switch size="sm" aria-label={tr(features[key].title)} disabled={busy || (key === "parallel" && !selected.includes("delegation"))}
            checked={selected.includes(key)} onCheckedChange={on => toggle(key, on)} />
        </label>)}
      </fieldset>)}
    </div>
    {!setup && error && <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-xs text-destructive">{localMessage(error)}</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={state.retry}>{tr("Discard preset changes and reload")}</Button>
    </div>}
    </div>}
  </SkeletonReveal>;
}
