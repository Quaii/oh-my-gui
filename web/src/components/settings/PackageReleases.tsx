import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { tr } from "@/lib/language";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

export type Dependency = { name: string; kind: string; range: string };
type Release = { source: string; name?: string; version?: string; scope: "user" | "project"; dependencies?: Dependency[] };

function Dependencies({ items }: { items?: Dependency[] }) {
  if (!items?.length) return <p className="text-sm text-muted-foreground">{tr("No declared dependencies.")}</p>;
  return <div className="max-h-44 overflow-auto rounded-xl bg-secondary px-3 py-1 text-xs">
    {items.map(dep => <div key={dep.kind + dep.name} className="flex items-center justify-between gap-2 py-1.5">
      <span className="break-all font-mono">{dep.name}</span>
      {dep.kind !== "dependencies" && <span className="text-muted-foreground">{tr(dep.kind === "peerDependencies" ? "Peer" : "Optional")}</span>}
      <code className="ml-auto break-all">{dep.range}</code>
    </div>)}
  </div>;
}

export function PackageReleases({ pkg, cwd, busy, failure, onClose, onInstall }: {
  pkg: Release; cwd: string; busy: boolean; failure: string; onClose: () => void; onInstall: (version: string) => void;
}) {
  const [versions, setVersions] = useState<string[]>();
  const [issues,setIssues] = useState<string[]>();
  const [conflicts,setConflicts] = useState<string[]>([]);
  const [previous,setPrevious] = useState<string>();
  const [compatible,setCompatible] = useState<string>();
  const [version, setVersion] = useState("");
  const [preview, setPreview] = useState<Dependency[]>();
  const [error, setError] = useState("");
  const npm = !!pkg.version && !!pkg.name && pkg.source.startsWith("npm:");
  function select(v: string) { setPreview(undefined); setConflicts([]); setVersion(v); }
  useEffect(() => {
    const request = new AbortController();
    void api<{issues: string[]}>("/api/plugins/action", {
      method:"POST", signal:request.signal, body: JSON.stringify({ action:"inspect", scope:pkg.scope, target:pkg.source, cwd }),
    }).then(data => { if (!request.signal.aborted) setIssues(data.issues); })
      .catch(e => { if (!request.signal.aborted) setIssues([e.message]); });
    return () => request.abort();
  }, [cwd,pkg]);
  useEffect(() => {
    if (!npm) return;
    const request = new AbortController();
    setError("");
    void api<{ versions?: string[]; dependencies?: Dependency[]; previous?: string; compatible?: string; issues?: string[] }>("/api/plugins/action", {
      method: "POST", signal: request.signal, body: JSON.stringify({
        action: version ? "preview" : "versions", scope: pkg.scope, target: pkg.source, currentVersion: pkg.version, version, cwd,
      }),
    }).then(data => {
      if (request.signal.aborted) return;
      if (version) { setPreview(data.dependencies); setConflicts(data.issues || []); }
      else { setVersions(data.versions); setPrevious(data.previous); setCompatible(data.compatible); }
    }).catch(e => { if (!request.signal.aborted) setError(e.message); });
    return () => request.abort();
  }, [cwd, pkg, npm, version]);
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy}>
      <DialogHeader>
        <DialogTitle>{tr("Versions and dependencies")}</DialogTitle>
        <DialogDescription className="break-all">{pkg.name || pkg.source} · {pkg.version} · {tr(pkg.scope === "project" ? "Project" : "User")}</DialogDescription>
      </DialogHeader>
      <details open={!version}>
        <summary className="mb-2 cursor-pointer text-sm">{tr("Installed dependencies")}</summary>
        <Dependencies items={pkg.dependencies}/>
        <div className="mt-2 text-xs text-muted-foreground">
          {!issues ? tr("Checking direct dependencies…") : issues.length
            ? issues.map((issue,i) => <p key={i} className="break-all text-destructive">{issue}</p>)
            : tr("No conflicts detected in checked version ranges. Optional and custom sources may be skipped.")}
        </div>
      </details>
      {npm && <div className="grid gap-2">
        <p className="text-xs text-muted-foreground">{tr("Choose a newer or earlier published Pi release. Installing pins the selected version in this scope.")}</p>
        <div className="flex flex-wrap gap-2">
          {previous && <Button variant="secondary" size="sm" disabled={busy} onClick={() => select(previous)}>{tr("Review rollback")} · {previous}</Button>}
          {compatible && compatible !== pkg.version && compatible !== previous &&
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => select(compatible)}>{tr("Review Pi-compatible release")} · {compatible}</Button>}
          {!!issues?.length && pkg.version && <Button variant="secondary" size="sm" disabled={busy} onClick={() => select(pkg.version!)}>{tr("Review reinstall")}</Button>}
        </div>
        <Select disabled={!versions || busy} value={version} onValueChange={select}>
          <SelectTrigger aria-label={tr("Package version")} className="w-full"><SelectValue placeholder={tr(versions || error ? "Choose release" : "Loading releases…")}/></SelectTrigger>
          <SelectContent>{versions?.map(v => <SelectItem key={v} value={v} disabled={v === pkg.version}>
            {v} {v === pkg.version && tr("(installed)")}
          </SelectItem>)}</SelectContent>
        </Select>
        {version && !preview && !error && <span role="status" className="text-xs">{tr("Checking release…")}</span>}
        {preview && <>
          <span className="text-sm">{tr("Dependencies for")} {version}</span>
          <Dependencies items={preview}/>
          {conflicts.map((issue,i) => <p key={i} role="alert" className="break-all text-sm text-destructive">{issue}</p>)}
          <p className="text-xs text-muted-foreground">{tr("Pi will replace this package and its dependencies. Install scripts can run code. Changing versions does not restore previous settings or data.")}</p>
        </>}
      </div>}
      {(failure || error) && <p role="alert" className="text-sm text-destructive">{error || failure}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>{tr("Close")}</Button>
        {preview && <Button disabled={busy || conflicts.length > 0} onClick={() => onInstall(version)}>{busy ? tr("Working…") : tr("Install version") + " " + version}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
