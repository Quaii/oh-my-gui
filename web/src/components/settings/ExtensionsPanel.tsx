import {tr} from "@/lib/language";
import { Empty } from "../ui/feedback";
import {SettingsFilter} from "./SettingsHeading";
import { bundledPackages, features } from "../../../../shared/presets";
import { packageMatches, type GalleryPage, type GalleryPackage } from "../../../../shared/marketplace";
import { galleryGrid, GallerySkeleton, InstalledSkeleton } from "@/components/ui/loading-shapes";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SlidingTabs } from "@/components/ui/sliding-tabs";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { SettingsHeading } from "./SettingsHeading";
import { useEffect, useState, useRef, useMemo } from "react";
import { get, post } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { useRemote, Notice } from "./ManagementShared";
import { ConfigList } from "./ConfigList";
import { fetchSettings, saveSetting, resetSetting, type Setting } from "@/lib/settings";

import { PackageReleases, type Dependency } from "./PackageReleases";

type PackageInfo = { dependencies?: Dependency[]; source: string; scope: "user" | "project"; filtered: boolean; installedPath?: string; name?: string; version?: string; description?: string; homepage?: string; repository?: string };
type Pending = { action: "install" | "remove"; target: string; label: string };
type Scope = "user" | "project";
type ConfigDraft = { source: string; scope: Scope; cwd: string; path: string | null; text: string; exists: boolean; version: string };

const presetPackages = (Object.keys(bundledPackages) as (keyof typeof bundledPackages)[]).map(key => ({
  name: bundledPackages[key],
  title: features[key].title,
}));

const npmNameOf = (source: string) => source.startsWith("npm:") ? source.slice(4).replace(/@[^@/]+$/, "") : null;
import {useLanguage} from "@/lib/language";

function age(relative:Intl.RelativeTimeFormat,date?: string) {
  if (!date || !Number.isFinite(Date.parse(date))) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 60000));
  for (const [step,unit] of [[525600,"year"],[43200,"month"],[1440,"day"],[60,"hour"],[1,"minute"]] as const){
    if(minutes>=step)return relative.format(-Math.floor(minutes/step),unit);
  }
  return relative.format(0,"second");
}

function PackageArtwork({ pkg }: { pkg: GalleryPackage }) {
  const [failed, setFailed] = useState("");
  const words = pkg.name.split("/").pop()!.replace(/^pi-/, "").split(/[-_.]+/).filter(Boolean);
  const initials = words.length > 1 ? words.slice(0, 3).map(word => word[0]).join("") : words[0]?.slice(0, 2);
  return <a className="package-artwork" aria-label={tr("Open") + " · " + pkg.name + " · npm"} href={pkg.npmUrl} target="_blank" rel="noreferrer">
    {(!pkg.preview || failed === pkg.preview) && <span aria-hidden className="package-monogram">{initials?.toUpperCase() || "π"}</span>}
    {pkg.preview && failed !== pkg.preview && <img alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      src={pkg.preview} onError={() => setFailed(pkg.preview!)} />}
    <span className="package-open"><ExternalLink className="size-4"/>{tr("Open")}</span>
  </a>;
}

export default function ExtensionsPanel({ cwd, projectPath, onRestart, onCount, onPresets, openInstalled }: { openInstalled?: boolean; onPresets: () => void; onCount?:(count?:number)=>void; cwd: string; projectPath?: string; onRestart: () => void }) {
  const locale=useLanguage();
  const relative=useMemo(()=>new Intl.RelativeTimeFormat(locale,{numeric:"auto",style:"short"}),[locale]);
  const monthly=useMemo(()=>new Intl.NumberFormat(locale,{notation:"compact",maximumFractionDigits:1}),[locale]);
  const pageSize=50;
  const [release, setRelease] = useState<PackageInfo>();
  const [view,setView]=useState(openInstalled ? "installed" : "browse");
  useEffect(() => { if (openInstalled) setView("installed"); }, [openInstalled]);
  const [sort, setSort] = useState("relevance");
  const [days, setDays] = useState("0");
  const [downloads, setDownloads] = useState("0");
  const filtered = days !== "0" || downloads !== "0" || sort !== "relevance";
  const sentinel=useRef<HTMLButtonElement>(null);
  const requestId=useRef(0);
  const installedList = useRemote<{ packages: PackageInfo[]; projectTrusted: boolean }>(`/api/plugins?cwd=${encodeURIComponent(cwd)}`);
  const [input, setInput] = useState("");
  const query = input.trim();
  const [page, setGallery] = useState<GalleryPage | null>(null);
  const [searching, setSearching] = useState(true);
  const [searchError, setSearchError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [scope, setScope] = useState<Scope>("user");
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
  // A separately installed copy keeps its scope and management actions.
  const installedNames = new Set(packages.map(pkg => npmNameOf(pkg.source) ?? pkg.name));
  const bundled = presetPackages.filter(pkg => !installedNames.has(pkg.name));
  const visibleBundled = bundled.filter(pkg => packageMatches(query, pkg.name, pkg.title, tr(pkg.title)));
  const visibleInstalled = packages.filter(pkg => packageMatches(query, pkg.source, pkg.name, pkg.description));
  const installedCount = visibleInstalled.length + visibleBundled.length;

  // Hide old results immediately, including during the debounce before the next request.
  const gallery = query === searched ? page : null;
  const loadingCatalog = query !== searched || searching;
  const hasMore = !!gallery && gallery.from + pageSize < gallery.total;
  const visiblePackages = useMemo(() => {
    const cutoff = Date.now() - Number(days) * 86_400_000;
    const updated = (pkg: GalleryPackage) => Date.parse(pkg.publishedAt ?? "") || 0;
    const items = (gallery?.packages ?? []).filter(pkg =>
      (days === "0" || updated(pkg) >= cutoff) &&
      (downloads === "0" || (pkg.downloadsLastMonth ?? -1) >= Number(downloads)));
    if (sort === "downloads") items.sort((a, b) => (b.downloadsLastMonth ?? -1) - (a.downloadsLastMonth ?? -1));
    if (sort === "recent") items.sort((a, b) => updated(b) - updated(a));
    if (sort === "name") items.sort((a, b) => a.name.localeCompare(b.name));
    return items;
  }, [gallery, sort, days, downloads]);
  // A registry total includes fuzzy suggestions. Only show a search count when known.
  const count = view === "installed"
    ? (installedList.data ? installedCount : undefined)
    : query || filtered ? (gallery && !hasMore ? visiblePackages.length : undefined) : gallery?.total;
  useEffect(() => {
    onCount?.(count);
    return () => onCount?.(undefined);
  }, [count, onCount]);

  useEffect(() => {
    if (view !== "browse") return;
    setSearchError("");
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (gallery) setSearching(false);
    else timer = setTimeout(() => void search(), query ? 300 : 0);
    return () => {
      clearTimeout(timer);
      requestId.current++;
    };
  }, [query, view]);
  useEffect(()=>{
    const el=sentinel.current;
    // Don't exhaust the catalog when a narrow filter hides entire pages.
    if(((query || filtered) && visiblePackages.length < 12) || !el || searching || searchError || !gallery || view!=="browse" || query!==searched)return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();void search(gallery.from+pageSize);}
    },{rootMargin:filtered?"500px 0px":"2500px 0px"});
    observer.observe(el);
    return ()=>observer.disconnect();
  },[gallery,searching,searchError,view,query,searched,filtered,visiblePackages.length]);

  // Artwork is optional. Slow previews must never delay search or replace a new query.
  const generation = useRef(0);
  async function loadArtwork(packages: GalleryPackage[], page: number) {
    const params = new URLSearchParams();
    for (const pkg of packages) params.append("name", pkg.name);
    const images = await get<Record<string, string>>("/api/packages/previews?" + params).catch(() => null);
    if (!images || page !== generation.current || !Object.keys(images).length) return;
    setGallery(current => current && ({ ...current, packages: current.packages.map(pkg =>
      Object.hasOwn(images, pkg.name) ? { ...pkg, preview: images[pkg.name] } : pkg) }));
  }

  async function search(from = 0) {
    const id=++requestId.current;
    if (!from) { generation.current++; if (query !== searched) setGallery(null); setSearched(query); }
    setSearching(true);
    setSearchError("");
    try {
      const result = await get<GalleryPage>(`/api/packages/search?q=${encodeURIComponent(from ? searched : query)}&from=${from}&size=${pageSize}`);
      if(id!==requestId.current)return;
      for (let i = 0; i < result.packages.length; i += 16) {
        void loadArtwork(result.packages.slice(i, i + 16), generation.current);
      }
      setGallery(previous => {
        if(!from || !previous)return result;
        const seen=new Set(previous.packages.map(pkg=>pkg.id));
        return {...result,packages:[...previous.packages,...result.packages.filter(pkg=>!seen.has(pkg.id))]};
      });
    } catch (error) {
      if(id!==requestId.current)return;
      setSearchError(error instanceof Error ? error.message : "npm search failed.");
    } finally {
      if(id===requestId.current)setSearching(false);
    }
  }

  async function run(action: string, target = "", actionScope: Scope = "user", version?: string) {
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      const result = await post("/api/plugins/action", { action, target, version, currentVersion: release?.version, scope: actionScope, cwd: actionScope === "project" ? projectPath : cwd });
      installedList.refresh();
      if (action === "check-updates") {
        setUpdates(result.updates ?? []);
        setNotice(result.output || "All packages are up to date.");
      } else {
        setUpdates(null);
        setNotice(`${result.output || "Done."}${result.scheduled ? " Pi reloads extensions automatically when chats are idle." : result.restartRequired ? " Available in your next session." : ""}`);
      }
      setPending(null);
      setRelease(undefined);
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
      const target = pkg.scope === "project" ? projectPath ?? cwd : cwd;
      const result = await get<ConfigDraft>(`/api/packages/config?cwd=${encodeURIComponent(target)}&source=${encodeURIComponent(pkg.source)}&scope=${pkg.scope}`);
      if (!result.path) {
        setNotice(`${pkg.name || pkg.source} has no config file. Its settings, if any, appear under Extension settings below.`);
        return;
      }
      setConfig({ ...result, source: pkg.source, scope: pkg.scope, cwd: target });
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
      await post(`/api/packages/config?cwd=${encodeURIComponent(config.cwd)}&source=${encodeURIComponent(config.source)}&scope=${config.scope}`, { text: config.text, version: config.version });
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
    if (installedNames.has(pkg.id) || bundled.some(preset => preset.name === pkg.id)) {
      return <Badge variant="secondary">{tr("Installed")}</Badge>;
    }
    return <Button variant="outline" size="sm" disabled={busy || installedList.loading || !!installedList.error}
      onClick={() => {
        setScope(projectPath && installedList.data?.projectTrusted ? "project" : "user");
        setFailure("");
        setPending({ action: "install", target: `npm:${pkg.name}@${pkg.version}`, label: pkg.name });
      }}>{tr("Install")}</Button>;
  }

  return <div className="settings-stack catalog-layout">
    <div className="settings-toolbar">
      <SettingsFilter aria-label={tr("Search Pi packages")} placeholder={tr("Search Pi packages…")} value={input} onChange={e => setInput(e.target.value)}/>
      {view==="browse" &&       <>
        <Select value={sort} onValueChange={setSort}>
          <SelectTrigger aria-label={tr("Sort packages")}><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="relevance">{tr("Relevance")}</SelectItem>
            <SelectItem value="downloads">{tr("Most downloads")}</SelectItem>
            <SelectItem value="recent">{tr("Recently updated")}</SelectItem>
            <SelectItem value="name">{tr("Name A–Z")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger aria-label={tr("Last update")}><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="0">{tr("Updated anytime")}</SelectItem>
            <SelectItem value="7">{tr("Updated in last 7 days")}</SelectItem>
            <SelectItem value="30">{tr("Updated in last 30 days")}</SelectItem>
            <SelectItem value="90">{tr("Updated in last 90 days")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={downloads} onValueChange={setDownloads}>
          <SelectTrigger aria-label={tr("Monthly downloads")}><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="0">{tr("All downloads")}</SelectItem>
            <SelectItem value="1000">{tr("1K+ / month")}</SelectItem>
            <SelectItem value="10000">{tr("10K+ / month")}</SelectItem>
            <SelectItem value="100000">{tr("100K+ / month")}</SelectItem>
          </SelectContent>
        </Select>
        {filtered && <Button variant="ghost" size="sm" onClick={() => {setSort("relevance"); setDays("0"); setDownloads("0");}}>{tr("Reset")}</Button>}
</>}
      <SlidingTabs value={view} onChange={setView} label={tr("Marketplace")} controls="package-library"
        tabs={[{id:"browse",label:"Discover"},{id:"installed",label:"Installed"}]}/>
      <Button title={view === "browse" ? tr("Refresh catalog") : tr("Refresh installed packages")}
        aria-label={view === "browse" ? tr("Refresh catalog") : tr("Refresh installed packages")} variant="outline" size="icon"
        disabled={view === "browse" ? loadingCatalog : installedList.loading}
        onClick={() => view === "browse" ? void search() : installedList.refresh()}>
        <RefreshCw style={{ color: "var(--foreground)" }} className={(view === "browse" ? searching : installedList.loading) ? "animate-spin" : ""}/>
      </Button>
    </div>
    <div id="package-library" className="settings-stack">
    <Notice error={pending || config || release ? undefined : failure} text={notice}/>
    {view==="browse"?<>

      <Notice title={tr("Couldn’t load installed packages")} error={installedList.error} retry={installedList.refresh}/>
      <Notice title={tr("Couldn’t load the package catalog")} error={query === searched ? searchError : ""} retry={() => void search()}/>
      <SkeletonReveal loading={!gallery && loadingCatalog} skeleton={<GallerySkeleton/>} label={tr("Loading Pi packages")}>
        <div className={galleryGrid}>
          {visiblePackages.map(pkg => <article key={pkg.id} className="settings-card flex min-w-0 flex-col gap-3">
            <PackageArtwork pkg={pkg}/>
            <h3 className="truncate text-sm font-semibold" title={pkg.name}>{pkg.name}</h3>
            <p title={pkg.description} className="line-clamp-3 break-words text-[13px] leading-relaxed text-muted-foreground">{pkg.description}</p>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {pkg.downloadsLastMonth !== null && <span className="inline-flex items-center gap-1" title={tr("Monthly downloads")+": "+pkg.downloadsLastMonth.toLocaleString(locale)}>
                  <Download className="size-3.5"/>{monthly.format(pkg.downloadsLastMonth)}{tr("/mo")}
                </span>}
                {age(relative,pkg.publishedAt) && <time dateTime={pkg.publishedAt}>{tr("Updated")} {age(relative,pkg.publishedAt)}</time>}
              </div>
              {catalogAction(pkg)}
            </div>
          </article>)}
        </div>
        {gallery && !visiblePackages.length && !searchError && !searching && (
          filtered || query.trim()
            ? <Empty search title={tr("No matching packages")} action={{ label:"Clear filters", onClick:()=>{setInput(""); setDays("0"); setDownloads("0"); setSort("relevance");} }}>
                {filtered ? tr("These filters apply to loaded packages. Load more or clear the filters.") : tr("Try a shorter package name.")}
              </Empty>
            : <Empty title={tr("The catalog is empty")} action={{label:"Refresh catalog", onClick:()=>void search()}}>{tr("npm returned no Pi packages.")}</Empty>
        )}
      </SkeletonReveal>
      {gallery && hasMore && <Button ref={sentinel} variant="secondary" disabled={searching} onClick={()=>void search(gallery.from+pageSize)}>{searching?tr("Loading…"):searchError?tr("Retry"):tr("Load more")}</Button>}
    </>:<>
    <section className="settings-card settings-card-stack">
      <SettingsHeading searchAnchor="installed-packages" title={tr("Installed packages")} action={<div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={busy || !packages.length} onClick={() => void run("check-updates")}>{tr("Check updates")}</Button><Button variant="outline" size="sm" disabled={busy || !packages.length} onClick={() => void run("update")}>{tr("Update all")}</Button><Button variant="outline" size="sm" onClick={onRestart}>{tr("Reload session")}</Button></div>} />
      <p className="setting-description">{tr("Installed packages can be filtered by Pi settings or launch flags. Check Runtime capabilities for loaded tools and commands. Custom terminal screens require the Pi CLI.")}</p>
      <Notice title={tr("Couldn’t load installed packages")} error={installedList.error} retry={installedList.refresh}/>
      {updates && updates.length > 0 && <p className="text-xs text-muted-foreground" role="status">{tr("Updates available:")} {updates.map(update => `${update.displayName} (${update.scope})`).join(", ")}</p>}
      <SkeletonReveal loading={installedList.loading} skeleton={<InstalledSkeleton/>} label={tr("Loading installed packages")}>
        <div className="divide-y divide-border">
          {visibleBundled.map(pkg => <div key={pkg.name} className="flex flex-wrap items-center gap-2 py-3">
            <div className="min-w-0 flex-1">
              <h3 className="break-all text-sm font-medium">{pkg.name}</h3>
              <p className="text-xs text-muted-foreground">{tr(pkg.title)}</p>
            </div>
            <Badge variant="secondary">{tr("Bundled")}</Badge>
            <Button variant="ghost" size="sm" onClick={onPresets}>{tr("Pi presets")}</Button>
          </div>)}
          {visibleInstalled.map(pkg => <div key={`${pkg.source}-${pkg.scope}`} className="flex flex-wrap items-center gap-2 py-3">
            <div className="min-w-0 flex-1">
              <h3 className="break-all text-sm font-medium">{pkg.name || pkg.source}{pkg.version && <span className="ml-2 text-xs font-normal text-muted-foreground">{pkg.version}</span>}</h3>
              <p className="break-all text-xs text-muted-foreground">{pkg.description || pkg.source}</p>
              {pkg.repository && <a className="mt-1 block truncate text-xs text-muted-foreground hover:underline" href={pkg.repository} target="_blank" rel="noreferrer">{pkg.repository.replace(/^https?:\/\//, "")}</a>}
            </div>
            <Badge variant="secondary">{pkg.scope === "project" ? tr("Project") : tr("User")}</Badge>
            {pkg.filtered && <Badge variant="outline">{tr("Filtered")}</Badge>}
            <Button variant="ghost" size="sm" disabled={busy || configBusy} onClick={() => void openConfig(pkg)}>{tr("Settings")}</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setRelease(pkg); setFailure(""); }}>
              {tr(pkg.source.startsWith("npm:") ? "Versions" : "Dependencies")}
            </Button>
            {!pkg.source.startsWith("npm:") && <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run("update", pkg.source, pkg.scope)}>{tr("Update")}</Button>}
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setScope(pkg.scope); setFailure(""); setPending({ action: "remove", target: pkg.source, label: pkg.name || pkg.source }); }}>{tr("Remove")}</Button>
          </div>)}
          {installedList.data && !installedCount && (
            <Empty search title={tr("No matching installed packages")} action={{label:"Clear search",onClick:()=>setInput("")}}>{tr("Try a different package name.")}</Empty>
          )}
        </div>
      </SkeletonReveal>
    </section>
    {!query && extensionSettings.length > 0 && <section className="settings-card settings-card-stack">
      <SettingsHeading title={tr("Extension settings")} description={tr("Keys in settings.json owned by installed extensions and packages. Pi preserves them; the owning extension reads them at startup.")} />
      <ConfigList settings={extensionSettings} onSave={async (key, value) => { await saveSetting(key, value); setExtensionSettings((await fetchSettings(true)).settings.filter(s => s.ui?.tab === "other" && s.key !== "modelRoles")); }} onReset={async key => { await resetSetting(key); setExtensionSettings((await fetchSettings(true)).settings.filter(s => s.ui?.tab === "other" && s.key !== "modelRoles")); }} />
    </section>}
    </>}
    </div>
    {release && <PackageReleases pkg={release} cwd={release.scope === "project" ? projectPath ?? cwd : cwd} busy={busy} failure={failure}
      onClose={() => { setRelease(undefined); setFailure(""); }}
      onInstall={version => void run("pin", release.source, release.scope, version)}/>}
    <Dialog open={!!pending} onOpenChange={open => { if (!open && !busy) { setPending(null); setFailure(""); } }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{isInstall ? tr("Install package?") : tr("Remove package?")}</DialogTitle><DialogDescription className="break-all">{pending?.label}</DialogDescription></DialogHeader>
        <Notice error={failure} />
        {isInstall && <code className="select-text break-all text-xs">{tr("pi install ")}{pending?.target}{scope === "project" ? " -l" : ""}</code>}
        {isInstall && <p className="text-xs text-muted-foreground">{tr("Only install packages you trust. Install scripts and extensions can run code on this device. It also affects the Pi CLI in the chosen scope.")}</p>}
        {isInstall && projectPath && <fieldset className="space-y-2 text-sm">
          <legend className="mb-2 text-xs text-muted-foreground">{tr("Install scope")}</legend>
          <label className="flex items-center gap-2"><input type="radio" name="package-scope" disabled={!installedList.data?.projectTrusted} checked={scope === "project"} onChange={() => setScope("project")} />{tr("This project")} {installedList.data?.projectTrusted ? tr("(.pi/settings.json)") : tr("(requires saved project trust)")}</label>
          <label className="flex items-center gap-2"><input type="radio" name="package-scope" checked={scope === "user"} onChange={() => setScope("user")} />{tr("All projects (~/.pi/agent/settings.json)")}</label>
        </fieldset>}
        {isInstall && <p className="text-xs text-muted-foreground">{tr("Oh My GUI supports Pi dialogs, status text and text widgets. Custom terminal screens, key handlers and editor replacements require the Pi CLI.")}</p>}
        {!isInstall && <p className="text-xs text-muted-foreground">{tr("Removing deletes the package declaration and its installed files. Pi applies the change when active chats are idle.")}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => { setPending(null); setFailure(""); }}>{tr("Cancel")}</Button>
          <Button disabled={busy} onClick={() => pending && void run(pending.action, pending.target, scope)}>{busy ? tr("Working…") : isInstall ? tr("Install") : tr("Remove")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={!!config} onOpenChange={open => { if (!open && !configBusy) { setConfig(null); setConfigError(""); } }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{tr("Package config")}</DialogTitle><DialogDescription className="break-all">{config?.path}</DialogDescription></DialogHeader>
        <Notice error={configError} />
        <Textarea aria-label={tr("Package config JSON")} rows={14} readOnly={configBusy} value={config?.text ?? ""} onChange={e => setConfig(current => current && { ...current, text: e.target.value })} className="font-mono text-xs" />
        <p className="text-xs text-muted-foreground">{tr("Saved with a .bak backup. The owning extension reads this file; reload the session to apply changes.")}</p>
        <DialogFooter>
          <Button variant="outline" disabled={configBusy} onClick={() => { setConfig(null); setConfigError(""); }}>{tr("Cancel")}</Button>
          <Button disabled={configBusy} onClick={() => void saveConfig()}>{configBusy ? tr("Saving…") : tr("Save config")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
