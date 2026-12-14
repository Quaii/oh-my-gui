import {useId,useLayoutEffect,useRef,useSyncExternalStore} from 'react';
import {WorkspaceBackground} from './Appearance';

function watchLayout(notify:()=>void) {
  window.addEventListener("omp:appearance",notify);
  return ()=>window.removeEventListener("omp:appearance",notify);
}
const isFullCanvas=()=>document.documentElement.dataset.floatingPanel==="sidebar";

/** Preserve the shader instance when switching between pane clipping and a full canvas. */
export function SharedWorkspaceBackground() {
  const id=useId().replaceAll(':',''), layer=useRef<HTMLDivElement>(null), clip=useRef<SVGClipPathElement>(null);
  const fullCanvas=useSyncExternalStore(watchLayout,isFullCanvas,()=>false);
  useLayoutEffect(()=>{
    // With floating navigation the whole scene is visible, including the gutters.
    if(fullCanvas)return;
    const surface=layer.current, shell=surface?.parentElement;
    if(!surface||!shell||!clip.current)return;
    const multiPaneClip=surface.style.clipPath;
    let frame=0,previous='';
    const measure=()=>{
      if(frame) cancelAnimationFrame(frame);
      frame=0;
      const bounds=surface.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const scale=bounds.width/surface.clientWidth||1;
      const {sidebarGlass,acrylic}=document.documentElement.dataset;
      const frosted=sidebarGlass==="true" && acrylic!=="true";
      const panes=Array.from(shell.querySelectorAll<HTMLElement>(frosted
        ? '.workspace-main,.file-workspace,.sidebar-container,.settings-sidebar'
        : '.workspace-main,.file-workspace'));
      const regions=panes.flatMap(pane=>{
        const rect=pane.getBoundingClientRect(),slot=pane.closest<HTMLElement>('.file-panel-motion');
        if(!rect.width||!rect.height||pane.closest('[hidden]'))return [];
        const style=getComputedStyle(pane);
        if(style.visibility==='hidden')return [];
        const visible=slot?.getBoundingClientRect()||rect;
        const left=Math.max(rect.left,visible.left),right=Math.min(rect.right,visible.right);
        if(right<=left)return [];
        return [{x:(left-bounds.left)/scale,y:(rect.top-bounds.top)/scale,width:(right-left)/scale,height:rect.height/scale,leftRadius:parseFloat(style.borderTopLeftRadius)||0,rightRadius:parseFloat(style.borderTopRightRadius)||0}];
      });
      // A CSS inset tracks the trailing edges during native window resizes,
      // including frames where the renderer hasn't measured the new size yet.
      if (regions.length === 1) {
        const {x,y,width,height,leftRadius:l,rightRadius:r} = regions[0];
        const gap=(n:number)=>n<1 ? 0 : n;
        const right=gap(surface.clientWidth-x-width), bottom=gap(bounds.height/scale-y-height);
        const inset=`inset(${gap(y)}px ${right}px ${bottom}px ${gap(x)}px round ${l}px ${r}px ${r}px ${l}px)`;
        if(previous!==inset) surface.style.clipPath=inset;
        previous=inset;
        return;
      }
      const signature=JSON.stringify(regions);
      if(signature===previous)return;
      surface.style.clipPath=multiPaneClip;
      previous=signature;
      clip.current?.replaceChildren(...regions.map(region=>{
        const {x,y,width,height,leftRadius,rightRadius}=region;
        const limit=Math.min(width,height)/2,l=Math.min(limit,leftRadius),r=Math.min(limit,rightRadius);
        const right=x+width,bottom=y+height;
        const path=document.createElementNS('http://www.w3.org/2000/svg','path');
        path.setAttribute('d',`M${x+l} ${y} H${right-r} A${r} ${r} 0 0 1 ${right} ${y+r}
          V${bottom-r} A${r} ${r} 0 0 1 ${right-r} ${bottom} H${x+l}
          A${l} ${l} 0 0 1 ${x} ${bottom-l} V${y+l} A${l} ${l} 0 0 1 ${x+l} ${y} Z`);
        return path;
      }));
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure);};
    // ResizeObserver runs before paint. Waiting for another animation frame
    // left a strip of the sidebar visible as the right or bottom edge grew.
    const resize=new ResizeObserver(measure);
    const bind=()=>{
      resize.disconnect();resize.observe(shell);
      shell.querySelectorAll('.workspace-main,.file-panel-motion,.file-workspace,.sidebar-container,.settings-sidebar').forEach(node=>resize.observe(node));
      schedule();
    };
    const mutations=new MutationObserver(records=>{
      if(records.some(record=>record.type==='attributes'||[...record.addedNodes,...record.removedNodes].some(node=>node instanceof Element&&(node.matches('.workspace-main,.file-panel-motion,.file-workspace,.sidebar-container,.settings-sidebar')||node.querySelector('.workspace-main,.file-panel-motion,.file-workspace,.sidebar-container,.settings-sidebar')))))bind();
    });
    mutations.observe(shell,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-focused','data-overlay']});
    window.addEventListener('omp:appearance',schedule);bind();measure();
    return()=>{resize.disconnect();mutations.disconnect();cancelAnimationFrame(frame);window.removeEventListener('omp:appearance',schedule);};
  },[fullCanvas]);
  return <div ref={layer} className="shared-workspace-background" style={{clipPath:fullCanvas?"none":`url(#${id})`}} aria-hidden="true">
    <svg width="0" height="0"><defs><clipPath id={id} clipPathUnits="userSpaceOnUse" ref={clip}/></defs></svg>
    <WorkspaceBackground/>
  </div>;
}
