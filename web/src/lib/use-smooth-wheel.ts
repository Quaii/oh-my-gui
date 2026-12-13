import { useEffect,type RefObject } from "react";

/** Ease discrete mouse-wheel steps; leave high-resolution trackpads and touch native. */
export function useSmoothWheel(ref:RefObject<HTMLElement|null>,selector?:string,resetKey?:unknown) {
 useEffect(()=>{
  const root=ref.current,el=selector?root?.querySelector<HTMLElement>(selector):root;if(!el)return;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");let frame=0,target=0,last=0;
  const stop=()=>{cancelAnimationFrame(frame);frame=0;};
  let position=0,applied=0;
  const tick=(time:number)=>{
   frame=0;
   if(reduced.matches||Math.abs(el.scrollTop-applied)>1)return;
   const dt=Math.max(1,Math.min(40,time-last));last=time;
   target=Math.min(target,Math.max(0,el.scrollHeight-el.clientHeight));
   // Keep subpixel progress even when the WebView rounds scrollTop.
   position+=(target-position)*(1-Math.exp(-dt/85));
   if(Math.abs(target-position)<0.5)position=target;
   el.scrollTo({top:position,behavior:"instant"});
   applied=el.scrollTop;
   if(position!==target)frame=requestAnimationFrame(tick);
  };
  const wheel=(e:WheelEvent)=>{
   if(e.ctrlKey||e.shiftKey||e.deltaX||e.defaultPrevented||!e.deltaY||reduced.matches)return;
   for(let node=e.target as HTMLElement|null;node && node!==el;node=node.parentElement){
     if(node.scrollHeight>node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY))return;
   }
   const discrete=e.deltaMode===1||(e.deltaMode===0&&Math.abs(e.deltaY)>=36&&Number.isInteger(e.deltaY));
   if(!discrete){stop();return;}
   // Don't keep moving toward the old target when the user reverses direction.
   if(frame && (Math.abs(el.scrollTop-applied)>1 || (target-position)*e.deltaY<0))stop();
   const max=el.scrollHeight-el.clientHeight,delta=e.deltaY*(e.deltaMode===1?18:1),next=Math.max(0,Math.min(max,(frame?target:el.scrollTop)+delta));
   if(max<=0)return;
   if(next===(frame?target:el.scrollTop)){if(frame)e.preventDefault();return;}
   e.preventDefault();target=next;if(!frame){position=applied=el.scrollTop;last=performance.now();frame=requestAnimationFrame(tick);}
  };
  el.addEventListener("wheel",wheel,{passive:false});el.addEventListener("pointerdown",stop);el.addEventListener("keydown",stop);
  return()=>{stop();el.removeEventListener("wheel",wheel);el.removeEventListener("pointerdown",stop);el.removeEventListener("keydown",stop);};
 },[ref,selector,resetKey]);
}
