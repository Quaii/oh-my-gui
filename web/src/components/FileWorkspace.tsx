import { tr } from "@/lib/language";
import {DesktopWindowControls,dragDesktopWindow} from "./DesktopWindowControls";
import {timing} from '../lib/motion';
import {motion,useReducedMotion} from 'motion/react';
import {transitionUpdate} from '../lib/motion';
import {useEffect,useId,useReducer,useRef,useState} from 'react';

import {MIN_EDITOR_WIDTH,editorPanelBounds,fileBreadcrumb} from '../lib/panel-layout';
import {FileDocument} from './files/FileDocument';
import {FileTree} from './files/FileTree';
import {ResizeHandle} from './files/ResizeHandle';
import {CHECK_EDITOR_DRAFTS,editorReducer,fileName,pathKey,containsPath,isDirty,type EditorSession} from '../lib/editor-session';
import {get,put} from '../lib/api';
import {FileIcon} from './FilesChanged';
import {Button} from './ui/button';
import {Skeleton} from './ui/skeleton';
import {Dialog, DialogContent, DialogTitle} from './ui/dialog';
import {Tooltip,TooltipContent,TooltipTrigger} from './ui/tooltip';
import {shortcutLabel} from '../lib/platform';
import {Folder,FolderOpen,GitBranch,FileCode2,Save,X,RotateCcw,LoaderCircle,ChevronRight,PanelLeftClose,PanelLeftOpen} from 'lucide-react';
type FileResponse={path:string;content:string;version:string;roots:string[]};
type Pending={kind:'tab'|'reload';path:string}|{kind:'panel'};
type RetryRequest = { kind: 'file'; path: string; reload: boolean } | { kind: 'roots' };
type EditorNotice = { message: string; retry?: RetryRequest };
export default function FileWorkspace({chatKey,sessionId,cwd,request,onClose,focused=false,onToggleFocus,onMinimize,onReview,hidden=false,deleting=false}:{chatKey:string;sessionId:string;cwd:string;request:{path?:string;n:number;focus?:boolean};onClose:()=>void;focused?:boolean;onToggleFocus:()=>void;onMinimize:()=>void;onReview?:(opener:HTMLElement)=>void;hidden?:boolean;deleting?:boolean}){
 const paneId = useId();
 const panelId = (path: string) => paneId + "-editor-" + encodeURIComponent(path);
 const tabId = (path: string) => paneId + "-tab-" + encodeURIComponent(path);
 const [session,dispatch]=useReducer(editorReducer,{documents:[],active:null} satisfies EditorSession),current=useRef(session);current.current=session;
 const [roots,setRoots]=useState([cwd]),[root,setRoot]=useState(cwd),[treeRevision,setTreeRevision]=useState(0),[loads,setLoads]=useState(0),[error,setError]=useState<EditorNotice>(),[pending,setPending]=useState<Pending|null>(null),[panelWidth,setPanelWidth]=useState(()=>Math.min(850,window.innerWidth*.42)),[treeWidth,setTreeWidth]=useState(190),[layout,setLayout]=useState(()=>editorPanelBounds(window.innerWidth,264)),minimumChat=useRef(760);
 const reducedMotion=useReducedMotion(),[closing,setClosing]=useState(false),[entered,setEntered]=useState(false);
 const finishClose=()=>{if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)onClose();else setClosing(true);};
 useEffect(()=>setClosing(false),[request.n]);
 const [statusHost,setStatusHost]=useState<HTMLSpanElement|null>(null);
 const [modeHost,setModeHost]=useState<HTMLDivElement|null>(null);
 const [image, setImage] = useState<{ path: string; data: string; size: number }>();
 const [dimensions, setDimensions] = useState("");
  useEffect(() => { if (hidden) setImage(undefined); }, [hidden]);
 const pane=useRef<HTMLElement>(null),loadSequence=useRef(0),inflight=useRef(new Set<string>()),saving=useRef(new Set<string>()),loadedRoots=useRef(false);
 useEffect(() => {
  const guard = (event: Event) => {
   const owner = (event as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
   if (owner !== undefined && owner !== sessionId) return;
   if (saving.current.size || current.current.documents.some(doc => isDirty(doc) || doc.status === 'saving')) event.preventDefault();
  };
  window.addEventListener(CHECK_EDITOR_DRAFTS, guard);
  return () => window.removeEventListener(CHECK_EDITOR_DRAFTS, guard);
 }, [sessionId]);
 const editRevision=useRef(0),savingToClose=useRef(false);
 const active=session.documents.find(doc=>doc.path===session.active),dirty=session.documents.some(isDirty),isSaving=session.documents.some(doc=>doc.status==='saving');
 useEffect(()=>{const frame=pane.current?.closest<HTMLElement>('.app-shell');if(!frame)return;const actions=frame.querySelector<HTMLElement>('[data-slot=prompt-box-actions]');const sidebar=frame.querySelector<HTMLElement>('.sidebar-container');
 const measure=()=>{
  // clientWidth, constraints and CSS paddings are layout pixels. DOMRects
  // include the app's Appearance zoom, so normalize before choosing a pane.
  const scale=frame.clientWidth ? frame.getBoundingClientRect().width/frame.clientWidth : 1;
  const logicalWidth=(element:Element)=>element.getBoundingClientRect().width/(scale||1);
  if(actions&&logicalWidth(actions)>0){
   const children=Array.from(actions.children).filter(element=>logicalWidth(element)>2),row=actions.parentElement!;
   const rowOthers=Array.from(row.children).filter(element=>element!==actions&&logicalWidth(element)>2&&!element.classList.contains('sr-only'));
   const style=getComputedStyle(row);
   minimumChat.current=Math.ceil((children.reduce((n,element)=>n+logicalWidth(element),0)+Math.max(0,children.length-1)*4+8+
    rowOthers.reduce((n,element)=>n+logicalWidth(element),0)+rowOthers.length*8+parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+48+18)/8)*8;
  }
  const next=editorPanelBounds(frame.clientWidth,sidebar?logicalWidth(sidebar):0,minimumChat.current);
  setLayout(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);
 };
 const observer=new ResizeObserver(measure);observer.observe(frame);if(sidebar)observer.observe(sidebar);if(actions)observer.observe(actions);const changes=new MutationObserver(measure);if(actions)changes.observe(actions,{childList:true,subtree:true});window.addEventListener("omp:appearance",measure);measure();return()=>{observer.disconnect();changes.disconnect();window.removeEventListener("omp:appearance",measure);};},[hidden,focused]);
 const maxWidth=layout.maxEditor,width=focused||layout.overlay?layout.available:Math.max(MIN_EDITOR_WIDTH,Math.min(panelWidth,maxWidth));
 const treeId=paneId+"-file-browser";
 const [treeExpanded,setTreeExpanded]=useState(true);
 const canToggleTree=layout.overlay&&!focused&&width<=640&&!!active;
 const treeCollapsed=canToggleTree&&!treeExpanded;
 const breadcrumbRoot=active?[...roots].sort((a,b)=>b.length-a.length).find(r=>containsPath(r,active.path))||root:root;const crumb=fileBreadcrumb(breadcrumbRoot,active?.path);
 useEffect(()=>{if(!hidden)pane.current?.querySelector('[role=tab][aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});},[session.active,hidden]);
 useEffect(()=>{if(!dirty)return;const beforeUnload=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',beforeUnload);return()=>window.removeEventListener('beforeunload',beforeUnload);},[dirty]);
 async function loadRoots(){
  if(loadedRoots.current)return;
  const sequence=loadSequence.current;
  try {
   const data=await get('/api/files?'+new URLSearchParams({key:chatKey,expectedSession:sessionId,path:cwd}));
   setRoots(data.roots);loadedRoots.current=true;
  } catch(e:any) {
   if(sequence===loadSequence.current && !loadedRoots.current)setError({message:e.message,retry:{kind:'roots'}});
  }
 }
 async function openFile(path:string,reload=false){
  const existing=current.current.documents.find(doc=>pathKey(doc.path)===pathKey(path));
  if(existing&&!reload){activate(existing.path);return existing.path;}
  if(inflight.current.has(pathKey(path)))return;
  const sequence=++loadSequence.current;inflight.current.add(pathKey(path));setLoads(n=>n+1);setError(undefined);
  if (/\.(png|jpe?g|gif|webp)$/i.test(path)) {
    try {
      const result = await get<NonNullable<typeof image>>("/api/file?preview=image&" + new URLSearchParams({ key: chatKey, expectedSession: sessionId, path }));
      if (sequence === loadSequence.current) { setDimensions(""); setImage(result); }
    } catch (cause) {
      if (sequence === loadSequence.current) setError({message:(cause as Error).message,retry:{kind:'file',path,reload:false}});
    } finally { inflight.current.delete(pathKey(path)); setLoads(n => n - 1); }
    return;
  }
  try{const result=await get<FileResponse>('/api/file?'+new URLSearchParams({key:chatKey,expectedSession:sessionId,path}));setRoots(result.roots);loadedRoots.current=true;if(!reload&&sequence===loadSequence.current)setRoot([...result.roots].sort((a,b)=>b.length-a.length).find(r=>containsPath(r,result.path))||cwd);
   dispatch({type:'open',document:result,reload,activate:sequence===loadSequence.current,
     reloadGuard:reload&&existing?{baseline:existing,error:tr('The file changed while reloading. Review your draft before reloading again.')}:undefined});
   if(sequence===loadSequence.current)return result.path;
  }catch(e:any){if(sequence===loadSequence.current)setError({message:e.message,retry:{kind:'file',path,reload}});}finally{inflight.current.delete(pathKey(path));setLoads(n=>n-1);}
 }
 useEffect(()=>{
  if(!request.path){void loadRoots();return;}
  if(!request.focus){void openFile(request.path);return;}
  // A palette result owns focus only until the person interacts elsewhere.
  // Wait for the scoped open to return the real file path and the tab to commit.
  let cancelled=false,frame=0;
  const cancel=()=>{cancelled=true;};
  window.addEventListener('keydown',cancel,true);
  window.addEventListener('pointerdown',cancel,true);
  void openFile(request.path).then(path=>{
   if(!path||cancelled)return;
   const until=performance.now()+450;
   function focusTab(){
    if(cancelled||pane.current?.closest('[hidden], [inert]'))return;
    if(document.activeElement!==document.body&&document.activeElement!==document.documentElement){
     if(!document.activeElement?.closest('[role=dialog]'))return;
    }else if(current.current.active===path){
     const tab=pane.current?.ownerDocument.getElementById(tabId(path));
     if(tab&&pane.current?.contains(tab)&&tab.getClientRects().length){
      tab.focus({preventScroll:true});
      return;
     }
    }
    if(performance.now()<until)frame=requestAnimationFrame(focusTab);
   }
   frame=requestAnimationFrame(focusTab);
  });
  return ()=>{
   cancel();
   cancelAnimationFrame(frame);
   window.removeEventListener('keydown',cancel,true);
   window.removeEventListener('pointerdown',cancel,true);
  };
 },[request.n]);
 async function save(path:string){const doc=current.current.documents.find(d=>d.path===path);if(!doc||!isDirty(doc))return true;if(saving.current.has(path))return false;
  saving.current.add(path);dispatch({type:'saving',path});try{const result=await put<FileResponse>('/api/file',{key:chatKey,expectedSession:sessionId,path,content:doc.content,version:doc.version});const clean=current.current.documents.find(d=>d.path===path)?.content===doc.content;dispatch({type:'saved',path,content:result.content,version:result.version});setTreeRevision(n=>n+1);return clean;}catch(e:any){dispatch({type:'error',path,error:e.message});return false;}finally{saving.current.delete(path);}}
 function activate(path:string){transitionUpdate(()=>{loadSequence.current++;dispatch({type:'activate',path});setRoot([...roots].sort((a,b)=>b.length-a.length).find(r=>containsPath(r,path))||cwd);});}
 function closeTab(path:string){const doc=session.documents.find(d=>d.path===path);if(doc?.status==='saving')return;if(doc&&isDirty(doc))setPending({kind:'tab',path});else transitionUpdate(()=>dispatch({type:'close',path}));}
 function closePanel(){if(isSaving)return;if(dirty)setPending({kind:'panel'});else finishClose();}
 function reload(path=active?.path){
  if(!path)return;
  const doc=current.current.documents.find(item=>pathKey(item.path)===pathKey(path));
  if(!doc||doc.status==='saving')return;
  if(isDirty(doc))setPending({kind:'reload',path:doc.path});else void openFile(doc.path,true);
 }
 function retryNotice(){
  const retry=error?.retry;
  if(retry?.kind==='file'){
   if(!retry.reload||!current.current.documents.some(doc=>pathKey(doc.path)===pathKey(retry.path)))void openFile(retry.path);
   else reload(retry.path);
  } else if(retry?.kind==='roots'){
   setError(undefined);
   void loadRoots();
  } else if(!error&&active?.error)reload(active.path);
 }
 function discard(){if(!pending)return;if(pending.kind==='panel')finishClose();else if(pending.kind==='tab')dispatch({type:'close',path:pending.path});else void openFile(pending.path,true);setPending(null);}
 async function saveAndClose(){
  if(!pending||savingToClose.current)return;
  if(pending.kind==='reload'){discard();return;}
  const revision=editRevision.current;
  savingToClose.current=true;
  try{
   const paths=pending.kind==='panel'?current.current.documents.filter(isDirty).map(d=>d.path):[pending.path];
   for(const path of paths)if(!await save(path))return;
   if(editRevision.current!==revision){
     setError({message:tr('A draft changed while saving. Review your edits before closing.')});
     return;
   }
   if(pending.kind==='panel')finishClose();else dispatch({type:'close',path:pending.path});
   setPending(null);
  }finally{savingToClose.current=false;}
 }
 function tabKey(event:React.KeyboardEvent<HTMLButtonElement>,index:number){if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?session.documents.length-1:(index+(event.key==='ArrowLeft'?-1:1)+session.documents.length)%session.documents.length;activate(session.documents[next].path);pane.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus();}
 return <>{!hidden&&!focused&&!layout.overlay&&<ResizeHandle label={tr("Resize file panel")} value={width} onChange={setPanelWidth} min={MIN_EDITOR_WIDTH} max={maxWidth} reverse className="file-panel-resizer"/>}<motion.div hidden={hidden} className="file-panel-motion" data-overlay={layout.overlay&&!focused} data-closing={closing} initial={hidden||reducedMotion?false:{width:0,opacity:0}} animate={{width:closing?0:width,opacity:closing?0:1}} transition={{duration:reducedMotion?0:(!entered||closing?(loads>0||session.documents.reduce((n,d)=>n+d.content.length,0)>500000?timing.control:timing.panel):0),ease:timing.enterEase}} onAnimationComplete={()=>{if(closing)onClose();else setEntered(true);}}><aside ref={pane} hidden={hidden} inert={closing || deleting} aria-label={tr("File browser and editor")} className="file-workspace" data-focused={focused} data-overlay={layout.overlay&&!focused} style={{'--file-panel-width':width+'px','--file-tree-width':Math.min(treeWidth,width-180)+'px'} as React.CSSProperties}><header onMouseDown={dragDesktopWindow} className="file-workspace-header"><div className="file-workspace-title workspace-floating-surface" aria-label={tr("File path")} title={active?.path||root}>{canToggleTree ? <Button type="button" size="icon-sm" variant="ghost" className="file-browser-toggle" aria-label={tr("File browser")} title={tr("File browser")} aria-controls={treeId} aria-expanded={!treeCollapsed} onClick={()=>setTreeExpanded(open=>!open)}>{treeCollapsed?<Folder className="size-4"/>:<FolderOpen className="size-4"/>}</Button> : <FolderOpen className="size-3.5 shrink-0 text-muted-foreground"/>}<span className="file-breadcrumb-root truncate text-muted-foreground">{crumb.root}</span><ChevronRight className="file-breadcrumb-root size-3 shrink-0 text-muted-foreground/50"/>{crumb.parent&&<><span className="file-breadcrumb-parent truncate text-muted-foreground">{crumb.parent}</span><ChevronRight className="file-breadcrumb-parent size-3 shrink-0 text-muted-foreground/50"/></>}<h2 className="truncate text-[13px] font-medium">{crumb.file}</h2>{loads>0&&<LoaderCircle aria-label={tr("Opening file")} className="size-3.5 animate-spin text-muted-foreground"/>}</div><div className="file-workspace-actions">{onReview&&(focused||layout.overlay)&&<Tooltip><TooltipTrigger asChild><Button size="icon" variant="ghost" className="floating-toolbar-button" aria-label={tr("Git review")} onClick={event=>onReview(event.currentTarget)}><GitBranch className="size-4"/></Button></TooltipTrigger><TooltipContent>{tr("Git review")}</TooltipContent></Tooltip>}<Tooltip><TooltipTrigger asChild><Button size="icon" variant="ghost" className="floating-toolbar-button" aria-label={focused||layout.overlay?tr("Show chat"):tr("Focus editor")} aria-pressed={layout.overlay?undefined:focused} onClick={layout.overlay?onMinimize:onToggleFocus}>{focused||layout.overlay?<PanelLeftOpen className="size-4"/>:<PanelLeftClose className="size-4"/>}</Button></TooltipTrigger><TooltipContent>{focused||layout.overlay?tr("Show chat"):tr("Focus editor")}</TooltipContent></Tooltip><Tooltip><TooltipTrigger asChild><Button size="icon" variant="ghost" className="floating-toolbar-button" aria-label={tr("Reload active file")} disabled={!active||active.status==='saving'} onClick={()=>reload()}><RotateCcw className="size-4"/></Button></TooltipTrigger><TooltipContent>{tr("Reload file")}</TooltipContent></Tooltip><Tooltip><TooltipTrigger asChild><Button size="icon" variant="ghost" className="floating-toolbar-button" aria-label={tr("Save active file")} disabled={!active||!isDirty(active)||active.status==='saving'} onClick={()=>active&&void save(active.path)}>{active?.status==='saving'?<LoaderCircle className="size-4 animate-spin"/>:<Save className="size-4"/>}</Button></TooltipTrigger><TooltipContent>{tr("Save ·")} {shortcutLabel('S')}</TooltipContent></Tooltip><Tooltip><TooltipTrigger asChild><Button size="icon" variant="ghost" className="floating-toolbar-button" aria-label={tr("Close editor")} disabled={isSaving} onClick={closePanel}><X className="size-4"/></Button></TooltipTrigger><TooltipContent>{tr("Close editor")}</TooltipContent></Tooltip>{!hidden&&<DesktopWindowControls/>}</div></header>
 {pending&&<div className="file-editor-notice" role="alertdialog" aria-label={tr("Unsaved file changes")}><p className="text-xs">{pending.kind==='panel'?tr("Save your unsaved files before closing?"):'Unsaved changes in '+fileName(pending.path)+'.'}</p><Button size="sm" variant="ghost" disabled={isSaving} onClick={()=>setPending(null)}>{tr("Keep editing")}</Button><Button size="sm" variant="ghost" disabled={isSaving} onClick={discard}>{pending.kind==='reload'?tr("Discard and reload"):tr("Discard")}</Button>{pending.kind!=='reload'&&<Button size="sm" disabled={isSaving} onClick={()=>void saveAndClose()}>{tr("Save and close")}</Button>}</div>}
 {(error||active?.error)&&<div role="alert" className="file-editor-notice text-xs text-destructive"><p>{error?.message||active?.error}</p>{(error?.retry||(!error&&active?.error))&&<Button size="sm" variant="ghost" onClick={retryNotice}>{tr("Retry / reload")}</Button>}</div>}
 <div className="file-workspace-body" data-tree-collapsed={treeCollapsed}><FileTree id={treeId} collapsed={treeCollapsed} chatKey={chatKey} sessionId={sessionId} hidden={hidden} roots={roots} root={root} onRootChange={setRoot} selected={session.active} onOpen={path=>void openFile(path)} revision={treeRevision}/>{!treeCollapsed&&<ResizeHandle label={tr("Resize file browser")} value={treeWidth} onChange={setTreeWidth} min={120} max={Math.max(120,width-220)} className="file-tree-resizer"/>}<section aria-label={tr("File editor")} className="file-editor"><div className="file-editor-topline"><div role="tablist" aria-label={tr("Open files")} className="file-editor-tabs">{session.documents.map((doc,index)=><div key={doc.path} className={'file-editor-tab '+(doc.path===session.active?'is-active':'')}><button type="button" role="tab" id={tabId(doc.path)} aria-selected={doc.path===session.active} aria-controls={panelId(doc.path)} tabIndex={doc.path===session.active?0:-1} onKeyDown={event=>tabKey(event,index)} onClick={()=>activate(doc.path)} title={doc.path}><FileIcon path={doc.path}/><span className="truncate">{fileName(doc.path)}</span>{isDirty(doc)&&<span aria-label={tr("Unsaved changes")} className="file-tab-dirty"/>}</button><button type="button" className="file-tab-close" aria-label={'Close file '+fileName(doc.path)} disabled={doc.status==='saving'} onClick={()=>closeTab(doc.path)}><X className="size-3"/></button></div>)}</div><div ref={setModeHost} className="file-editor-mode-slot"/></div><div className="file-editor-card workspace-floating-surface">
 {session.documents.map(doc=><FileDocument key={doc.path} panelId={panelId(doc.path)} tabId={tabId(doc.path)} chatKey={chatKey} cwd={cwd} modeHost={modeHost} statusHost={statusHost} document={doc} active={doc.path===session.active&&!hidden} onChange={content=>{if(current.current.documents.find(open=>open.path===doc.path)?.content!==content)editRevision.current++;dispatch({type:'edit',path:doc.path,content});}} onSave={()=>void save(doc.path)} />)}
 {image && !hidden && <Dialog open onOpenChange={open => { if (!open) setImage(undefined); }}>
   <DialogContent className="composer-attachment-review sm:max-w-3xl" aria-describedby={undefined}>
     <DialogTitle className="truncate pe-8">{fileName(image.path)}</DialogTitle>
     <img alt={fileName(image.path)} src={image.data} className="mx-auto max-h-[64dvh] rounded-xl object-contain"
       onLoad={event => setDimensions(event.currentTarget.naturalWidth + " × " + event.currentTarget.naturalHeight)}
       onError={() => setDimensions(tr("This image could not be decoded."))}/>
     <p className="text-xs text-muted-foreground">{Math.ceil(image.size / 1024)} KB · {dimensions}</p>
   </DialogContent>
 </Dialog>}
 {!session.documents.length&&(loads>0?<div className="min-w-0 overflow-hidden p-3" aria-busy="true" aria-label={tr("Loading file contents")}>
   {[45,62,38,76,54,30,58,40,67,22].map(w=><div key={w} className="flex h-5 items-center gap-5">
     <Skeleton className="h-2.5 w-4 shrink-0"/><Skeleton style={{width:w+'%'}} className="h-2.5"/>
   </div>)}
 </div>:<div className="file-editor-empty"><FileCode2 className="mb-4 size-7 text-muted-foreground"/><h3 className="text-sm font-medium">{tr("Open a file")}</h3><p className="mt-2 max-w-60 text-center text-xs leading-relaxed text-muted-foreground">{tr("Browse your folders or select a file changed in the conversation.")}</p></div>)}
 <footer className="file-editor-footer" aria-label={tr("File status")}>{active?<><span className="file-editor-document" title={active.path}>{fileName(active.path)}</span><span className="file-editor-save-state">{active.status==='saving'?tr("Saving…"):isDirty(active)?tr("Unsaved"):tr("Saved")}</span><span ref={setStatusHost} className="file-editor-position" /></>:<span>{tr("Select a file to begin")}</span>}</footer></div></section></div></aside></motion.div></>;
}
