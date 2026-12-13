import {tr} from "@/lib/language";
import { Notice } from "../ui/feedback";
import { McpSkeleton } from "../ui/loading-shapes";
import { useEffect, useState } from "react";
import { SkeletonReveal } from "../ui/skeleton-reveal";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsHeading } from "./SettingsHeading";
import type { DiscoveredMcpServer, McpDiscovery, McpImportScope } from "../../../../shared/mcp-discovery";
import { Button } from "@/components/ui/button";
import { api } from "../../lib/api";
import { Empty } from "./Controls";

type ImportResult = { imported: string[]; skipped: string[] };

export function McpDiscoveryPanel({
  cwd, scope, dirty, nativeNames, busy, onImport,
}: {
  cwd: string;
  scope: McpImportScope;
  dirty: boolean;
  nativeNames: Set<string>;
  busy: boolean;
  onImport: (ids: string[]) => Promise<ImportResult>;
}) {
  const [data, setData] = useState<McpDiscovery>();
  const [revision, setRevision] = useState(0);
  const [sources, setSources] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult>();

  useEffect(() => {
    const request = new AbortController();
    setData(undefined);
    setError("");
    setSelected([]);
    setSources({});
    api<McpDiscovery>(`/api/mcp/discover?cwd=${encodeURIComponent(cwd)}`, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setData({...value,servers:value.servers.filter(row=>row.scope===scope && !row.configured)}); })
      .catch(error => { if (!request.signal.aborted) setError(error.message); });
    return () => request.abort();
  }, [cwd, revision,scope]);

  function unavailable(server: DiscoveredMcpServer) {
    if (server.configured) return "Already configured";
    if (server.blocked) return server.blocked;
    if (scope === "project" && !data?.projectAvailable) return "Open a registered project first";
    if (server.scope !== scope) return `Switch to ${server.scope} scope to import`;
    return undefined;
  }

  const rows = (data?.servers ?? []).filter(row => !nativeNames.has(row.name)).map(row => {
    const variants = [row, ...(row.alternatives ?? [])];
    const server = variants.find(item => item.id === sources[row.id]) ?? row;
    return { server, variants, key: row.id };
  });
  const choices = rows.map(row => row.server).filter(row => selected.includes(row.id) && !unavailable(row));

  async function importSelected() {
    setError("");
    setResult(undefined);
    try {
      setResult(await onImport(choices.map(row => row.id)));
      setRevision(value => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not import MCP servers.");
    }
  }

  return <div className="settings-card-stack">
    <SettingsHeading title={tr("Discovered in other apps")}
      description={tr("Codex, Claude Code, and ZCode. Imports start disabled for review.")}
      action={<Button size="sm" variant="outline" onClick={() => { setResult(undefined); setRevision(value => value + 1); }} disabled={busy || (!data && !error)}>{tr("Refresh")}</Button>}
    />
    <SkeletonReveal loading={!data && !error} label={tr("Looking for MCP servers")} skeleton={<McpSkeleton discovery/>}>
      {data && !rows.length && <p className="text-sm text-muted-foreground">{tr("No new servers to import.")}</p>}
      {!!rows.length && <div className="settings-group-body settings-card settings-card-list">
        {rows.map(({ server, variants, key }) => {
          const reason = unavailable(server);
          const checked = choices.some(choice => choice.id === server.id);
          const inputId = "mcp-import-" + key;
          return <div key={key} className="settings-card-row min-w-0 border-b border-border py-3 last:border-0">
            <label htmlFor={inputId} className="min-w-0 flex-1 cursor-pointer">
              <span className="block break-words text-sm font-medium">{server.name}</span>
              <span className="block text-xs text-muted-foreground" title={server.file}>
                {variants.length === 1 ? server.source : variants.length + " configurations"} · {server.transport.toUpperCase()}
              </span>
              {(reason || server.needsSetup) && <span className="block text-xs text-muted-foreground">
                {reason || tr("Needs credentials or additional setup")}
              </span>}
            </label>
            {variants.length > 1 && <Select value={server.id} disabled={busy} onValueChange={id => {
              setSources(previous => ({ ...previous, [key]: id }));
              setSelected(previous => previous.filter(value => value !== server.id));
            }}>
              <SelectTrigger size="sm" className="max-w-[45%]" aria-label={"Source for " + server.name}><SelectValue/></SelectTrigger>
              <SelectContent>{variants.map(item => <SelectItem key={item.id} value={item.id} title={item.file}>
                {item.source}{variants.some(other => other !== item && other.source === item.source) && " · " + item.file.split(/[\\/]/).pop()}
              </SelectItem>)}</SelectContent>
            </Select>}
            <label className="cursor-pointer p-1">
              <input id={inputId} type="checkbox" className="sr-only" checked={checked} disabled={busy || !!reason}
                onChange={event => {
                  const enable = event.currentTarget.checked;
                  setSelected(previous => enable ? [...previous, server.id] : previous.filter(id => id !== server.id));
                }}/>
              <span aria-hidden className="mcp-choice"/>
            </label>
          </div>;
        })}
      </div>}
    </SkeletonReveal>
    {!!data?.unreadable.length && <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">{tr("Could not read")} {data.unreadable.length} {tr("configuration")} {data.unreadable.length === 1 ? tr("file") : tr("files")}</summary>
      <ul className="mt-2 space-y-1 break-all">{data.unreadable.map(file => <li key={file}>{file}</li>)}</ul>
    </details>}
    <Notice error={error} retry={!data ? () => setRevision(n => n + 1) : undefined}/>
    {result && <p role="status" className="text-sm text-muted-foreground">
      {result.imported.length ? `Imported ${result.imported.length} as disabled.` : tr("No new servers imported.")}
      {!!result.skipped.length && ` Skipped existing names: ${result.skipped.join(", ")}.`}
    </p>}
    {!!rows.length && <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" onClick={() => void importSelected()} disabled={busy || dirty || !choices.length}>
        {choices.length ? `Import ${choices.length} into ${scope === "user" ? "User" : "Project"}` : tr("Import selected")}
      </Button>
      {dirty && <span className="text-xs text-muted-foreground">{tr("Save your changes before importing.")}</span>}
    </div>}
  </div>;
}
