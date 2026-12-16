import {tr} from "@/lib/language";
import "./appearance-studio.css";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { SlidersHorizontal, ArrowLeft } from "lucide-react";
import { ShaderControls } from "./backgrounds/ShaderControls";
import { Button } from "./ui/button";
import {ScrollArea} from "./ui/scroll-area";
import {ColorPicker} from "./ColorPicker";
import { Slider } from "@/components/ui/slider";
import { ReactBitsBackground, REACT_BITS_BACKGROUNDS, type ReactBitsBackgroundId } from "./backgrounds/ReactBitsBackground";
import { getAppearance,saveAppearance } from "@/lib/appearance";
import { lazy, Suspense, useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";
import { Check, Moon, Waves } from "lucide-react";
import { ThemeSelector } from "@/components/ui/theme-selector";
import { Switch } from "@/components/ui/switch";
import { APP_THEMES, applyTheme, getTheme, isLightTheme } from "@/lib/theme";

const ShaderGradient = lazy(() => import("@/components/ui/shader-gradient").then(m => ({ default: m.ShaderGradient })));
const KEY = "ompfe.ambience";
type ClassicAmbience = "off" | "ember" | "ocean" | "aurora" | "dusk" | "moss" | "blush" | "silver";
export type Ambience=ClassicAmbience|ReactBitsBackgroundId;
import { palettes } from "../lib/shaders";
export const BACKGROUND_PALETTES=palettes;
export const BACKGROUND_OPTIONS: {value:Ambience;label:string}[] = [{value:"off",label:"Solid"},...REACT_BITS_BACKGROUNDS.filter(o=>o.value!=="rb-grid-motion")];
const retiredBackgrounds = new Set(["ember","ocean","aurora","dusk","moss","blush","silver","rb-side-rays","rb-light-rays","rb-grid-motion","rb-radar", "rb-ballpit", "rb-magic-rings", "rb-grid-distortion", "rb-orb"]);

function knownBackground(value: unknown): Ambience | undefined {
  return BACKGROUND_OPTIONS.find(option => option.value === value)?.value;
}

export function importedBackground(value: unknown): Ambience {
  if (typeof value === "string" && retiredBackgrounds.has(value)) return "off";
  const background = knownBackground(value);
  if (!background) throw Error("Unknown background");
  return background;
}

export function getAmbience(): Ambience {
  return knownBackground(localStorage.getItem(KEY)) ?? "off";
}

function useAppearance() {
  const [custom,setCustom] = useState(getAppearance);
  const [theme, setTheme] = useState(getTheme);
  const [ambience, setAmbience] = useState(getAmbience);
  const [animated, setAnimated] = useState(() => localStorage.getItem(KEY + ".motion") !== "0");
  useEffect(() => {
    const sync = () => {
      const next = getTheme();
      if (document.documentElement.dataset.theme !== next) applyTheme(next);
      setCustom(getAppearance());
      setTheme(next); setAmbience(getAmbience()); setAnimated(localStorage.getItem(KEY + ".motion") !== "0");
    };
    window.addEventListener("omp:appearance", sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener("omp:appearance", sync); window.removeEventListener("storage", sync); };
  }, []);
  const update = (key: string, value: string) => { localStorage.setItem(key, value); window.dispatchEvent(new Event("omp:appearance")); };
  return { custom, theme, ambience, animated, setAmbience: (v: Ambience) => {localStorage.setItem(KEY,v);if(getAppearance().image)saveAppearance({...getAppearance(),image:""});else window.dispatchEvent(new Event("omp:appearance"));}, setAnimated: (v: boolean) => update(KEY + ".motion", v ? "1" : "0") };
}

export function AppearanceControls({expanded=false}:{expanded?:boolean}={}) {
  const [editing, setEditing] = useState(false);
  const backgroundAssetBase = `${import.meta.env?.BASE_URL ?? "/"}backgrounds/`;
  const { custom,theme, ambience, animated, setAmbience, setAnimated } = useAppearance();
  const solid=custom.chatArea || custom.background || APP_THEMES.find(t=>t.value===theme)!.colors.panel;
  const [adjustment,setAdjustment]=useState({backgroundFade:custom.backgroundFade,backgroundBlur:custom.backgroundBlur});
  useEffect(()=>setAdjustment({backgroundFade:custom.backgroundFade,backgroundBlur:custom.backgroundBlur}),[custom.backgroundFade,custom.backgroundBlur]);
  const adjustments = (
      <div className="background-adjustments min-w-0 space-y-5"><h3 className="text-sm font-medium">{tr("Background controls")}</h3>
      <div className="flex items-center justify-between gap-3 text-[13px]">
        {tr("Main panel color")}
        <div className="flex items-center gap-3">
          {custom.chatArea && <Button variant="ghost" size="sm" onClick={()=>saveAppearance({...custom,chatArea:undefined})}>{tr("Reset")}</Button>}
          <ColorPicker label={tr("Main panel color")} value={solid} onChange={chatArea=>saveAppearance({...custom,chatArea})}/>
        </div>
      </div>
      {(ambience!=="off" || custom.image) && <>
      {!custom.image && <>
      <label className="background-animation-row flex w-full items-center justify-between gap-4 text-[13px]">
        <span>{tr("Animate background")}<span className="mt-1 block text-xs text-muted-foreground">{tr("Follows your reduced motion preference.")}</span></span>
        <Switch checked={animated} onCheckedChange={setAnimated} aria-label={tr("Animate background")} disabled={ambience === "off"} />
      </label>
      {<ShaderControls key={ambience} id={ambience} title={BACKGROUND_OPTIONS.find(o=>o.value===ambience)!.label} light={isLightTheme(theme)} values={custom.shaders?.[ambience]}/>}
      </>}
      <div className="space-y-5">
      <div className="space-y-3">
        <div className="flex justify-between text-[13px]">{tr("Background opacity")}<output>{custom.backgroundOpacity}%</output></div>
        <Slider aria-label={tr("Background opacity")} min={0} max={100} value={[custom.backgroundOpacity]} onValueChange={([backgroundOpacity])=>saveAppearance({...custom,backgroundOpacity})}/>
      </div>{([{key:"backgroundFade",label:"Background fade",max:100,unit:"%"},{key:"backgroundBlur",label:"Background blur",max:40,unit:"px"}] as const).map(control=><div className="space-y-3" key={control.key}><div className="flex items-center justify-between text-[13px]"><label id={control.key+"-label"}>{tr(control.label)}</label><output className="text-xs tabular-nums text-muted-foreground">{adjustment[control.key]}{control.unit}</output></div><Slider aria-label={tr(control.label)} aria-labelledby={control.key+"-label"} min={0} max={control.max} step={1} value={[adjustment[control.key]]} disabled={ambience==="off"&&!custom.image} onValueChange={([value])=>{setAdjustment(a=>({...a,[control.key]:value}));document.documentElement.style.setProperty(control.key==="backgroundBlur"?"--background-blur":"--background-mask",control.key==="backgroundBlur"?`${value}px`:value===0?"none":`linear-gradient(#000 ${100-value}%,transparent 100%)`);}} onValueCommit={([value])=>saveAppearance({...getAppearance(),[control.key]:value})}/></div>)}<div className="flex items-center justify-between gap-4"><div><p className="text-[13px]">{tr("Blur tint")}</p><p className="mt-1 text-xs text-muted-foreground">{tr("Color and opacity over the background")}</p></div><ColorPicker label={tr("Background blur tint")} value={custom.backgroundTint||custom.background||APP_THEMES.find(t=>t.value===theme)!.colors.panel} opacity={custom.backgroundTint?custom.backgroundTintOpacity:20} onChange={(backgroundTint,opacity)=>saveAppearance({...getAppearance(),backgroundTint,backgroundTintOpacity:opacity??20})}/></div></div>

      </>}
      </div>
  );
  return (
    <div className={expanded?"appearance-controls appearance-controls-expanded":"appearance-controls space-y-6"}>
      <div>
        <div className="mb-3 flex items-center gap-2 text-[13px] font-medium"><Moon className="size-4 text-muted-foreground" /> {tr("Colour scheme")}</div>
        <ThemeSelector themes={APP_THEMES} value={theme} onChange={applyTheme} labels className="w-full flex-wrap gap-x-4 gap-y-5" itemClassName="w-full" />
      </div>
      <div className="background-studio" style={{scrollMarginTop:72}}>
        <div className="mb-3 flex h-9 items-center gap-2 text-[13px] font-medium"><Waves className="size-4 text-muted-foreground" /> {tr("Background")}
          {expanded && <Button variant="outline" size="sm" className="ml-auto" onClick={()=>setEditing(true)}><SlidersHorizontal/>{tr("Customize")}</Button>}
        </div>
        <div>
        <ScrollArea className={expanded?"background-gallery-scroll studio-gallery":"background-gallery-scroll h-[230px]"}><div className="background-gallery grid grid-cols-4 gap-3" role="group" aria-label={tr("Background")}>
          {BACKGROUND_OPTIONS.map(o => {const bit=REACT_BITS_BACKGROUNDS.find(b=>b.value===o.value),palette=palettes[o.value as keyof typeof palettes];return <div key={o.value} className="background-tile relative min-w-0"><button aria-label={`Background: ${o.label}`} aria-pressed={ambience===o.value&&!custom.image} onClick={()=>setAmbience(o.value)} className="background-choice w-full group min-w-0 self-start text-left"><span className={`ambience-swatch overflow-hidden ${ambience===o.value&&!custom.image?"is-selected":""}`} style={o.value==="off"?{background:solid}:palette?{background:`linear-gradient(135deg,${palette[0]},${palette[2]} 55%,${palette[3]})`}:undefined}>{(bit||palette)&&<img src={`${backgroundAssetBase}${bit?`react-bits/${bit.slug}`:`23rd/${o.value}`}.jpg`} alt="" loading="lazy" className="size-full object-cover"/>}{ambience===o.value&&!custom.image&&<span className="absolute right-2 top-2 grid size-4 place-items-center rounded-full bg-foreground text-background"><Check className="size-2.5"/></span>}</span><span className="background-choice-label mt-2 block text-xs text-muted-foreground group-hover:text-foreground" title={o.label}>{o.label}</span></button>{expanded&&<Button aria-label={"Customize "+o.label} className="edit-background" size="icon-sm" variant="outline" onClick={()=>{setAmbience(o.value);setEditing(true);}}><SlidersHorizontal/></Button>}</div>})}

        </div></ScrollArea>
      </div>
      {!expanded ? adjustments : (
        <Dialog open={editing} onOpenChange={setEditing}>
          <DialogContent className="appearance-studio" aria-describedby={undefined} showCloseButton={false}>
            <div className="background-sample studio-canvas" style={{background:solid}} aria-hidden="true">
              <WorkspaceBackground/>
              <aside><strong>{tr("Workspace")}</strong><span>{tr("Home")}</span><span>{tr("New chat")}</span></aside>
              <div className="studio-chat">
                <div className="user-message-surface chat-text">{tr("What changed?")}</div>
                <div className="assistant-message"><div className="chat-text">{tr("The workspace now uses your new background.")}</div></div>
                <div className="studio-prompt">{tr("Ask anything")}</div>
              </div>
            </div>
            <div className="studio-inspector">
              <header>
                <DialogTitle>{custom.image ? tr("Custom image") : BACKGROUND_OPTIONS.find(o=>o.value===ambience)?.label}</DialogTitle>
                <Button variant="outline" size="sm" onClick={()=>setEditing(false)}><ArrowLeft/>{tr("Done")}</Button>
              </header>
              {adjustments}
            </div>
          </DialogContent>
        </Dialog>
      )}

      </div>
    </div>
  );
}

export function WorkspaceBackground({preview = false}: {preview?: boolean} = {}) {
  const { ambience, animated, theme, custom } = useAppearance();
  const reduced = useReducedMotion();
  if (custom.backgroundOpacity === 0) return null;
  if (custom.image) return <div className="workspace-ambience workspace-image" aria-hidden="true"><img src={custom.image} alt="" /><div className="workspace-background-tint"/><div className="workspace-background-dither"/></div>;
  if (ambience === "off") return null;
  const options=custom.shaders?.[ambience] as {colors?:string[];speed?:number;intensity?:number;grain?:number}|undefined;
  const moving=!preview&&animated&&!reduced&&custom.backgroundOpacity>0;
  return <div className={`workspace-ambience ambience-${ambience}`} aria-hidden="true">
    {ambience.startsWith("rb-")?<ReactBitsBackground value={ambience as ReactBitsBackgroundId} animated={moving} reducedMotion={Boolean(reduced)} settings={custom.shaders?.[ambience]} light={isLightTheme(theme)}/>:<Suspense fallback={null}><ShaderGradient colors={options?.colors ?? palettes[ambience as Exclude<ClassicAmbience,"off">]} speed={moving ? (options?.speed ?? .08) : 0} interactive={false} theme={isLightTheme(theme)?"light":"dark"} intensity={options?.intensity ?? .55} grain={options?.grain ?? .2}/></Suspense>}
    <div className="workspace-background-tint"/><div className="workspace-background-dither"/>
  </div>;
}
