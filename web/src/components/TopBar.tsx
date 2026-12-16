import { tr } from "@/lib/language";
import {useMemo, type ReactNode} from 'react';
import {DesktopWindowControls,dragDesktopWindow,hasCustomChrome} from "./DesktopWindowControls";
import {LogOut,FolderOpen} from 'lucide-react';
import {PlanUsageMenu} from './PlanUsageMenu';
import {useFileBrowserShortcut} from './WorkspaceCommands';
import {Button} from '@/components/ui/button';
import {Tooltip,TooltipContent,TooltipTrigger} from '@/components/ui/tooltip';
import {Activity,Menu,ChevronRight,Folder} from './NavigationIcons';
function ToolbarSlot({ shown, width, children }: { shown: boolean; width: number; children: ReactNode }) {
  if (!shown) return null;
  return <div className="workspace-toolbar-slot ms-2" style={{ width }}>{children}</div>;
}
const titleLimit = 36;
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;

function compactTitle(title: string) {
  const line = title.trim().split(/\r?\n/, 1)[0];
  if (line.length <= titleLimit) return line;
  const characters = graphemes
    ? Array.from(graphemes.segment(line), part => part.segment)
    : Array.from(line);
  return characters.length > titleLimit
    ? characters.slice(0, titleLimit - 1).join("").trimEnd() + "…"
    : line;
}

export interface TopBarProps {actions?:ReactNode;home?:boolean;showWindowControls?:boolean;title:string;onOpenFiles?:()=>void;filesOpen?:boolean;showWorkspaceCards?:boolean;inProject?:boolean;onLeaveProject?:()=>void;cwd?:string;connected?:boolean;chatKey?:string;modelId?:string;provider?:string;running:boolean;notice?:string|null;contextPercent?:number;railOpen:boolean;onOpenSidebar:()=>void;onToggleRail:()=>void;inspector?:React.ReactNode;}
export function TopBar(p:TopBarProps){
  const title = useMemo(() => compactTitle(p.title), [p.title]);
  const fileBrowserShortcut = useFileBrowserShortcut();
  return <header onMouseDown={dragDesktopWindow} className="workspace-header relative z-20 flex shrink-0 items-center"><div className="md:hidden"><Button variant="ghost" size="icon" aria-label={tr("Open navigation")} onClick={p.onOpenSidebar} className="floating-toolbar-button size-9 text-muted-foreground"><Menu className="size-4"/></Button></div>{!p.home && <div className="workspace-breadcrumb flex min-w-0 items-center gap-2 text-[13px]">
    {!p.home && p.inProject && <>
      <Folder className="hidden size-3.5 shrink-0 text-muted-foreground sm:block" />
      <span className="hidden max-w-36 truncate text-muted-foreground sm:block">
        {p.cwd?.split(/[\\/]/).filter(Boolean).pop() || tr("Project")}
      </span>
      <ChevronRight className="hidden size-3 text-muted-foreground/50 sm:block" />
    </>}
    <span className="min-w-0 max-w-[20rem] truncate font-medium" title={p.title}>{title}</span>
    {!p.home && p.inProject && (
      <Tooltip>
        <TooltipTrigger asChild>
          <button aria-label={tr("Leave project")} onClick={p.onLeaveProject} className="ml-1 grid size-6 place-items-center rounded-md text-muted-foreground hover:text-foreground">
            <LogOut className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{tr("Leave project and start a workspace chat")}</TooltipContent>
      </Tooltip>
    )}
  </div>}
 {!p.home && p.connected && p.provider && <PlanUsageMenu key={p.provider} provider={p.provider} />}
 <div className="workspace-header-actions ml-auto flex shrink-0 items-center">
   <div className="flex items-center gap-[var(--space-toolbar-actions)]">
     {p.actions}
     {p.onOpenFiles && (
       <Tooltip>
         <TooltipTrigger asChild>
           <Button variant="ghost" size="icon" aria-label={tr("Open files")} aria-pressed={!!p.filesOpen}
             onClick={p.onOpenFiles} className="floating-toolbar-button size-9 text-muted-foreground">
             <FolderOpen className="size-4"/>
           </Button>
         </TooltipTrigger>
         <TooltipContent sideOffset={6}>{tr("Open files ·")} {fileBrowserShortcut}</TooltipContent>
       </Tooltip>
     )}
   </div>
   <ToolbarSlot shown={!!p.showWorkspaceCards} width={36}>{p.showWorkspaceCards && <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label={tr("Workspace cards")} aria-pressed={p.railOpen} onClick={p.onToggleRail} className="floating-toolbar-button size-9 text-muted-foreground"><Activity className="size-4"/></Button></TooltipTrigger><TooltipContent sideOffset={6}>{tr("Workspace cards")}</TooltipContent></Tooltip>}</ToolbarSlot>
   <ToolbarSlot shown={p.showWindowControls!==false&&hasCustomChrome()} width={108}><DesktopWindowControls/></ToolbarSlot>
 </div>{p.inspector&&<div className="workspace-context-cards absolute w-[340px]">{p.inspector}</div>}</header>;}
