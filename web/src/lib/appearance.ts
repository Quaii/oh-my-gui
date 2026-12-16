import {APP_THEMES} from "./theme-palettes.ts";
import {validateShaders,type ShaderSettings} from "./shaders.ts";
import {FILE_ICON_THEMES,type FileIconThemeId} from './file-icon-themes.ts';
import {updateFavicon} from "./favicon.ts";
import {ICON_THEMES,type IconThemeId} from './icon-themes.ts';
export const COLOR_KEYS = ["accent", "background", "foreground", "sidebar", "chatArea", "userMessages", "replies", "codeBlocks", "borders"] as const;
export type AppearanceColor = typeof COLOR_KEYS[number];
export const UI_FONTS = { geist: '"Geist Variable", "Geist", ui-sans-serif, system-ui, sans-serif', system: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', humanist: '"Trebuchet MS", "Segoe UI", sans-serif' };
export const CODE_FONTS = { geist: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace', system: '"Cascadia Code", Menlo, Consolas, monospace' };
export const HEADING_FONTS = { ...UI_FONTS, inherit: 'var(--workspace-ui-font)', serif: 'Georgia, "Times New Roman", serif' };
export type CustomAppearance = Partial<Record<AppearanceColor, string>> & { syntaxDark?:"classic"|"ocean"|"amber"; syntaxLight?:"classic"|"ocean"|"amber"; shaders?:ShaderSettings; floatingPanel?:"sidebar"|"workspace"; sidebarTheme?:string; sidebarOpacity?:number; sidebarBlur?:number; backgroundFade:number; backgroundBlur:number; backgroundTint?:string; backgroundTintOpacity:number; backgroundOpacity:number; scale: number; glass: boolean; glassCards:boolean; translucentSidebar: boolean; icons: IconThemeId; fileIcons:FileIconThemeId; image: string; contrast: "standard" | "high"; uiFont: keyof typeof UI_FONTS; codeFont: keyof typeof CODE_FONTS; headingFont: keyof typeof HEADING_FONTS; chatFont:keyof typeof HEADING_FONTS; promptFont:keyof typeof HEADING_FONTS; sidebarFont:keyof typeof HEADING_FONTS;
 promptSize:number; codeSize:number; sidebarSize:number; headingScale:number; chatSize: number; lineHeight: number; radius: number; shadow: "none" | "soft" | "deep" };
export const TEXT_SIZES = [11,12,13,14,15,16,17,18,20,22,24];
export const APPEARANCE_KEY = "ompfe.custom-appearance";
export const DEFAULT_APPEARANCE: CustomAppearance = { floatingPanel:"sidebar", backgroundFade:85,backgroundBlur:0,backgroundTintOpacity:0,backgroundOpacity:25, scale: 100, glass: true, glassCards:false, translucentSidebar: false, icons: "lucide", fileIcons:"material", image: "", contrast: "standard", uiFont: "geist", codeFont: "geist", headingFont: "inherit", chatFont:"inherit", promptFont:"inherit", sidebarFont:"inherit", promptSize:14, codeSize:13, sidebarSize:13, headingScale:100, chatSize: 14, lineHeight: 1.7, radius: 18, shadow: "soft" };
export function validateAppearance(input: any): CustomAppearance {
 if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Choose a valid theme JSON file");
 const result:CustomAppearance = {...DEFAULT_APPEARANCE};
 if(input.sidebarTheme!==undefined && APP_THEMES.some(t=>t.value===input.sidebarTheme)) result.sidebarTheme=input.sidebarTheme;
 if(input.shaders!==undefined) result.shaders=validateShaders(input.shaders);
 for(const [key,max]of [["sidebarOpacity",100],["sidebarBlur",48],["backgroundFade",100],["backgroundBlur",40],["backgroundTintOpacity",100]] as const){if(input[key]!==undefined){if(typeof input[key]!=="number"||!Number.isFinite(input[key])||input[key]<0||input[key]>max)throw Error(`Invalid ${key}`);result[key]=input[key];}}
 if(input.backgroundTint!==undefined){if(!/^#[0-9a-f]{6}$/i.test(input.backgroundTint))throw Error("Invalid background tint");result.backgroundTint=input.backgroundTint;}
 if(input.backgroundOpacity!==undefined){if(typeof input.backgroundOpacity!=="number"||!Number.isFinite(input.backgroundOpacity)||input.backgroundOpacity<0||input.backgroundOpacity>100)throw Error("Background visibility must be between 0 and 100");result.backgroundOpacity=input.backgroundOpacity;}
 for (const key of COLOR_KEYS) { if (input[key] !== undefined && !/^#[0-9a-f]{6}$/i.test(input[key])) throw Error(`Invalid ${key} color`); if (input[key]) result[key] = input[key]; }
 for (const [key, choices] of Object.entries({syntaxDark:["classic","ocean","amber"],syntaxLight:["classic","ocean","amber"],floatingPanel:["sidebar","workspace"], scale:[85,90,100,110,120], icons:ICON_THEMES.map(set=>set.value), fileIcons:FILE_ICON_THEMES.map(set=>set.value), contrast:["standard","high"], uiFont:Object.keys(UI_FONTS), codeFont:Object.keys(CODE_FONTS), headingFont:Object.keys(HEADING_FONTS), chatFont:Object.keys(HEADING_FONTS), promptFont:Object.keys(HEADING_FONTS), sidebarFont:Object.keys(HEADING_FONTS),
   chatSize:TEXT_SIZES, codeSize:TEXT_SIZES, promptSize:TEXT_SIZES, sidebarSize:TEXT_SIZES, headingScale:[85,90,100,110,120,130], lineHeight:[1.4,1.5,1.6,1.7,1.8,2], radius:[8,12,18,24], shadow:["none","soft","deep"]})) {
   if (input[key] !== undefined) { if (!(choices as any[]).includes(input[key])) throw Error(`Unsupported ${key}`); (result as any)[key] = input[key]; }
 }
 for (const key of ["glass","glassCards","translucentSidebar"] as const) { if (input[key] !== undefined && typeof input[key] !== "boolean") throw Error(`Invalid ${key} option`); result[key] = input[key] ?? DEFAULT_APPEARANCE[key]; }
 if (input.image && !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(input.image)) throw Error("Background must be a PNG, JPEG, or WebP image");
 if ((input.image?.length || 0) > 3_000_000) throw Error("Background image is too large");
 result.image = input.image || ""; return result;
}
export function getAppearance(): CustomAppearance {try{return validateAppearance(JSON.parse(localStorage.getItem(APPEARANCE_KEY)||"{}"));}catch{return {...DEFAULT_APPEARANCE};}}
let appliedBackdrop="";
let backdropQueue=Promise.resolve();
function syncBackdrop(a:CustomAppearance){
 if(typeof window==="undefined" || !("__OMG_ACRYLIC__" in window))return;
 const blur=a.floatingPanel!=="sidebar" && a.translucentSidebar ? a.sidebarBlur??24 : 0;
 const action=blur===0?"backdrop-clear":blur<24?"backdrop-blur":"backdrop-acrylic";
 if(action===appliedBackdrop)return;
 appliedBackdrop=action;
 backdropQueue=backdropQueue.then(async()=>{
   if(action!==appliedBackdrop)return;
   const res=await fetch("/api/desktop/window",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action})});
   if(!res.ok)throw Error("Backdrop unavailable");
 }).catch(()=>{if(action===appliedBackdrop)appliedBackdrop="";});
}
export function applyCustomAppearance() {
 const a=getAppearance(), root=document.documentElement;
 const floating=a.floatingPanel==="sidebar";
 root.dataset.floatingPanel=floating?"sidebar":"workspace";
 syncBackdrop(a);
 const sidebar=APP_THEMES.find(t=>t.value===a.sidebarTheme);
 root.style.setProperty("--nav-opacity",String((a.sidebarOpacity??65))+"%");
 root.style.setProperty("--nav-blur",String(a.sidebarBlur??24)+"px");
 const navColors:Record<string,string|undefined>={
   surface:((floating || !a.translucentSidebar) && a.sidebar)||sidebar?.colors.sidebar,
   text:sidebar?.foreground,
   muted:sidebar?.subtle,
   active:sidebar?.colors.strong,
   tile:sidebar?.colors.tile,
 };
 if((floating || !a.translucentSidebar) && a.sidebar){
   const [r,g,b]=[1,3,5].map(i=>parseInt(a.sidebar!.slice(i,i+2),16)/255);
   const linear=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
   const dark=.2126*linear(r)+.7152*linear(g)+.0722*linear(b)<.18;
   navColors.text=dark?"#ffffff":"#101010";
   navColors.muted="color-mix(in srgb,var(--nav-text) 78%,var(--nav-surface))";
   navColors.tile="color-mix(in srgb,var(--nav-text) 10%,var(--nav-surface))";
   navColors.active=navColors.text;
 }
 for(const [key,color] of Object.entries(navColors)){
   if(color) root.style.setProperty("--nav-"+key,color);
   else root.style.removeProperty("--nav-"+key);
 }
 root.style.setProperty("--background-opacity",String(a.backgroundOpacity/100));
 root.style.setProperty("--background-blur",`${a.backgroundBlur}px`);
 root.style.setProperty("--background-fade",String(a.backgroundFade));
 root.style.setProperty("--background-tint",a.backgroundTint||"var(--background)");
 root.style.setProperty("--background-tint-opacity",String(a.backgroundTint?a.backgroundTintOpacity/100:0));
 root.style.setProperty("--background-mask",a.backgroundFade===0?"none":`linear-gradient(#000 ${100-a.backgroundFade}%, transparent 100%)`);
 for (const key of COLOR_KEYS) { if (key!=="sidebar" && a[key]) root.style.setProperty(`--custom-${key}`, a[key]!); else root.style.removeProperty(`--custom-${key}`); }
 // Remove legacy direct overrides from earlier versions of the theme editor.
 for(const key of ["--primary","--accent-color","--ring","--sidebar-primary","--chart-1","--background","--canvas","--foreground","--text-strong","--fog-100","--card-foreground","--popover-foreground","--sidebar-foreground"])root.style.removeProperty(key);
 root.style.setProperty("--workspace-ui-font",UI_FONTS[a.uiFont]); root.style.setProperty("--workspace-code-font",CODE_FONTS[a.codeFont]); root.style.setProperty("--workspace-heading-font",HEADING_FONTS[a.headingFont]);
 for(const section of ["chat","prompt","sidebar"] as const){
   root.style.setProperty("--workspace-"+section+"-font",HEADING_FONTS[a[`${section}Font`]]);
 }
 root.style.setProperty("--prompt-text-size",a.promptSize+"px");
 root.style.setProperty("--sidebar-text-size",a.sidebarSize+"px");
 root.style.setProperty("--code-text-size",a.codeSize+"px");
 root.style.setProperty("--heading-scale",String(a.headingScale/100));
 root.style.setProperty("--chat-text-size",`${a.chatSize}px`); root.style.setProperty("--chat-line-height",String(a.lineHeight)); root.style.setProperty("--workspace-radius",`${a.radius}px`);
 root.style.setProperty("--workspace-shadow",a.shadow==="none"?"none":a.shadow==="deep"?"0 20px 64px #0005":"0 8px 28px #0002");
 updateFavicon(a.accent||root.style.getPropertyValue("--theme-accent")||"#ff5f2e");
 root.style.setProperty("--workspace-ui-scale",String(a.scale/100)); root.style.setProperty("zoom",String(a.scale/100)); root.dataset.glass=String(a.glass);root.dataset.cardGlass=String(a.glassCards); root.dataset.sidebarGlass=String(!floating && a.translucentSidebar); root.dataset.icons=a.icons;root.dataset.fileIcons=a.fileIcons; root.dataset.contrast=a.contrast;
}
export function saveAppearance(a:CustomAppearance) {const validated=validateAppearance(a);localStorage.setItem(APPEARANCE_KEY,JSON.stringify(validated));applyCustomAppearance();window.dispatchEvent(new Event("omp:appearance"));}

