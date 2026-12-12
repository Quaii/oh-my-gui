import {SettingsFilter} from "./SettingsHeading";
import { Check } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { ToolsSkeleton } from "@/components/ui/loading-shapes";
import { useEffect, useMemo, useState } from "react";
import { get } from "../../lib/api";
import { Empty, Group } from "./Controls";
import { ConfigList } from "./ConfigList";
import type { Setting } from "../../lib/settings";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { Input } from "@/components/ui/input";
import { effectiveToolSelection, toggleToolSelection } from "../../../../shared/permissions";

interface BuiltinTool {
  name: string;
  description: string;
  defaultEnabled: boolean;
}

export function ToolsPanel({
  settings,
  settingsLoading=false,
  chatKey,
  onSave,
  onReset,
}: {
  settings: Setting[];
  settingsLoading?:boolean;
  chatKey: string | null;
  onSave: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
}) {
  const [tools, setTools] = useState<BuiltinTool[]>([]);
  const [live, setLive] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    get<{ tools: BuiltinTool[]; live: string[] | null }>(`/api/tools${chatKey ? `?key=${encodeURIComponent(chatKey)}` : ""}`)
      .then((r) => {
        setTools(r.tools ?? []);
        setLive(r.live ?? null);
      })
      .catch((e) => setErr(String(e?.message ?? e)))
      .finally(() => setLoading(false));
  }, [chatKey]);

  const byKey = useMemo(() => new Map(settings.map((s) => [s.key, s])), [settings]);
  const selection = byKey.get("defaultTools")?.value;
  const enabled = new Set(effectiveToolSelection(selection));
  const filtered = tools.filter((t) => !q || `${t.name} ${t.description}`.toLowerCase().includes(q.toLowerCase()));
  const behavior = settings.filter((s) => s.key.startsWith("codemode."));

  return (
    <div className="settings-stack">
      <div className="settings-toolbar flex flex-wrap items-center gap-3">
        <SettingsFilter
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search tools…"
          aria-label="Search tools"
          
        />
        <span className="settings-status">{tools.length} built-in tools{live ? ` · ${live.length} active in this session` : ""}</span>
      </div>

      {err && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">{err}</div>}

      <SkeletonReveal loading={loading || settingsLoading} skeleton={<ToolsSkeleton/>} label="Loading available tools">
        <div className="settings-stack"><div><h2 className="settings-heading-title">Built-in tools</h2>
          <p className="settings-heading-description">Choose which tools Pi starts with. Extensions and MCP servers manage their own tools.</p></div>
          <section className="settings-card">
          {filtered.length === 0 ? (
            <Empty>No matching tools.</Empty>
          ) : (
            filtered.map((t) => {
              const on = enabled.has(t.name);
              const active = live?.includes(t.name);
              return (
                <div key={t.name} className="flex items-center gap-3 border-b border-border/50 py-4 last:border-0">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="setting-label break-all text-foreground">{t.name}</span>
                      {active && <Check className="size-3 text-muted-foreground" aria-label="Active in the current session"/>}
                    </div>
                    <div className="setting-description">{t.description}</div>
                  </div>
                  <Switch checked={on} onCheckedChange={value => onSave("defaultTools", toggleToolSelection(selection, t.name, value))} aria-label={`Enable ${t.name}`} />
                </div>
              );
            })
          )}
        </section></div>
        {live && live.some(name => !tools.some(t => t.name === name)) && (
          <Group title="Also active in this session">
            <div className="grid gap-x-8 py-2 sm:grid-cols-2">
              {live.filter(name => !tools.some(t => t.name === name)).map(name => (
                <div key={name} className="flex items-center gap-3 py-3 text-[13px]"><span className="setting-label break-all">{name}</span><Check className="ml-auto size-3.5 text-muted-foreground" aria-label="Reported by this session"/></div>
              ))}
            </div>
          </Group>
        )}
      </SkeletonReveal>
      {behavior.length>0 && <div className="pt-2">
        <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-fog-500">Tool behavior</div>
        {behavior.length>0&&<ConfigList settings={behavior} onSave={onSave} onReset={onReset} hideAdvanced />}
      </div>}
    </div>
  );
}
