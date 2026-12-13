import metadata from "../../../../server/data/settings-ui.json";
import { skeletonSettings } from "../../lib/settings-skeleton";
import { Skeleton } from "./skeleton";

type Row = { id: string; label: string; group?: string; type?: string; description?: string };
const managedSeparately = new Set(["compaction", "retry", "retry.provider", "branchSummary"]);

/** Use the same metadata and card layout as ConfigList, without reading user values. */
export function NativeSettingsSkeleton({ panel, prefix }: { panel?: string; prefix?: string }) {
  const rows: Row[] = skeletonSettings(metadata, panel, prefix);
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    if (panel !== "all" && managedSeparately.has(row.id)) continue;
    const group = row.group || "General";
    groups.set(group, [...(groups.get(group) ?? []), row]);
  }

  return <div className="settings-stack">
    {[...groups].sort(([a],[b]) => Number(a.startsWith("Advanced")) - Number(b.startsWith("Advanced")) || a.localeCompare(b))
      .map(([group, items]) => group.startsWith("Advanced") ? (
        <div key={group} className="settings-card settings-card-list"><Skeleton className="my-4 h-3.5 w-32"/></div>
      ) : (
        <section key={group} className="settings-group">
          <header className="flex h-[21px] items-center"><Skeleton className="h-4 w-36"/></header>
          <div className="settings-group-body settings-card settings-card-list">
            {items.map(row => <div key={row.id} className="setting-row">
              <div className="min-w-0">
                <Skeleton className="my-1 h-3.5 max-w-full" style={{width: Math.min(280, Math.max(80, row.label.length * 7))}}/>
                {row.description && <div className="mt-2 max-w-[60ch] space-y-2">
                  <Skeleton className="h-3 max-w-full" style={{width: row.description.length * 6}}/>
                  {row.description.length > 90 && <Skeleton className="h-3 w-3/5"/>}
                </div>}
              </div>
              <div className="setting-control flex">
                <Skeleton className={row.type === "boolean" ? "h-5 w-9 rounded-full" : row.type === "number" ?
                  "h-9 w-24 rounded-[var(--radius-control)]" : "h-9 w-40 rounded-[var(--radius-control)]"}/>
              </div>
            </div>)}
          </div>
        </section>
      ))}
  </div>;
}
