import {tr, useLanguage} from "../../lib/language";
import { useMemo } from "react";
import type { Setting } from "../../lib/settings";
import { descriptionOf, labelOf } from "../../lib/settings";
import { Group, SettingRow, Empty } from "./Controls";

export interface ConfigListProps {
  settings: Setting[];
  query?: string;
  clearSearch?: () => void;
  onSave: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
  /** hide keys with no UI metadata (internal plumbing) */
  hideAdvanced?: boolean;
  expandAdvanced?: boolean;
}

export function matchesQuery(s: Setting, q: string): boolean {
  if (!q) return true;
  const hay = `${tr(labelOf(s))} ${tr(descriptionOf(s)??"")} ${tr(s.ui?.group??"")} ${s.key} ${labelOf(s)} ${s.ui?.group ?? ""} ${s.ui?.tab ?? ""} ${descriptionOf(s)} ${s.ui?.description ?? s.description ?? ""}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((part) => hay.includes(part));
}

/** Renders a settings list grouped by the TUI group names, in schema order. */
export function ConfigList({ settings, query = "", clearSearch, onSave, onReset, hideAdvanced, expandAdvanced }: ConfigListProps) {
  const language=useLanguage();
  const grouped = useMemo(() => {
    const filtered = settings.filter((s) => (!hideAdvanced || s.ui) && matchesQuery(s, query));
    const map = new Map<string, Setting[]>();
    for (const s of filtered) {
      const g = s.ui?.group ?? (s.ui ? "General" : "Advanced");
      const arr = map.get(g) ?? [];
      arr.push(s);
      map.set(g, arr);
    }
    return [...map.entries()].sort(([a], [b]) => {
      if (a.startsWith("Advanced")) return 1;
      if (b.startsWith("Advanced")) return -1;
      return a.localeCompare(b);
    });
  }, [settings, query, hideAdvanced, language]);

  if (!grouped.length) return query.trim()
    ? <Empty search title={tr("No matching settings")} action={clearSearch && { label: "Clear search", onClick: clearSearch }}>{tr("Try a shorter name or a single keyword.")}</Empty>
    : hideAdvanced ? null : <Empty title={tr("No settings available")}>{tr("Check the Pi runtime under Installation.")}</Empty>;

  return (
    <div className="settings-stack">
      {grouped.map(([group, list]) => {
        const rows = list.map(setting => <SettingRow key={setting.key} setting={setting}
          onSave={value => onSave(setting.key, value)} onReset={() => onReset(setting.key)} />);
        return !expandAdvanced && group.startsWith("Advanced") ? (
          <details key={group} className="settings-card settings-card-list">
            <summary className="cursor-pointer py-3 text-sm font-medium">{tr(group)}</summary>
            {rows}
          </details>
        ) : <Group key={group} title={tr(group)}>{rows}</Group>;
      })}
    </div>
  );
}
