import { minimumDownloads, minimumStars, type Listing } from "../../../../shared/marketplace";
import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { PiPresets, usePiPresets } from "../PiPresets";
import { SettingsHeading } from "./SettingsHeading";
import { useEffect, useState } from "react";
import { get, post } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { useRemote, Notice } from "./ManagementShared";
import { ConfigList } from "./ConfigList";
import { fetchSettings, saveSetting, resetSetting, type Setting } from "@/lib/settings";

type PackageInfo = { source: string; scope: "user" | "project"; filtered: boolean; installedPath?: string; name?: string; version?: string; description?: string; homepage?: string; repository?: string };
type GalleryPackage = { id: string; name: string; version: string; description: string; keywords: string[]; npmUrl: string; repository?: string; publishedAt?: string; downloadsLastWeek: number | null };
type Pending = { impact?: string; action: "install" | "remove"; target: string; label: string };
type Scope = "user" | "project";
type ConfigDraft = { source: string; scope: Scope; path: string | null; text: string; exists: boolean };

const npmNameOf = (source: string) => source.startsWith("npm:") ? source.slice(4).replace(/@[^@/]+$/, "") : null;
const downloads = (count: number | null) => count === null ? "" : count >= 1000 ? `${(count / 1000).toFixed(count >= 10_000 ? 0 : 1)}k/wk` : `${count}/wk`;

export default function ExtensionsPanel({ cwd, projectPath, onRestart }: { cwd: string; projectPath?: string; onRestart: () => void }) {
  const presets = usePiPresets();
  const installedList = useRemote<{ packages: PackageInfo[]; projectTrusted: boolean }>(`/api/plugins?cwd=${encodeURIComponent(cwd)}`);
  const [query, setQuery] = useState("");
  const [gallery, setGallery] = useState<{ total: number; from: number; packages: GalleryPackage[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [scope, setScope] = useState<Scope>("user");
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const shortlist = useRemote<{ listings: Listing[] }>("/api/packages/marketplace?refresh=" + (catalogRefresh ? "1" : "0") + "&v=" + catalogRefresh);
  const [searched, setSearched] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [updates, setUpdates] = useState<{ source: string; displayName: string; scope: string }[] | null>(null);
  const [config, setConfig] = useState<ConfigDraft | null>(null);
  const [configBusy, setConfigBusy] = useState(false);
  const [configError, setConfigError] = useState("");
  const [extensionSettings, setExtensionSettings] = useState<Setting[]>([]);

  useEffect(() => {
    let active = true;
    fetchSettings().then(payload => {
      if (active) setExtensionSettings(payload.settings.filter(s => s.ui?.tab === "other" && s.key !== "modelRoles"));
    }).catch(() => {});
    return () => { active = false; };
  }, [installedList.data]);

  const packages = installedList.data?.packages ?? [];
  const installedNames = new Set(packages.map(pkg => npmNameOf(pkg.source)).filter(Boolean));

  async function search(from = 0) {
    if (!from) { setGallery(null); setSearched(query); }
    setSearching(true);
    setSearchError("");
    try {
      const result = await get<{ total: number; from: number; packages: GalleryPackage[] }>(`/api/packages/search?q=${encodeURIComponent(from ? searched : query)}&from=${from}`);
      setGallery(previous => from > 0 && previous ? { ...result, packages: [...previous.packages, ...result.packages] } : result);
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : "npm search failed.");
    } finally {
      setSearching(false);
    }
  }

  async function run(action: string, target = "", actionScope: Scope = "user") {
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      const result = await post("/api/plugins/action", { action, target, scope: actionScope, cwd: actionScope === "project" ? projectPath : cwd });
      installedList.refresh();
      if (action === "check-updates") {
        setUpdates(result.updates ?? []);
        setNotice(result.output || "All packages are up to date.");
      } else {
        setUpdates(null);
        setNotice(`${result.output || "Done."}${result.restartRequired ? " Reload the session to apply the change." : ""}`);
      }
      setPending(null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Pi could not complete the action.");
    } finally {
      setBusy(false);
    }
  }

  async function openConfig(pkg: PackageInfo) {
    setConfigError("");
    setConfigBusy(true);
    try {
      const result = await get<ConfigDraft>(`/api/packages/config?cwd=${encodeURIComponent(pkg.scope === "project" ? projectPath ?? cwd : cwd)}&source=${encodeURIComponent(pkg.source)}&scope=${pkg.scope}`);
      if (!result.path) {
        setNotice(`${pkg.name || pkg.source} has no config file. Its settings, if any, appear under Extension settings below.`);
        return;
      }
      setConfig({ source: pkg.source, scope: pkg.scope, path: result.path, text: result.text, exists: result.exists });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not read the package config.");
    } finally {
      setConfigBusy(false);
    }
  }

  async function saveConfig() {
    if (!config || configBusy) return;
    setConfigBusy(true);
    setConfigError("");
    try {
      await post(`/api/packages/config?cwd=${encodeURIComponent(config.scope === "project" ? projectPath ?? cwd : cwd)}&source=${encodeURIComponent(config.source)}&scope=${config.scope}`, { text: config.text });
      setNotice("Package config saved. Reload the session to apply it.");
      setConfig(null);
    } catch (error) {
      setConfigError(error instanceof Error ? error.message : "Could not save the config.");
    } finally {
      setConfigBusy(false);
    }
  }

  const isInstall = pending?.action === "install";

  function catalogAction(pkg: GalleryPackage) {
    if (installedNames.has(pkg.id)) return <Badge variant="secondary">Configured</Badge>;
    const item = shortlist.data?.listings.find(entry => entry.name === pkg.id && entry.version === pkg.version);
    if (item) return installButton(item);
    const status = pkg.downloadsLastWeek === null ? "Unverified" : pkg.downloadsLastWeek < minimumDownloads ? "Low adoption" : "Browse only";
    return <Badge variant="outline">{status}</Badge>;
  }

  function installButton(item: Listing) {
    if (installedNames.has(item.name)) return <Badge variant="secondary">Configured</Badge>;
    return <Button variant="outline" size="sm" disabled={busy || installedList.loading || !!installedList.error || !!item.blocked}
      onClick={() => {
        setScope(projectPath && installedList.data?.projectTrusted ? "project" : "user");
        setFailure("");
        setPending({ action: "install", target: `npm:${item.name}@${item.version}`, label: `${item.name}@${item.version}`, impact: item.impact });
      }}>Install</Button>;
  }

  return <div className="settings-stack">
    <section className="settings-card settings-card-stack">
      <SettingsHeading title="Pi presets" description="Bundled tools for this app. Choose a starting point or adjust individual tools." />
      <PiPresets state={presets} />
    </section>
    <Notice error={pending || config ? undefined : failure} text={notice} />
    <section className="settings-card settings-card-stack">
      <SettingsHeading title="Marketplace" description={`Selected releases require at least ${minimumDownloads.toLocaleString()} weekly npm downloads and ${minimumStars} repository stars. Popularity alone cannot guarantee safety.`} action={<Button size="sm" variant="ghost" disabled={shortlist.loading} onClick={() => setCatalogRefresh(n => n + 1)}>Refresh</Button>} />
      <Notice error={shortlist.error} />
      {shortlist.loading && <p role="status" className="text-xs text-muted-foreground">Checking package releases…</p>}
      <div className="divide-y divide-border">
        {shortlist.data?.listings.map(item => <div key={item.name} className="settings-card-row flex-wrap py-3">
          <div className="min-w-0 flex-1 basis-56">
            <h3 className="text-sm font-medium">{item.title}</h3>
            <p className="mt-1 text-xs leading-relaxed">{item.description}</p>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <a className="break-all hover:underline" href={"https://pi.dev/packages/" + item.name} target="_blank" rel="noreferrer">{item.name}@{item.version}</a>
              <a className="hover:underline" href={"https://github.com/" + item.repo} target="_blank" rel="noreferrer">{item.stars?.toLocaleString() ?? "Unknown"} stars</a>
              <span>{item.downloads === null ? "Downloads unknown" : item.downloads.toLocaleString() + " downloads/week"}</span>
              <span>{item.license}</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.impact}</p>
            {item.blocked && <p className="mt-1 text-xs text-destructive">{item.blocked}</p>}
          </div>
          {installButton(item)}
        </div>)}
      </div>
    </section>
    <section className="settings-card settings-card-stack">
      <SettingsHeading title="Community catalog" description="Explore npm packages tagged pi-package. Only shortlisted releases can be installed here. Web access and Modern Web Guidance are in Pi presets." />
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search Pi packages" placeholder="Search packages… (blank lists popular packages)" disabled={searching} value={query} onChange={e => setQuery(e.target.value)} className="min-w-0 flex-1" onKeyDown={e => { if (e.key === "Enter") void search(0); }} />
        <Button variant="outline" disabled={searching} onClick={() => void search(0)}>{searching ? "Searching…" : "Search"}</Button>
      </div>
      <Notice error={searchError} />
      {gallery && <div className="divide-y divide-border">
        {gallery.packages.map((pkg, index) => <div key={pkg.id + index} className="settings-card-row py-3">
          <div className="min-w-0 flex-1">
            <h3 className="break-all text-sm font-medium">
              <a href={pkg.npmUrl} target="_blank" rel="noreferrer" className="hover:underline">{pkg.name}</a>
              {pkg.version && <span className="ml-2 text-xs font-normal text-muted-foreground">{pkg.version}</span>}
              {pkg.downloadsLastWeek !== null && <span className="ml-2 text-xs font-normal text-muted-foreground">{downloads(pkg.downloadsLastWeek)}</span>}
            </h3>
            {pkg.description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{pkg.description}</p>}
          </div>
          {catalogAction(pkg)}
        </div>)}
        {!gallery.packages.length && <p className="py-3 text-xs text-muted-foreground">No packages match this search.</p>}
      </div>}
      {gallery && gallery.from + 30 < gallery.total && <Button variant="ghost" size="sm" disabled={searching} onClick={() => void search(gallery.from + 30)}>{searching ? "Loading…" : "Load more"}</Button>}
    </section>
    <section className="settings-card settings-card-stack">
      <SettingsHeading title="Installed packages" action={<div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={busy} onClick={() => void run("check-updates")}>Check updates</Button><Button variant="outline" size="sm" disabled={busy || !packages.length} onClick={() => void run("update")}>Update all</Button><Button variant="outline" size="sm" onClick={onRestart}>Reload session</Button></div>} />
      <Notice error={installedList.error} />
      {updates && updates.length > 0 && <p className="text-xs text-muted-foreground" role="status">Updates available: {updates.map(update => `${update.displayName} (${update.scope})`).join(", ")}</p>}
      <SkeletonReveal loading={installedList.loading} skeleton={<PanelSkeleton panel="extensions" />} label="Loading installed packages">
        <div className="divide-y divide-border">
          {packages.map(pkg => <div key={`${pkg.source}-${pkg.scope}`} className="flex flex-wrap items-center gap-2 py-3">
            <div className="min-w-0 flex-1">
              <h3 className="break-all text-sm font-medium">{pkg.name || pkg.source}{pkg.version && <span className="ml-2 text-xs font-normal text-muted-foreground">{pkg.version}</span>}</h3>
              <p className="break-all text-xs text-muted-foreground">{pkg.description || pkg.source}</p>
              {pkg.repository && <a className="mt-1 block truncate text-xs text-muted-foreground hover:underline" href={pkg.repository} target="_blank" rel="noreferrer">{pkg.repository.replace(/^https?:\/\//, "")}</a>}
            </div>
            <Badge variant="secondary">{pkg.scope === "project" ? "Project" : "User"}</Badge>
            {pkg.filtered && <Badge variant="outline">Filtered</Badge>}
            <Button variant="ghost" size="sm" disabled={busy || configBusy} onClick={() => void openConfig(pkg)}>Settings</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run("update", pkg.source, pkg.scope)}>Update</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setScope(pkg.scope); setFailure(""); setPending({ action: "remove", target: pkg.source, label: pkg.name || pkg.source }); }}>Remove</Button>
          </div>)}
          {!packages.length && <p className="py-3 text-xs text-muted-foreground">No packages configured in Pi. Bundled tools are managed in Pi presets.</p>}
        </div>
      </SkeletonReveal>
    </section>
    {extensionSettings.length > 0 && <section className="settings-card settings-card-stack">
      <SettingsHeading title="Extension settings" description="Keys in settings.json owned by installed extensions and packages. Pi preserves them; the owning extension reads them at startup." />
      <ConfigList settings={extensionSettings} onSave={async (key, value) => { await saveSetting(key, value); setExtensionSettings((await fetchSettings(true)).settings.filter(s => s.ui?.tab === "other" && s.key !== "modelRoles")); }} onReset={async key => { await resetSetting(key); setExtensionSettings((await fetchSettings(true)).settings.filter(s => s.ui?.tab === "other" && s.key !== "modelRoles")); }} />
    </section>}
    <Dialog open={!!pending} onOpenChange={open => { if (!open && !busy) { setPending(null); setFailure(""); } }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{isInstall ? "Install package?" : "Remove package?"}</DialogTitle><DialogDescription className="break-all">{pending?.label}</DialogDescription></DialogHeader>
        <Notice error={failure} />
        {pending?.impact && <p className="text-sm">{pending.impact}</p>}
        {isInstall && <p className="text-xs text-muted-foreground">This installs third-party code with Pi’s access to this device. It also affects the Pi CLI in the chosen scope.</p>}
        {isInstall && projectPath && <fieldset className="space-y-2 text-sm">
          <legend className="mb-2 text-xs text-muted-foreground">Install scope</legend>
          <label className="flex items-center gap-2"><input type="radio" name="package-scope" disabled={!installedList.data?.projectTrusted} checked={scope === "project"} onChange={() => setScope("project")} />This project {installedList.data?.projectTrusted ? "(.pi/settings.json)" : "(requires saved project trust)"}</label>
          <label className="flex items-center gap-2"><input type="radio" name="package-scope" checked={scope === "user"} onChange={() => setScope("user")} />All projects (~/.pi/agent/settings.json)</label>
        </fieldset>}
        {!isInstall && <p className="text-xs text-muted-foreground">Removing deletes the package declaration and its installed files. Skills, prompts and themes it provided stop loading after a reload.</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => { setPending(null); setFailure(""); }}>Cancel</Button>
          <Button disabled={busy} onClick={() => pending && void run(pending.action, pending.target, scope)}>{busy ? "Working…" : isInstall ? "Install" : "Remove"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={!!config} onOpenChange={open => { if (!open && !configBusy) { setConfig(null); setConfigError(""); } }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Package config</DialogTitle><DialogDescription className="break-all">{config?.path}</DialogDescription></DialogHeader>
        <Notice error={configError} />
        <Textarea aria-label="Package config JSON" rows={14} value={config?.text ?? ""} onChange={e => setConfig(current => current && { ...current, text: e.target.value })} className="font-mono text-xs" />
        <p className="text-xs text-muted-foreground">Saved with a .bak backup. The owning extension reads this file; reload the session to apply changes.</p>
        <DialogFooter>
          <Button variant="outline" disabled={configBusy} onClick={() => { setConfig(null); setConfigError(""); }}>Cancel</Button>
          <Button disabled={configBusy} onClick={() => void saveConfig()}>{configBusy ? "Saving…" : "Save config"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
