import { useEffect, useRef, useState } from "react";
import { BACKGROUND_PALETTES } from "../Appearance";
import { ShaderGradient } from "../ui/shader-gradient";
import { ReactBitsBackground, REACT_BITS_BACKGROUNDS } from "./ReactBitsBackground";

/** Local capture surface for the installed background thumbnails. No runtime requests. */
export function BackgroundPreview() {
  const preview = useRef<HTMLElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const node = preview.current;
    if (!node) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function check() {
      if (timer !== undefined || !node) return;
      const poster = node.querySelector<HTMLImageElement>('[data-background-poster="fallback"]');
      if (poster) {
        if (poster.complete && poster.naturalWidth > 0) setReady(true);
        return;
      }
      if (node.querySelector('[data-background-poster="loading"]') ||
          !node.querySelector("canvas,.grid-motion,[data-unsupported]")) return;
      timer = setTimeout(() => {
        timer = undefined;
        // Switching to a poster during shader startup must wait for its decode.
        if (node.querySelector('[data-background-poster="fallback"]')) check();
        else if (!node.querySelector('[data-background-poster="loading"]') &&
            node.querySelector("canvas,.grid-motion,[data-unsupported]")) setReady(true);
      }, 900);
    }
    const observer = new MutationObserver(check);
    observer.observe(node, { childList: true, subtree: true });
    node.addEventListener("load", check, true);
    check();
    return () => {
      observer.disconnect();
      node.removeEventListener("load", check, true);
      clearTimeout(timer);
    };
  }, []);
  const value = new URLSearchParams(location.search).get("background");
  const palette = BACKGROUND_PALETTES[value as keyof typeof BACKGROUND_PALETTES];
  const choice = REACT_BITS_BACKGROUNDS.find(option => option.value === value);
  return <main ref={preview} data-ready={ready} aria-label="Background preview"
    style={{ position: "fixed", left: 0, top: 0, width: 400, height: 250, overflow: "hidden", background: "#111112" }}>
    {choice ? <ReactBitsBackground value={choice.value} animated light={false} /> :
      palette ? <ShaderGradient colors={palette} speed={.08} interactive={false} theme="dark" intensity={.55} grain={.2} /> : null}
  </main>;
}
