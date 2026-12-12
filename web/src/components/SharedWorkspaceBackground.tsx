import {useId,useLayoutEffect,useRef} from 'react';
import {WorkspaceBackground} from './Appearance';

/** One full-size renderer, clipped to the visible panes rather than resized with them. */
export function SharedWorkspaceBackground() {
  const id=useId().replaceAll(':',''), layer=useRef<HTMLDivElement>(null), clip=useRef<SVGClipPathElement>(null);
  useLayoutEffect(()=>{
    const shell=layer.current?.parentElement;
    if(!shell||!clip.current)return;
    let frame=0,previous='';
    const measure=()=>{
      frame=0;
      const bounds=shell.getBoundingClientRect(),scale=bounds.width/shell.clientWidth||1;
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
      const signature=JSON.stringify(regions);
      if(signature===previous)return;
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
    const resize=new ResizeObserver(schedule);
    const bind=()=>{
      resize.disconnect();resize.observe(shell);
      shell.querySelectorAll('.workspace-main,.file-panel-motion,.file-workspace,.sidebar-container,.settings-sidebar').forEach(node=>resize.observe(node));
      schedule();
    };
    const mutations=new MutationObserver(records=>{
      if(records.some(record=>record.type==='attributes'||[...record.addedNodes,...record.removedNodes].some(node=>node instanceof Element&&(node.matches('.workspace-main,.file-panel-motion,.file-workspace,.sidebar-container,.settings-sidebar')||node.querySelector('.workspace-main,.file-panel-motion,.file-workspace,.sidebar-container,.settings-sidebar')))))bind();
    });
    mutations.observe(shell,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-focused','data-overlay']});
    window.addEventListener('omp:appearance',schedule);bind();
    return()=>{resize.disconnect();mutations.disconnect();cancelAnimationFrame(frame);window.removeEventListener('omp:appearance',schedule);};
  },[]);
  return <div ref={layer} className="shared-workspace-background" style={{clipPath:`url(#${id})`}} aria-hidden="true">
    <svg width="0" height="0"><defs><clipPath id={id} clipPathUnits="userSpaceOnUse" ref={clip}/></defs></svg>
    <WorkspaceBackground/>
  </div>;
}
