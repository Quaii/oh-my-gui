declare global { interface Window { __OMP_DESKTOP__?:boolean; __OMP_CUSTOM_CHROME__?:boolean; __OMP_INSTALLER__?:boolean; __OMG_UNINSTALL__?:boolean; __OMP_TRAY__?:boolean; __OMP_MINIMIZE_INSTEAD_OF_TRAY__?:boolean } }
export function isDesktopHost(){return typeof window!=='undefined'&&window.__OMP_DESKTOP__===true;}

/** Reveal native chrome only after the selected setup/workspace view has committed. */
export function revealDesktop(mode: 'installer' | 'setup' | 'workspace') {
  let sent = false;
  const show = () => {
    if (sent) return;
    sent = true;
    void fetch('/api/desktop/window', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ready', mode }) }).catch(() => {});
  };
  // Some hidden WebViews pause RAF. The timer still allows the committed theme
  // and layout to load before the native window's first visible frame.
  const timer = setTimeout(show, 150);
  const frame = requestAnimationFrame(() => requestAnimationFrame(show));
  return () => { sent = true; clearTimeout(timer); cancelAnimationFrame(frame); };
}

let pending:ReturnType<typeof setTimeout>|undefined;
let applied='';
/** The authenticated local backend forwards the accent to the owning native window. */
export function syncDesktopAccent(color:string){
  if(!isDesktopHost()||window.__OMG_UNINSTALL__||!/^#[0-9a-f]{6}$/i.test(color))return;
  if(pending)clearTimeout(pending);
  pending=setTimeout(()=>{
    const style = document.documentElement.style;
    const tone = (name:string) => style.getPropertyValue("--custom-"+name) || style.getPropertyValue("--theme-"+name);
    const body = JSON.stringify({
      accent: color,
      palette: window.__OMP_INSTALLER__ || window.__OMP_TRAY__ ? undefined :
        [tone("background"), tone("foreground"), tone("sidebar"), tone("muted"), color],
    });
    if(applied===body)return;
    void fetch('/api/desktop/appearance',{method:'POST',headers:{'Content-Type':'application/json'},body})
      .then(response=>{if(response.ok)applied=body;}).catch(()=>{});
  },100);
}
