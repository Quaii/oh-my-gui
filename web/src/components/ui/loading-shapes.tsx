import { tr, localMessage } from "@/lib/language";
import type { ReactNode } from "react";
import { Skeleton } from "./skeleton";
import { NativeSettingsSkeleton } from "./native-settings-skeleton";

const repeat = (count: number, render: (index: number) => ReactNode) => Array.from({length: count}, (_, i) => render(i));
const toggle = <Skeleton className="h-5 w-9 shrink-0 rounded-full"/>;
const button = <Skeleton className="h-8 w-20 shrink-0 rounded-[var(--radius-control)]"/>;
function Lines({detail = false}: {detail?: boolean}) {
  return <div className="min-w-0 flex-1 space-y-2 py-1">
    <Skeleton className="h-3.5 w-36 max-w-full"/>
    <Skeleton className={detail ? "h-3 w-11/12" : "h-3 w-3/5 max-w-64"}/>
    {detail && <Skeleton className="h-3 w-2/3"/>}
  </div>;
}

function Heading({description, action}: {description?: boolean; action?: ReactNode}) {
  return <header className="settings-heading">
    <div className="settings-heading-copy">
      <div className="flex h-[21px] items-center"><Skeleton className="h-4 w-32"/></div>
      {description && <div className="mt-1 flex h-[19px] items-center"><Skeleton className="h-3 w-44"/></div>}
    </div>
    {action && <div className="settings-heading-action">{action}</div>}
  </header>;
}

function Toolbar({children}: {children?: ReactNode}) {
  return <div className="settings-toolbar">
    <div className="settings-filter px-3"><Skeleton className="size-3.5 rounded-full"/><Skeleton className="h-3 w-28"/></div>
    {children}
  </div>;
}

function LegendRow({percent = false}: {percent?: boolean}) {
  return <div className="flex items-center gap-2">
    <Skeleton className="size-2 rounded-full"/><Skeleton className="h-3 w-24"/>
    {percent && <Skeleton className="ml-auto h-3 w-12"/>}
  </div>;
}

// Use the dashboard's responsive grid, chart bounds and row heights even before there is data.
export function UsageSkeleton() {
  return <div className="settings-stack">
    <div className="usage-summary settings-card settings-card-flush">
      {repeat(3, i => <div key={i} className="usage-summary-cell">
        <div className="flex h-4 items-center"><Skeleton className="h-3 w-24 max-w-full"/></div>
        <div className="my-2 flex h-[1.25em] items-center"><Skeleton className="h-[.85em] w-4/5 max-w-28"/></div>
        <div className="flex h-4 items-center"><Skeleton className="h-2.5 w-11/12"/></div>
      </div>)}
    </div>
    <div className="usage-chart-grid">
      <section className="settings-card">
        <Heading description action={<Skeleton className="h-[var(--control-height)] w-52 max-w-full rounded-[var(--radius-floating)]"/>}/>
        <div className="grid h-[288px] grid-cols-[32px_1fr] gap-x-3 pb-1 pr-4 pt-3">
          <div className="flex flex-col items-end justify-between">{repeat(5, i => <Skeleton className="h-2 w-6" key={i}/>)}</div>
          <div className="relative flex items-end justify-around gap-[3%] px-[3%]">
            <div className="absolute inset-0 flex flex-col justify-between">{repeat(5, i => <div key={i} className="border-t border-dashed border-border"/>)}</div>
            <svg className="absolute inset-0 size-full text-muted-foreground opacity-25" preserveAspectRatio="none" viewBox="0 0 300 120" aria-hidden>
              <path d="M0 94 C35 94 46 46 80 46 S132 76 164 76 S212 21 240 21 S278 54 300 54 L300 120 H0 Z" fill="currentColor" fillOpacity=".25"/>
              <path d="M0 94 C35 94 46 46 80 46 S132 76 164 76 S212 21 240 21 S278 54 300 54" fill="none" stroke="currentColor" strokeWidth="2"/>
            </svg>
          </div>
          <div className="col-start-2 flex h-7 items-end justify-between">{repeat(3, i => <Skeleton key={i} className="h-2.5 w-1/5"/>)}</div>
        </div>
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2"><LegendRow/><LegendRow/></div>
      </section>
      <section className="settings-card">
        <Heading action={<Skeleton className="h-[var(--control-height)] w-36 max-w-full rounded-[var(--radius-floating)]"/>}/>
        <div className="relative mb-3 grid h-[210px] place-items-center">
          <Skeleton className="size-[180px] rounded-full" style={{maskImage:"radial-gradient(circle, transparent 68px, black 69px)"}}/>
          <div className="absolute grid justify-items-center gap-2"><Skeleton className="h-5 w-20"/><Skeleton className="h-3 w-12"/></div>
        </div>
        <div className="usage-model-list--share">{repeat(3, i => <div key={i} className="grid h-[var(--usage-row-height)]"><LegendRow percent/></div>)}</div>
      </section>
    </div>
    <div className="usage-chart-grid">
      <section className="settings-card">
        <Heading action={<Skeleton className="h-3 w-24"/>}/>
        <div className="usage-model-list--cost">{repeat(4, i => <div key={i} className="grid h-[var(--usage-row-height)] content-center gap-2">
          <LegendRow percent/><Skeleton className="h-2 w-full rounded-full"/>
        </div>)}</div>
      </section>
      <section className="settings-card flex flex-col"><Heading/>
        <div className="usage-general-stats">{repeat(6, i => <div key={i} className="flex items-center justify-between py-3">
          <Skeleton className="h-3 w-1/2"/><Skeleton className="h-3 w-1/5"/>
        </div>)}</div>
      </section>
    </div>
    <div className="settings-card settings-card-flush overflow-hidden">
      {repeat(4, i => <div key={i} className={"grid grid-cols-[2fr_repeat(5,1fr)] items-center gap-4 p-4 " + (i ? "border-t border-border" : "bg-secondary/50")}>
        {i ? <Lines/> : <Skeleton className="h-3 w-1/2"/>}
        {repeat(5, j => <Skeleton key={j} className="h-3 w-2/3"/>)}
      </div>)}
    </div>
    <section className="settings-card flex flex-wrap items-center gap-3"><Lines/>{button}</section>
  </div>;
}

export function ModelsSkeleton() {
  return <div className="settings-stack">
    <div className="settings-card settings-card-list">
      <div className="grid items-center gap-3 py-4 lg:grid-cols-[100px_minmax(0,1fr)_128px]">
        <Skeleton className="h-3 w-12"/><Skeleton className="h-9 w-full"/><Skeleton className="h-9 w-full"/>
      </div>
    </div>
    {button}
  </div>;
}

export function McpSkeleton({discovery=false}: {discovery?: boolean}) {
  if (discovery) return <div className="settings-group-body settings-card settings-card-list">
    {repeat(3, i => <div key={i} className="settings-card-row py-3"><Lines/><Skeleton className="size-4 shrink-0 rounded"/></div>)}
  </div>;
  return <div className="settings-card-stack">{repeat(3, i =>
    <div className="settings-card settings-card-flush" key={i}>
      <div className="flex items-center gap-2 px-4 py-3">
        <Lines/>{button}{toggle}<Skeleton className="size-5"/>
      </div>
    </div>)}</div>;
}

export function EditorSkeleton() {
  return <div className="h-48 space-y-3 overflow-hidden rounded-[var(--radius-control)] bg-secondary p-3">
    {[75,45,84,65,56,30,68].map((width,i) => <Skeleton key={i} className="h-3" style={{width:width+"%"}}/>)}
  </div>;
}

function ContextSkeleton() {
  return <div className="settings-card settings-card-stack">
    <Heading/><Skeleton className="h-3 w-5/6"/>
    {repeat(2, i => <div key={i} className="flex items-center justify-between gap-4"><Skeleton className="h-3 w-52 max-w-[70%]"/>{toggle}</div>)}
    <Toolbar>{button}</Toolbar>
    {repeat(3, i => <div key={i} className="flex items-center gap-3 py-2"><Skeleton className="h-3 w-16"/><Skeleton className="h-3 w-32"/></div>)}
    <div className="flex items-center justify-between"><Skeleton className="h-3 w-28"/>{button}</div>
    <EditorSkeleton/>
    <div className="flex gap-2">{button}{button}</div>
  </div>;
}

function RoutingSkeleton() {
  return <div className="settings-stack">
    <div className="settings-card flex items-center justify-between gap-4"><Lines/>{toggle}</div>
    <div className="settings-card settings-card-flush grid h-[570px] place-items-center overflow-hidden">
      <div className="grid w-[88%] max-w-[812px] grid-cols-[240fr_180fr_280fr] items-center gap-x-[6%] gap-y-5">
        <Skeleton className="row-span-3 h-28 rounded-[var(--radius-card)]"/>
        {repeat(3, i => <Skeleton key={i} className="col-start-2 h-16 rounded-[var(--radius-card)]" style={{gridRow:i+1}}/>)}
        {repeat(3, i => <Skeleton key={i} className="col-start-3 h-36 rounded-[var(--radius-card)]" style={{gridRow:i+1}}/>)}
      </div>
    </div>
    <Skeleton className="h-3 w-3/4"/>
    <div className="settings-card settings-card-stack"><Heading/><Skeleton className="h-9 w-full"/><Skeleton className="h-24 w-full"/></div>
  </div>;
}

export function ChatSkeleton() {
  return <div className="transcript-list">
    <Skeleton className="ml-auto h-12 w-3/5 rounded-[var(--radius-card)]"/>
    <div className="space-y-3">
      <Skeleton className="mb-5 h-3 w-28"/>
      <Skeleton className="h-3.5 w-full"/><Skeleton className="h-3.5 w-11/12"/><Skeleton className="h-3.5 w-3/5"/>
    </div>
  </div>;
}

export function SidebarChatsSkeleton() {
  return <div aria-busy="true" aria-label={tr("Loading chats")} className="workspace-sidebar-chat-groups">
    <div>
      <div className="workspace-sidebar-date"><Skeleton className="h-2.5 w-16"/></div>
      <div className="workspace-sidebar-rows">{repeat(5, i =>
        <div key={i} className="flex h-9 items-center gap-2 px-3">
          <Skeleton className="h-3" style={{width: [74,56,82,62,70][i]+"%"}}/>
          <Skeleton className="ml-auto h-2.5 w-5"/>
        </div>)}</div>
    </div>
  </div>;
}

export function RepositorySkeleton() {
  return <div className="space-y-4">
    <div className="flex justify-between"><Skeleton className="h-3 w-14"/><Skeleton className="h-3 w-20"/></div>
    <div className="flex gap-5">{repeat(2, i => <div key={i} className="space-y-2">
      <Skeleton className="h-2.5 w-16"/><div className="flex items-center gap-2"><Skeleton className="size-7 rounded-full"/><Skeleton className="h-3 w-12"/></div>
    </div>)}</div><Skeleton className="h-3 w-3/5"/>
  </div>;
}

export function WorkSkeleton() {
  return <div className="home-work-card"><Skeleton className="my-1 h-3.5 w-2/3"/><Skeleton className="my-0.5 h-3 w-2/5"/></div>;
}

export function HomeSkeleton() {
  return <div className="home-dashboard">
    <div className="home-heading">
      <Skeleton className="h-8 w-64 max-w-full"/>
      <div className="flex gap-2">{button}{button}</div>
    </div>
    <div className="home-layout">
      <div className="home-section">
        <div className="home-section-heading"><Skeleton className="h-4 w-28"/><Skeleton className="size-6"/></div>
        <div className="home-work-list"><WorkSkeleton/></div>
      </div>
      <div className="home-side">
        {repeat(2, i => <div className="home-section" key={i}>
          <div className="home-section-heading"><Skeleton className="h-4 w-24"/></div>
          <div className="home-list-card">{repeat(i ? 3 : 2, j => <div key={j} className="home-list-row">
            <Skeleton className="size-4 shrink-0"/>{i ? <Lines/> : <Skeleton className="my-1 h-3 w-1/2"/>}
          </div>)}</div>
        </div>)}
      </div>
    </div>
  </div>;
}

function SkillsSkeleton() {
  return <div className="settings-card-stack">{repeat(5, i =>
    <div className="skill-row settings-card settings-card-row" key={i}><Lines detail/>{toggle}</div>)}</div>;
}

export function ToolsSkeleton() {
  return <div className="settings-stack"><Heading description/>
    <section className="settings-card">{repeat(6, i =>
      <div key={i} className="flex items-center gap-3 border-b border-border/50 py-4 last:border-0"><Lines/>{toggle}</div>)}</section>
  </div>;
}

function RuntimeSkeleton() {
  return <div className="settings-stack">
    <div className="grid gap-[var(--space-content)] sm:grid-cols-3">{repeat(3, i =>
      <div className="settings-card" key={i}>
        <Skeleton className="mb-4 size-5"/><Skeleton className="my-1 h-6 w-1/2"/><Skeleton className="mt-2 h-3 w-24 max-w-full"/>
      </div>)}</div>
    <section className="settings-card settings-card-list">{repeat(10, i =>
      <div className="setting-row" key={i}><Skeleton className="my-1 h-3 w-28"/><Skeleton className="h-3 w-44 max-w-full"/></div>)}</section>
    <div className="settings-card settings-card-row"><Lines/>{button}</div>
  </div>;
}

export function ProviderSkeleton({rows=5, custom=false}: {rows?: number; custom?: boolean}) {
  return <div className="settings-card-stack">{repeat(rows, i =>
    <div className="settings-card flex flex-wrap items-center gap-3" key={i}>
      <Skeleton className="size-6 shrink-0"/><Lines/>
      {custom ? <Skeleton className="h-3 w-20"/> : button}
    </div>)}</div>;
}

export function CustomProvidersSkeleton() {
  return <ProviderSkeleton custom rows={2}/>;
}

export const galleryGrid = "grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,290px),1fr))]";

export function GallerySkeleton() {
  return <div className={galleryGrid}>{repeat(6, i =>
    <div key={i} className="settings-card flex min-w-0 flex-col gap-3">
      <Skeleton className="h-28 w-full rounded-[var(--radius-control)]"/>
      <div className="flex h-5 items-center"><Skeleton className="h-3.5 w-3/5"/></div>
      <div className="grid gap-2 py-1"><Skeleton className="h-3 w-full"/><Skeleton className="h-3 w-4/5"/><Skeleton className="h-3 w-2/5"/></div>
      <div className="mt-auto flex items-center justify-between gap-3 pt-2"><Skeleton className="h-3 w-1/2"/>{button}</div>
    </div>)}</div>;
}

export function InstalledSkeleton() {
  return <div className="divide-y divide-border">{repeat(4, i =>
    <div key={i} className="flex flex-wrap items-center gap-2 py-3"><Lines/>{button}{button}</div>)}</div>;
}

function CatalogSkeleton({commands}: {commands: boolean}) {
  return <div className="settings-stack">
    {!commands && <Heading description/>}
    <Toolbar><Skeleton className="h-9 w-36"/><Skeleton className="size-9"/></Toolbar>
    {commands && <><Skeleton className="h-9 w-2/3"/><Heading/></>}
    <div className="settings-card settings-card-list divide-y divide-border">
      {repeat(commands ? 6 : 8, i => <div className="settings-card-row py-[var(--space-row)]" key={i}>
        {!commands && <Skeleton className="size-4"/>}<Lines/>{commands && button}{toggle}
      </div>)}
    </div>
    {!commands && <><Heading description/><ModelsSkeleton/></>}
  </div>;
}

export function PanelSkeleton({panel}: {panel: string}) {
  switch (panel) {
    case "usage": return <UsageSkeleton/>;
    case "routing": return <RoutingSkeleton/>;
    case "models":
    case "commands": return <CatalogSkeleton commands={panel === "commands"}/>;
    case "skills": return <SkillsSkeleton/>;
    case "context-files": return <ContextSkeleton/>;
    case "runtime": return <RuntimeSkeleton/>;
    case "capabilities": return <>
      <Skeleton className="mb-4 h-4 w-3/5"/>
      <div className="settings-card settings-card-list divide-y">{repeat(10, i =>
        <div key={i} className="settings-card-row py-3"><Skeleton className="my-1 h-3 w-36"/><Skeleton className="h-3 w-20"/></div>)}</div>
    </>;
    default: return <NativeSettingsSkeleton panel={panel}/>;
  }
}

// Lazy chunks include their own headings and toolbars. Data loaders replace just the body.
export function SettingsPanelFallback({panel, heading}: {panel: string; heading?: ReactNode}) {
  const description = <div className="grid gap-2 py-1"><Skeleton className="h-3.5 w-full"/><Skeleton className="h-3.5 w-2/3"/></div>;
  return <div aria-busy="true" className="settings-panel-loading" role="status" aria-label={tr("Loading settings")}>
    {heading}
    {panel === "extensions" ? <div className="settings-stack">
      <Toolbar><Skeleton className="h-9 w-44"/><Skeleton className="size-9"/></Toolbar>
      <div className="settings-toolbar">{repeat(3, i => <Skeleton className="h-9 w-32" key={i}/>)}</div>
      <GallerySkeleton/>
    </div> : panel === "native" ? <div className="settings-stack">
      {localMessage(description)}<Skeleton className="h-14 w-1/2"/><Skeleton className="h-8 w-16"/><InstalledSkeleton/>
    </div> : panel === "usage" ? <div className="usage-dashboard"><UsageSkeleton/></div> :
      <div className="settings-stack">
        {(panel === "routing" || panel === "capabilities") && localMessage(description)}
        {panel === "capabilities" && <Toolbar>{button}</Toolbar>}
        <PanelSkeleton panel={panel}/>
      </div>}
  </div>;
}
