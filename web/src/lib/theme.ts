import { applyCustomAppearance } from "./appearance";
import { APP_THEMES } from "./theme-palettes";
export { APP_THEMES };
export const LS_THEME = "ompfe.theme";
export const DEFAULT_THEME="carbon";
const retiredThemes = new Map(Object.entries({steel:"ink",slate:"ink",forest:"carbon",plum:"ink",espresso:"ash",mist:"frost",rose:"linen",sand:"linen"}));
export function resolveTheme(value:unknown) {
 if(typeof value !== "string") return undefined;
 const id=retiredThemes.get(value) ?? value;
 return APP_THEMES.find(t=>t.value===id)?.value;
}
export function getTheme():string {try{return resolveTheme(localStorage.getItem(LS_THEME)) ?? DEFAULT_THEME;}catch{return DEFAULT_THEME;}}
export function isLightTheme(value:string) {return APP_THEMES.find(t=>t.value===value)?.mode==="light";}
let transitionTheme:((value:string)=>void)|undefined;
export function registerThemeTransition(handler:(value:string)=>void){transitionTheme=handler;return()=>{if(transitionTheme===handler)transitionTheme=undefined;};}
export function applyTheme(value:string){if(transitionTheme&&value!==getTheme())transitionTheme(value);else applyThemeImmediately(value);}
export function applyThemeImmediately(value:string, persist = true) {
 const t=APP_THEMES.find(t=>t.value===value)||APP_THEMES.find(t=>t.value===DEFAULT_THEME)!, root=document.documentElement,c=t.colors;
 root.dataset.theme=t.value;root.classList.toggle("dark",t.mode==="dark");root.style.colorScheme=t.mode;
 const vars:Record<string,string>={"--theme-background":c.panel,"--theme-foreground":t.foreground,"--theme-sidebar":c.sidebar,"--theme-card":c.tile,"--theme-border":c.border,"--theme-accent":c.strong,"--theme-muted":t.subtle};
 for(const[k,v]of Object.entries(vars))root.style.setProperty(k,v);
 if(persist)try{localStorage.setItem(LS_THEME,t.value);}catch{}
 applyCustomAppearance();window.dispatchEvent(new Event("omp:appearance"));
}
