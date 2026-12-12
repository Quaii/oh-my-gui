import {SettingsFilter} from "./SettingsHeading";
import { minimumDownloads, minimumStars, type Listing } from "../../../../shared/marketplace";
import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { SlidingTabs } from "@/components/ui/sliding-tabs";
import { Package, Download, ExternalLink, RefreshCw } from "lucide-react";
import { SettingsHeading } from "./SettingsHeading";
import { useEffect, useState, useRef } from "react";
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

function PackageArtwork({pkg}:{pkg:Pick<GalleryPackage,"name"|"id"|"repository">}){
  const [failed,setFailed]=useState(false);
  const github=pkg.repository?.replace(/^git\+/,"").match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  const hue=Array.from(pkg.id).reduce((n,c)=>(n*31+c.charCodeAt(0))%360,0);
  return <div aria-hidden className="relative grid aspect-[2/1] place-items-center overflow-hidden rounded-xl" style={{background:`radial-gradient(ellipse at 75% 110%,hsl(${hue} 55% 60%),transparent 65%),linear-gradient(120deg,hsl(${hue} 24% 14%),hsl(${hue+45} 38% 36%))`}}>
    <span className="text-4xl font-semibold tracking-tight text-white/90">{pkg.name.split("/").pop()?.replace(/^pi-/,"").slice(0,2).toUpperCase()}</span>
    {github&&!failed&&<img alt="" className="absolute inset-0 size-full object-cover" loading="lazy" referrerPolicy="no-referrer" src={`https://opengraph.githubassets.com/1/${github[1]}/${github[2]}`} onError={()=>setFailed(true)}/>}
  </div>
}
export default function ExtensionsPanel({ cwd, projectPath, onRestart }: { cwd: string; projectPath?: string; onRestart: () => void }) {
  const [view,setView]=useState("browse");
  const sentinel=useRef<HTMLButtonElement>(null);
  const requestId=useRef(0);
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

  useEffect(()=>{
    const timer=setTimeout(()=>void search(),query?300:0);
    return ()=>{clearTimeout(timer);requestId.current++;};
  },[query]);
  useEffect(()=>{
    const el=sentinel.current;
    if(!el || searching || searchError || !gallery || view!=="browse" || query!==searched)return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();void search(gallery.from+30);}
    },{rootMargin:"350px"});
    observer.observe(el);
    return ()=>observer.disconnect();
  },[gallery,searching,searchError,view,query,searched]);

  async function search(from = 0) {
    const id=++requestId.current;
    if (!from) { setGallery(null); setSearched(query); }
    setSearching(true);
    setSearchError("");
    try {
      const result = await get<{ total: number; from: number; packages: GalleryPackage[] }>(`/api/packages/search?q=${encodeURIComponent(from ? searched : query)}&from=${from}`);
      if(id!==requestId.current)return;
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
    <Notice error={pending || config ? undefined : failure} text={notice}/>
    <div className="settings-toolbar flex flex-wrap items-center gap-3">

      {view==="browse" && <SettingsFilter aria-label="Search Pi packages" placeholder="Search Pi packages…" value={query} onChange={e=>setQuery(e.target.value)}/>}
      <SlidingTabs value={view} onChange={setView} label="Marketplace" controls="package-library"
        tabs={[{id:"browse",label:gallery?"Discover · "+gallery.total.toLocaleString():"Discover"},{id:"reviewed",label:"Installable"},{id:"installed",label:"Installed · "+packages.length}]}/>
      {view==="browse" && <Button title="Refresh catalog" aria-label="Refresh catalog" size="icon" disabled={searching} onClick={()=>void search()}><RefreshCw className={searching?"animate-spin":""}/></Button>}
    </div>
    <div id="package-library" className="settings-stack">
    {view==="browse"?<>
      <span className="sr-only" role="status">{gallery?gallery.total+" results":"Searching npm…"}</span>
      <Notice error={searchError}/>
      {!gallery && searching && <PanelSkeleton panel="extensions"/>}
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr))]">
        {gallery?.packages.map(pkg=><article key={pkg.id} className="settings-card flex min-w-0 flex-col gap-3"><PackageArtwork pkg={pkg}/>
          <div className="flex items-center gap-3">
            
            <div className="min-w-0 flex-1">
              <a className="block truncate text-sm font-semibold hover:underline" title={pkg.name} href={pkg.npmUrl} target="_blank" rel="noreferrer">{pkg.name}</a>
              <p className="truncate text-xs text-muted-foreground">v{pkg.version}{pkg.publishedAt && " · "+new Date(pkg.publishedAt).toLocaleDateString()}</p>
            </div>
            <a href={pkg.npmUrl} target="_blank" rel="noreferrer" aria-label={"Open "+pkg.name+" on npm"}><ExternalLink className="size-4"/></a>
          </div>
          <p title={pkg.description} className="line-clamp-3 break-words text-[13px] leading-relaxed text-muted-foreground">{pkg.description}</p>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Download className="size-3.5"/>{downloads(pkg.downloadsLastWeek)||"No data"}</span>
            {catalogAction(pkg)}
          </div>
        </article>)}
      </div>
      {gallery && !gallery.total && <p>No packages match your search.</p>}
      {gallery && gallery.from+30<gallery.total && <Button ref={sentinel} variant="secondary" disabled={searching} onClick={()=>void search(gallery.from+30)}>{searching?"Loading…":searchError?"Retry":"Load more"}</Button>}
    </>:view==="reviewed"?<>
      <SettingsHeading title="Reviewed releases" description={`In-app installation requires a listed version, at least ${minimumDownloads.toLocaleString()} weekly downloads and ${minimumStars} repository stars. Review each package before installing.`} action={<Button variant="secondary" disabled={shortlist.loading} onClick={()=>setCatalogRefresh(v=>v+1)}>Refresh</Button>}/>
      <Notice error={shortlist.error}/>
      {shortlist.loading && <PanelSkeleton panel="extensions"/>}
      <div className="grid gap-4 sm:grid-cols-2">{shortlist.data?.listings.map(item=><article className="settings-card flex flex-col gap-3" key={item.name}>
        <PackageArtwork pkg={{id:item.name,name:item.name,repository:"https://github.com/"+item.repo}}/><h3 className="settings-heading-title">{item.title}</h3>
        <a href={"https://github.com/"+item.repo} target="_blank" rel="noreferrer" className="break-all text-xs hover:underline">{item.name}@{item.version} · {item.license}</a>
        <p className="text-sm">{item.description}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">{item.impact}</p>
        {item.blocked && <p className="text-xs text-destructive">{item.blocked}</p>}
        <div className="mt-auto flex items-center justify-between gap-2 text-xs"><span>{downloads(item.downloads)} · {item.stars??"—"} stars</span>{installButton(item)}</div>
      </article>)}</div>
    </>:<>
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
    </>}
    </div>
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
        {isInstall && <p className="text-xs text-muted-foreground">Oh My GUI supports Pi dialogs, status text and text widgets. Custom terminal screens, key handlers and editor replacements require the Pi CLI.</p>}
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
