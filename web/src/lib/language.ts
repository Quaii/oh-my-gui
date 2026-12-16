import catalog from "./locales/catalog.json";
import { useSyncExternalStore } from "react";

export const languages = {"en":"English","de":"Deutsch","zh-CN":"简体中文","ru":"Русский","es":"Español","fr":"Français"};
type Language = keyof typeof languages;
export const interfaceLanguageKey = "omg.language";
const event = "omg:language";
const columns = {de:0,"zh-CN":1,ru:2,es:3,fr:4};
const messages:Record<string,string[]> = catalog;
function nativeInterfaceLanguage():Language | undefined {
  if(typeof window==="undefined") return undefined;
  const native = (window as Window & {__OMG_LANGUAGE__?:string}).__OMG_LANGUAGE__;
  if(native && Object.hasOwn(languages,native))return native as Language;
}
function initial():Language {
  if(typeof window==="undefined") return "en";
  const native=nativeInterfaceLanguage();
  if(native)return native;
  try {
    const saved=localStorage.getItem(interfaceLanguageKey);
    if(saved && Object.hasOwn(languages,saved))return saved as Language;
  }catch{}
  const system=navigator.language.split("-")[0];
  return system==="zh" ? "zh-CN" : Object.hasOwn(languages,system)?system as Language:"en";
}
let current=initial();
if(typeof document!=="undefined")document.documentElement.lang=current;
function subscribe(notify:()=>void) {
  window.addEventListener(event,notify);
  return ()=>window.removeEventListener(event,notify);
}
export function useLanguage(){
  return useSyncExternalStore(subscribe,()=>current,()=>"en" as Language);
}
let nativeLanguageSaved = false;
let nativeLanguageWrite:Promise<void> | undefined;
export async function hasNativeInterfaceLanguage() {
  if(!window.__OMP_DESKTOP__) return false;
  if(nativeInterfaceLanguage() || nativeLanguageSaved) return true;
  // The main window may have created the native preference since Tauri injected its startup snapshot.
  await nativeLanguageWrite;
  return nativeLanguageSaved;
}
function persistDesktop(next:Language){
  if(window.__OMP_DESKTOP__ && !window.__OMP_TRAY__) {
    nativeLanguageWrite=import("@tauri-apps/api/core").then(({invoke})=>invoke("set_interface_language",{language:next}))
      .then(()=>{nativeLanguageSaved=true;})
      .catch(error=>console.warn("Could not save interface language",error));
  }
}
if(typeof window!=="undefined"){
  if(!(window as any).__OMG_LANGUAGE__) persistDesktop(current);
  window.addEventListener("storage",e=>{
    if(e.key!==interfaceLanguageKey || !e.newValue || !Object.hasOwn(languages,e.newValue))return;
    current=e.newValue as Language;
    document.documentElement.lang=current;
    window.dispatchEvent(new Event(event));
  });
}
export function setLanguage(next:string){
  if(!Object.hasOwn(languages,next))return;
  current=next as Language;
  document.documentElement.lang=current;
  persistDesktop(current);
  try {localStorage.setItem(interfaceLanguageKey,current);}catch{}
  window.dispatchEvent(new Event(event));
}
export function tr(text:string):string {
  if(current==="en" || !text || typeof text!=="string")return text;
  const key=text.trim(), index=columns[current];
  const value=Object.hasOwn(messages,key)?messages[key][index]:undefined;
  return value ? text.replace(key,()=>value) : text;
}

/** Translate known service messages only. Keep paths, IDs and provider output intact. */
export function localMessage<T>(value:T):T {
  if(typeof value!=="string"||current==="en")return value;
  const literal=tr(value);
  if(literal!==value)return literal as T;
  const pi=value.match(/^(Installing|Verifying) Pi ([\d.\w+-]+)(?: and its tools)?…$/);
  if(pi)return (tr(pi[1]==="Installing"?"Installing Pi and its tools…":"Verifying Pi…")+" "+pi[2]) as T;
  const prefix=value.match(/^([^:\n]{3,140}:)(\s.+)$/s);
  if(prefix)return (tr(prefix[1])+prefix[2]) as T;
  return value;
}
