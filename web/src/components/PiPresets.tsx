import { useEffect, useState } from "react";
import { get, put } from "@/lib/api";
import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
import { featureKeys, features, presets, type Feature } from "../../../shared/presets";
import type { WebControlConfig } from "../../../shared/control";

export function usePiPresets(onApplied?:()=>void) {
  const [saved, setSaved] = useState<Feature[] | null>(null);
  const [selected, setSelected] = useState<Feature[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    let active = true;
    get<WebControlConfig>("/api/control").then(config => {
      if (!active) return;
      setSelected(config.features ?? presets.Recommended);
      setSaved(config.features ?? presets.Recommended);
    }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, []);
  const dirty = saved !== null && selected.join() !== saved.join();
  async function save() {
    if (!dirty) return;
    setBusy(true);
    setError("");
    try {
      const result = await put<WebControlConfig>("/api/control", { features: selected });
      setSaved(result.features ?? []);
      setUpdated(true);
      onApplied?.();
    } catch (error) {
      setError((error as Error).message);
      throw error;
    } finally { setBusy(false); }
  }
  return { selected, setSelected, dirty, busy, updated, save, error, loaded: saved !== null };
}

export function PiPresets({ state, setup = false }: { state: ReturnType<typeof usePiPresets>; setup?: boolean }) {
  const { selected, setSelected, busy, error, loaded } = state;
  function toggle(key: Feature, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(key);
    else next.delete(key);
    if (!next.has("delegation")) next.delete("parallel");
    setSelected(featureKeys.filter(key => next.has(key)));
  }
  if (!loaded) return <p role={error ? "alert" : "status"} className="text-xs text-muted-foreground">{error || "Loading presets…"}</p>;
  return <div className="space-y-3">
    <div role="group" aria-label="Pi presets" className="flex flex-wrap gap-1">
      {Object.entries(presets).map(([name, keys]) => {
        const active = selected.join() === keys.join();
        return <Button key={name} size="sm" variant={active ? "default" : "outline"} aria-pressed={active} disabled={busy} onClick={() => setSelected(keys)}>{name}</Button>;
      })}
    </div>
    <div className="divide-y divide-border">
      {featureKeys.map(key => <label key={key} className="flex cursor-pointer items-center justify-between gap-4 py-2">
        <span className="min-w-0 text-[13px] font-medium">{features[key].title}
          <span className="block text-xs font-normal leading-relaxed text-muted-foreground">{features[key].detail}</span>
        </span>
        <Switch size="sm" aria-label={features[key].title} disabled={busy || (key === "parallel" && !selected.includes("delegation"))}
          checked={selected.includes(key)} onCheckedChange={on => toggle(key, on)} />
      </label>)}
    </div>
    {!setup && <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" disabled={busy || !state.dirty} onClick={() => void state.save().catch(() => {})}>{busy ? "Saving…" : "Save changes"}</Button>
      <span className="text-xs text-muted-foreground" role="status">{state.updated && !state.dirty ? "Saved. New sessions will use these features." : "Applies to new sessions in Oh My GUI."}</span>
    </div>}
    {!setup && error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}
