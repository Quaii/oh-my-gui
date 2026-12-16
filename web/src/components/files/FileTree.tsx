import { tr } from "@/lib/language";
import { Notice, Empty } from "@/components/ui/feedback";
import {useEffect,useRef,useState} from 'react';
import {ChevronRight,Folder,FolderOpen,RotateCcw,Search} from '../NavigationIcons';
import {api} from '../../lib/api';
import {containsPath,fileName,pathKey} from '../../lib/editor-session';
import {FileIcon} from '../FilesChanged';
import {Input} from '../ui/input';
import {Skeleton} from '../ui/skeleton';
import {Button} from '../ui/button';
import {Select,SelectTrigger,SelectContent,SelectItem,SelectValue} from '../ui/select';
import {ScrollArea} from '../ui/scroll-area';
type Entry={name:string;path:string;directory:boolean};
type Listing={path:string;roots:string[];entries:Entry[];total:number;nextOffset:number|null};
function Directory({chatKey,sessionId,hidden,path,selected,onOpen,query='',revision,depth=0}:{chatKey:string;sessionId:string;hidden:boolean;path:string;selected:string|null;onOpen:(path:string)=>void;query?:string;revision:number;depth?:number}){
 const [data,setData]=useState<Listing|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0),[more,setMore]=useState(false);
 const url='/api/files?'+new URLSearchParams({key:chatKey,expectedSession:sessionId,path,q:query});
 const request=useRef<{controller:AbortController;paging:boolean;url:string;revision:number;retry:number}|null>(null);
 useEffect(()=>{
   if(hidden)return;
   const controller=new AbortController();
   const {signal}=controller;
   request.current={controller,paging:false,url,revision,retry};
   setLoading(true);setMore(false);setError('');
   void api<Listing>(url,{signal}).then(value=>{
     if(!signal.aborted)setData(value);
   }).catch((error:Error)=>{
     if(!signal.aborted)setError(error.message);
   }).finally(()=>{
     if(!signal.aborted)setLoading(false);
   });
   return ()=>controller.abort();
 },[url,revision,retry,hidden]);
 async function loadMore(){
   const current=request.current;
   if(!data||data.nextOffset===null||loading||!current||current.paging||
      current.url!==url||current.revision!==revision||current.retry!==retry||current.controller.signal.aborted)return;
   const {signal}=current.controller;
   current.paging=true;setMore(true);
   try{
     const next=await api<Listing>(url+'&offset='+data.nextOffset,{signal});
     if(!signal.aborted)setData(old=>old?{...next,entries:[...old.entries,...next.entries]}:next);
   }catch(error){
     if(!signal.aborted)setError(error instanceof Error?error.message:tr('Couldn’t read this folder'));
   }finally{
     current.paging=false;
     if(!signal.aborted)setMore(false);
   }
 }
 if(loading&&!data)return <div aria-label={tr("Loading folder")} aria-busy="true">
   {[96,124,80,112].map(width=><div key={width} className="file-browser-entry pointer-events-none" style={{paddingLeft:8+depth*12}}>
     <Skeleton className="size-3"/><Skeleton className="size-3.5"/><Skeleton className="h-3 max-w-full" style={{width}}/>
   </div>)}
 </div>;
 if(error)return <Notice title={tr("Couldn’t read this folder")} error={error} retry={()=>setRetry(n=>n+1)}/>;
 if(!data?.entries.length)return <Empty compact search={!!query} title={query ? tr("No matching files or folders") : tr("Empty folder")}>
   {query ? tr("Try a shorter name or clear the folder filter.") : tr("Add files here, then refresh Explorer.")}
 </Empty>;
 return <><div role="group" aria-busy={loading}>{data.entries.map(entry=><TreeEntry key={entry.path} sessionId={sessionId} hidden={hidden} entry={entry} selected={selected} onOpen={onOpen} chatKey={chatKey} revision={revision} depth={depth}/>)}</div>{data.nextOffset!==null&&<Button size="sm" variant="ghost" className="my-1 w-full text-xs" disabled={more||loading} onClick={()=>void loadMore()}>{more?tr("Loading…"):tr("Show more")} · {data.entries.length} {tr("of")} {data.total}</Button>}</>;
}
function TreeEntry({entry,selected,onOpen,chatKey,sessionId,hidden,revision,depth}:{entry:Entry;sessionId:string;hidden:boolean;selected:string|null;onOpen:(path:string)=>void;chatKey:string;revision:number;depth:number}){
 const [open,setOpen]=useState(!!selected&&entry.directory&&containsPath(entry.path,selected));
 useEffect(()=>{if(selected&&entry.directory&&containsPath(entry.path,selected))setOpen(true);},[selected,entry.path]);
 const selectedFile=!!selected&&pathKey(selected)===pathKey(entry.path);
 return <div role="treeitem" aria-expanded={entry.directory?open:undefined} aria-selected={selectedFile}><button type="button" className={'file-browser-entry '+(selectedFile?'is-selected':'')} style={{paddingLeft:8+depth*12}} title={entry.path} aria-label={tr(entry.directory?(open?"Collapse folder":"Expand folder"):"Open file")+" "+entry.name} onClick={()=>entry.directory?setOpen(value=>!value):onOpen(entry.path)} onKeyDown={event=>{if(entry.directory&&event.key==='ArrowRight'){event.preventDefault();setOpen(true);}if(entry.directory&&event.key==='ArrowLeft'){event.preventDefault();setOpen(false);}}}>{entry.directory?<ChevronRight className={'size-3 shrink-0 transition-transform '+(open?'rotate-90':'')}/>:<span className="w-3 shrink-0"/>}{entry.directory?open?<FolderOpen className="size-3.5 shrink-0 text-muted-foreground"/>:<Folder className="size-3.5 shrink-0 text-muted-foreground"/>:<FileIcon path={entry.path}/>}<span className="truncate">{entry.name}</span></button>{entry.directory&&open&&<Directory chatKey={chatKey} sessionId={sessionId} hidden={hidden} path={entry.path} selected={selected} onOpen={onOpen} revision={revision} depth={depth+1}/>}</div>;
}
export function FileTree({id,collapsed,chatKey,sessionId,hidden,roots,root,onRootChange,selected,onOpen,revision}:{id:string;collapsed:boolean;chatKey:string;sessionId:string;hidden:boolean;roots:string[];root:string;onRootChange:(path:string)=>void;selected:string|null;onOpen:(path:string)=>void;revision:number}){
 const [query,setQuery]=useState(''),[filter,setFilter]=useState(''),[refresh,setRefresh]=useState(0);
 useEffect(()=>{const timer=setTimeout(()=>setFilter(query.trim()),150);return()=>clearTimeout(timer);},[query]);
 useEffect(()=>{setQuery('');setFilter('');},[root]);
 return <nav id={id} hidden={collapsed} aria-label={tr("File browser")} className="file-browser"><div className="file-browser-controls"><div className="file-browser-heading"><FolderOpen className="size-4 text-muted-foreground"/><h3>{tr("Explorer")}</h3><Button size="icon-sm" variant="ghost" aria-label={tr("Refresh files")} onClick={()=>setRefresh(n=>n+1)}><RotateCcw className="size-3.5"/></Button></div><div className="flex items-center gap-1"><Select value={root} onValueChange={onRootChange}><SelectTrigger aria-label={tr("File browser root")} className="file-root-picker h-9 min-w-0 flex-1 rounded-lg border-0 px-3 text-xs"><SelectValue>{fileName(root)}</SelectValue></SelectTrigger><SelectContent>{roots.map(path=><SelectItem key={path} value={path}><span title={path}>{fileName(path)}<span className="ml-2 text-xs text-muted-foreground">{path}</span></span></SelectItem>)}</SelectContent></Select></div><div className="relative mt-2"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground"/><Input aria-label={tr("Filter files in root folder")} placeholder={tr("Filter this folder…")} value={query} onChange={e=>setQuery(e.target.value)} className="h-9 rounded-lg border-0 bg-sidebar-accent/60 pl-8 pr-2 text-xs"/></div></div><div className="file-browser-section-label">{tr("Folders & files")}</div><ScrollArea className="min-h-0 flex-1"><div className="px-2 pb-3" role="tree" aria-label={tr("Workspace files")} onKeyDown={event=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=treeitem]>button')),index=buttons.indexOf(event.target as HTMLButtonElement);if(index<0)return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:Math.max(0,Math.min(buttons.length-1,index+(event.key==='ArrowDown'?1:-1)));buttons[next]?.focus();}}><Directory key={root} chatKey={chatKey} sessionId={sessionId} hidden={hidden} path={root} selected={selected} onOpen={onOpen} query={filter} revision={revision+refresh}/></div></ScrollArea></nav>;
}
