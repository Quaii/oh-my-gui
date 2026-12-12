import { getAppearance, saveAppearance } from "../../lib/appearance";
import { shaderControls, isRange, type ShaderValues } from "../../lib/shaders";
import { ColorPicker } from "../ColorPicker";
import { Slider } from "../ui/slider";
import { Button } from "../ui/button";

export function ShaderControls({id, title, values={}, light}:{
  id:string; title:string; values?:ShaderValues; light:boolean;
}) {
  const fields=Object.entries(shaderControls(id,light));
  function update(key?:string,value?:ShaderValues[string]) {
    const current=getAppearance();
    const shaders={...current.shaders};
    if(key && value!==undefined) shaders[id]={...shaders[id],[key]:value};
    else delete shaders[id];
    saveAppearance({...current,shaders});
  }
  return <section className="space-y-4">
    <div className="flex items-center justify-between gap-3">
      <h4 className="text-sm font-medium">{title}</h4>
      <Button size="sm" variant="ghost" disabled={!Object.keys(values).length} onClick={()=>update()}>Reset effect</Button>
    </div>
    <div className="shader-fields">
      {fields.sort((a,b)=>Number(isRange(a[1]))-Number(isRange(b[1]))).map(([key,field])=>{
        const label=id==="rb-ghost-fibers" && key==="glowColor" ? "Fiber color" :
          key[0].toUpperCase()+key.slice(1).replace(/[A-Z0-9]/g,c=>" "+c.toLowerCase());
        const value=values[key];
        if(isRange(field)){
          const [initial,min,max,step]=field;
          const n=typeof value==="number"?value:initial;
          return <div key={key} className="space-y-3">
            <div className="flex justify-between"><span>{label}</span><output className="text-muted-foreground tabular-nums">{n}</output></div>
            <Slider aria-label={label} min={min} max={max} step={step} value={[n]} onValueChange={([next])=>update(key,next)}/>
          </div>;
        }
        const colors=Array.isArray(value)?value:typeof field==="string"?[typeof value==="string"?value:field]:field;
        return <div key={key} className="flex flex-wrap items-center justify-between gap-2">
          {label}
          <div className="flex flex-wrap gap-2">{colors.map((color,i)=>
            <ColorPicker key={i} label={colors.length===1?label:label+" "+(i+1)} value={color}
              onChange={next=>update(key,typeof field==="string"?next:colors.map((c,j)=>i===j?next:c))}/>
          )}</div>
        </div>;
      })}
    </div>
  </section>;
}
