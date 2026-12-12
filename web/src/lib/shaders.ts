export const palettes = { ember:["#ed7545","#a4432b","#e6a75d","#7d3831"], ocean:["#458c9b","#5b65a4","#71ada2","#3b4f77"], aurora:["#517d80","#496650","#888bba","#283546"], dusk:["#885c82","#b57c72","#6b6695","#453c65"], moss:["#7d8755","#486857","#b3ad7c","#354939"], blush:["#bb8a99","#d8ada1","#947a98","#715c74"], silver:["#81909d","#bac1c6","#707b83","#535c6a"] };
export type ShaderValues = Record<string,number|string|string[]>;
export type ShaderSettings = Record<string,ShaderValues>;
type Range = [initial:number,min:number,max:number,step:number];
type Control = string | string[] | Range;
type Controls = Record<string,Control>;

// Editable renderer props only. Do not pass arbitrary imported properties to scenes.
const controls:Record<string,Controls> = {
  "rb-gradient-ascii": {colors: ["#1e3fd8","#f6f8ff","#a5d8ff","#38bdf8"], speed: [1,0,2,0.01], scale: [1,0.1,2,0.01], density: [0.8,0.1,1.6,0.01]},
  "rb-flux-lines": {colors: ["#ffffff","#ffffff","#ffffff"], speed: [0.5,0,1,0.01], scale: [1.6,0.1,3.2,0.01], glow: [2,0,4,0.01]},
  "rb-pattern-waves": {color: "#ffffff",backgroundColor: "#000000",speed: [0.35,0,1,0.01], spacing: [9,4,18,1]},
  "rb-micro-slats": {color: "#A855F7",glintColor: "#ffffff",backgroundColor: "#000000",slatWidth: [10,5,20,1], gap: [3,1,6,1]},
  "rb-shape-waves": {color: "#929292",backgroundColor: "#000000",speed: [1,0,2,0.01], scale: [1,0.1,2,0.01], glow: [0.35,0,1,0.01]},
  "rb-aero-shards": {shardColor: "#896ABD",accentColor: "#A855F7",speed: [1,0,2,0.01], scale: [1,0.1,2,0.01], glow: [0.35,0,1,0.01]},
  "rb-ghost-fibers": {glowColor: "#8b5cf6",speed: [0.5,0,1,0.01], scale: [1,0.1,2,0.01], density: [1,0.1,2,0.01], lineColor: "#dfd1fc",secondaryColor: "#6f4ac5",twist: [1.2,0,2.4,0.01], thickness: [1,0.1,2,0.01], glow: [0.8,0,1.6,0.01], rotation: [18,-180,180,1]},
  "rb-crt-warp": {color: "#c755f7",backgroundColor: "#120f17",speed: [0.5,0,1,0.01]},
  "rb-molten-metal": {colors: ["#5227FF","#FF9FFC"], coreColor: "#FFFFFF",speed: [0.35,0,1,0.01], scale: [4,0.1,8,0.01], glow: [1.6,0,3.2,0.01]},
  "rb-gradient-waves": {horizonColor: "#5227FF",waveColor: "#FF9FFC",crestColor: "#FFFFFF",speed: [0.4,0,1,0.01], amplitude: [2.5,0.1,5,0.01], grain: [0.2,0,1,0.01]},
  "rb-web-threads": {colors: ["#5227FF","#FF9FFC"], coreColor: "#FFFFFF",speed: [0.2,0,1,0.01], glow: [0.02,0,1,0.01], thickness: [1.1,0.1,2.2,0.01]},
  "rb-topography": {color: "#4f7cff",speed: [0.25,0,1,0.01], scale: [1,0.1,2,0.01], glow: [0.6,0,1.2,0.01]},
  "rb-light-tunnel": {cableColor: "#ffffff",pulseColor: "#ffffff",tunnelColor: "#ffffff",speed: [0.1,0,1,0.01], glow: [1,0,2,0.01], thickness: [0.35,0.1,1,0.01]},
  "rb-sliced-waves": {color1: "#ffd9a8",color2: "#ff5fa2",color3: "#5b8cff",speed: [1,0,2,0.01], amplitude: [0.1,0.1,1,0.01], glow: [1,0,2,0.01]},
  "rb-acid-squares": {color: "#120f17",accentColor: "#ff4fb8",secondaryColor: "#3b6bff",speed: [0.6,0,1.2,0.01], grain: [0.12,0,1,0.01], roundness: [0.25,0,1,0.01], tileSize: [1,0.1,2,0.01]},
  "rb-scanner": {color1: "#5227FF",color2: "#FF9FFC",color3: "#FFFFFF",speed: [0.5,0,1,0.01], scale: [1.5,0.1,3,0.01], glow: [0.6,0,1.2,0.01]},
  "rb-ferrofluid": {colors: ["#ffffff","#ffffff","#ffffff"], speed: [0.5,0,1,0.01], scale: [1.6,0.1,3.2,0.01]},
  "rb-lightfall": {colors: ["#ffffff"], backgroundColor: "#94a3b8",speed: [0.3,0,1,0.01], density: [0.6,0.1,1.2,0.01], glow: [1,0,2,0.01]},
  "rb-liquid-ether": {colors: ["#5227FF","#FF9FFC","#B497CF"], intensity: [1,0.1,2,0.01], autoSpeed: [0.5,0,1,0.01]},
  "rb-prism": {timeScale: [0.5,0,1,0.01], scale: [3.6,0.1,7.2,0.01], glow: [1,0,2,0.01], hueShift: [0,-3.14,3.14,0.01], saturation: [1.5,0,3,0.01]},
  "rb-dark-veil": {color: "#7c719c",speed: [0.3,0,1,0.01], scale: [1,0.1,2,0.01], glow: [0.4,0,1,0.01], grain: [0.08,0,1,0.01]},
  "rb-light-pillar": {topColor: "#5227FF",bottomColor: "#FF9FFC",intensity: [1,0.1,2,0.01], rotationSpeed: [0.3,0,1,0.01]},
  "rb-antigravity": {colors: ["#5227FF","#FF9FFC","#B497CF"], waveSpeed: [0.4,0,1,0.01]},
  "rb-silk": {color: "#79678b",sheenColor: "#bd9f8a",speed: [0.5,0,1,0.01], scale: [1,0.1,2,0.01], glow: [0.3,0,1,0.01], noiseIntensity: [0.25,0,1,0.01]},
  "rb-floating-lines": {linesGradient: ["#9a91bd","#779eab","#d0b6bc"], animationSpeed: [1,0,2,0.01], amplitude: [1,0.1,2,0.01], glow: [1,0,2,0.01], lineWidth: [1.5,0.1,3,0.01]},
  "rb-side-rays": {rayColor1: "#FFC46B",rayColor2: "#96c8ff",speed: [2.5,0,5,0.01], density: [5,0.1,10,0.01], glow: [1,0,2,0.01]},
  "rb-light-rays": {raysColor: "#ffffff",raysSpeed: [1,0,2,0.01], glow: [0.6,0,1.2,0.01], intensity: [1,0.1,2,0.01]},
  "rb-pixel-blast": {color: "#B497CF",speed: [0.5,0,1,0.01], glow: [0.4,0,1,0.01], pixelSize: [3,1,6,1]},
  "rb-color-bends": {speed: [0.2,0,1,0.01], scale: [1,0.1,2,0.01], intensity: [1.5,0.1,3,0.01], colors: ["#ff6464","#58d89d","#586aff"]},
  "rb-line-waves": {color1: "#ffffff",color2: "#ffffff",color3: "#ffffff",speed: [0.3,0,1,0.01], glow: [0.6,0,1.2,0.01], lineWidth: [1.3,0.1,2.6,0.01]},
  "rb-soft-aurora": {color1: "#f7f7f7",color2: "#e100ff",speed: [0.6,0,1.2,0.01], scale: [1.5,0.1,3,0.01]},
  "rb-aurora": {colorStops: ["#607d93","#8cbda4","#a690bc"], speed: [0.4,0,1,0.01], scale: [1,0.1,2,0.01], amplitude: [1,0.1,2,0.01]},
  "rb-plasma": {color: "#a6a3b8",speed: [1,0,2,0.01], scale: [1,0.1,2,0.01], grain: [0.04,0,1,0.01]},
  "rb-plasma-wave": {colors: ["#A855F7","#06B6D4"], speed: [1,0,2,0.01], glow: [1,0,2,0.01], thickness: [0.3,0.1,1,0.01]},
  "rb-particles": {particleColors: ["#ffffff"], speed: [0.1,0,1,0.01], glow: [0.5,0,1,0.01]},
  "rb-gradient-blinds": {lightColor: "#ffffff",speed: [1,0,2,0.01], glow: [0.4,0,1,0.01], gradientColors: ["#ff9ffc","#5227ff"]},
  "rb-grainient": {colors: ["#120f17","#2a0f0a","#9a3412","#f97316","#fed7aa"], speed: [1,0,2,0.01], scale: [1,0.1,2,0.01]},
  "rb-grid-scan": {glow: [0.6,0,1.2,0.01], linesColor: "#4d4757",scanColor: "#7dd3fc",cells: [8,4,16,1], scanDuration: [2.4,0.1,4.8,0.01]},
  "rb-beams": {color: "#ffffff",speed: [1,0,2,0.01], glow: [0.6,0,1.2,0.01], grain: [0.35,0,1,0.01]},
  "rb-pixel-snow": {color: "#ffffff",speed: [1,0,2,0.01], density: [0.5,0.1,1,0.01], glow: [0.8,0,1.6,0.01]},
  "rb-lightning": {color: "#4d6bff",speed: [1,0,2,0.01], glow: [1,0,2,0.01], thickness: [1,0.1,2,0.01]},
  "rb-prismatic-burst": {speed: [0.5,0,1,0.01], glow: [0,0,1,0.01], grain: [0.8,0,1.6,0.01], colors: ["#ff007a","#5227ff","#00c8ff"]},
  "rb-galaxy": {speed: [1,0,2,0.01], density: [1,0.1,2,0.01], hueShift: [140,0,360,1], saturation: [0,0,1,0.01]},
  "rb-dither": {waveSpeed: [0.05,0,1,0.01], scale: [1,0.1,2,0.01], pixelSize: [2,1,4,1], waveColor: "#808080",backgroundColor: "#000000"},
  "rb-faulty-terminal": {tint: "#ffffff",timeScale: [0.3,0,1,0.01], scale: [1,0.1,2,0.01], glow: [0.5,0,1,0.01]},
  "rb-ripple-grid": {color: "#ffffff",glow: [0.6,0,1.2,0.01], lineWidth: [1,0.1,2,0.01], cellSize: [48,24,96,1], rippleSpeed: [1,0,2,0.01]},
  "rb-dot-field": {gradientFrom: "#5227FF",gradientTo: "#FF9FFC",glowColor: "#ffffff",speed: [1,0,2,0.01], dotSpacing: [14,7,28,1], dotRadius: [1.5,0.1,3,0.01]},
  "rb-dot-grid": {baseColor: "#3a3446",glow: [0.5,0,1,0.01], dotSize: [5,2,10,1], gap: [18,9,36,1]},
  "rb-threads": {speed: [0.3,0,1,0.01], amplitude: [1.7,0.1,3.4,0.01], thickness: [0.6,0.1,1.2,0.01], color: "#9ab5b5",accentColor: "#b7a1c3"},
  "rb-hyperspeed": {speed: [1,0,2,0.01], density: [40,1,80,1], glow: [0.6,0,1.2,0.01], tailColors: ["#d856bf","#6750a2","#c247ac"], headColors: ["#03b3c3","#0e5ea5","#324555"]},
  "rb-iridescence": {speed: [0.3,0,1,0.01], scale: [1,0.1,2,0.01], amplitude: [0.1,0.1,1,0.01], color: "#a8b8bc"},
  "rb-waves": {lineColor: "#7a96a9",speed: [0.35,0,1,0.01], scale: [1,0.1,2,0.01], amplitude: [32,1,64,1], accentColor: "#b3a0bb",spacing: [22,11,44,1]},
  "rb-magnet-lines": {lineColor: "#efefef",lineWidth: [2,0.1,4,0.01], spacing: [30,15,60,1]},
  "rb-letter-glitch": {speed: [1,0,2,0.01], density: [0.9,0.1,1.8,0.01], spacing: [0.6,0,1.2,0.01], glitchColors: ["#ffffff","#61dca3"]},
  "rb-grid-motion": {speed: [24,0,48,1], angle: [-12,-180,180,1], gap: [16,8,32,1]},
  "rb-shape-grid": {lineColor: "#2a2734",speed: [0.5,0,1,0.01], glow: [0.35,0,1,0.01], lineWidth: [1,0.1,2,0.01]},
  "rb-liquid-chrome": {color: "#ffffff",speed: [0.2,0,1,0.01], amplitude: [0.3,0.1,1,0.01], thickness: [1,0.1,2,0.01]},
  "rb-balatro": {color1: "#DE443B",color2: "#006BB4",color3: "#162325",speed: [0.28,0,1,0.01], scale: [1,0.1,2,0.01], pixelSize: [1.5,1,3,0.1], rotationSpeed: [0.04,0,1,0.01]},
};

export function shaderControls(id:string, light=false):Controls {
  if(Object.hasOwn(palettes,id)) return {colors:palettes[id as keyof typeof palettes],speed:[.08,0,.4,.01],intensity:[.55,0,1,.01],grain:[.2,0,1,.01]};
  if(!Object.hasOwn(controls,id)) return {};
  const schema=controls[id];
  if(light && id==="rb-threads") return {...schema,color:"#3b5f68"};
  if(light && id==="rb-waves") return {...schema,lineColor:"#577081"};
  return schema;
}

export function isRange(control:Control):control is Range {
  return typeof control!=="string" && typeof control[0]==="number";
}

const hex=(v:unknown)=>typeof v==="string" && /^#[0-9a-f]{6}$/i.test(v);
export function validateShaders(input:unknown):ShaderSettings {
  if(!input || typeof input!=="object" || Array.isArray(input)) throw Error("Invalid shader settings");
  const result:ShaderSettings={};
  for(const [id,values] of Object.entries(input)){
    if(!values || typeof values!=="object" || Array.isArray(values)) throw Error("Invalid shader settings");
    const clean:ShaderValues={};
    for(const [key,control] of Object.entries(shaderControls(id))){
      if(!Object.hasOwn(values,key)) continue;
      const v=values[key];
      const valid=isRange(control) ? Number.isFinite(v) && v>=control[1] && v<=control[2]
        : typeof control==="string" ? hex(v) : Array.isArray(v) && v.length===control.length && v.every(hex);
      if(!valid) throw Error("Invalid shader setting: "+key);
      clean[key]=v;
    }
    if(Object.keys(clean).length) result[id]=clean;
  }
  return result;
}
