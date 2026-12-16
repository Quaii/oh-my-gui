import { lazy, Suspense, useRef, useState } from "react";
import { tr } from "@/lib/language";

const TerminalPanel = lazy(() => import("./TerminalPanel").then(m => ({ default: m.TerminalPanel })));
const sizeKey = "ompfe.terminal-height";
const zoom = () => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("zoom")) || 1;
const limit = (px: number) => Math.round(Math.max(160, Math.min(600, window.innerHeight * 0.53 / zoom(), px)));

export function TerminalDock(props: { chatKey: string; sessionId: string; onClose: () => void }) {
  const [height, setHeight] = useState(() => limit(Number(localStorage.getItem(sizeKey)) || 264));
  const drag = useRef<{ y: number; height: number; scale: number; current: number } | null>(null);
  function resize(next: number, save: boolean) {
    const value = limit(next);
    setHeight(value);
    if (save) localStorage.setItem(sizeKey, String(value));
    return value;
  }
  return <section aria-label={tr("Integrated terminal")} className="relative mx-3 mb-3 min-h-0 shrink-0"
    style={{height, maxHeight:"53%"}}>
    <div role="separator" aria-orientation="horizontal" aria-label={tr("Resize terminal")} tabIndex={0}
      aria-valuemin={160} aria-valuemax={600} aria-valuenow={height}
      className="group absolute inset-x-0 -top-3 z-10 flex h-3 touch-none cursor-row-resize items-center justify-center"
      onDoubleClick={() => resize(264, true)}
      onPointerDown={e => {
        if (e.button !== 0) return;
        const visibleHeight = e.currentTarget.parentElement?.offsetHeight || height;
        drag.current = { y: e.clientY, height: visibleHeight, scale: zoom(), current: height };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
      }}
      onPointerMove={e => {
        const grip = drag.current;
        if (grip && e.currentTarget.hasPointerCapture(e.pointerId))
          grip.current = resize(grip.height + (grip.y - e.clientY) / grip.scale, false);
      }}
      onPointerUp={e => {
        const grip = drag.current;
        drag.current = null;
        if (grip && e.currentTarget.hasPointerCapture(e.pointerId)) resize(grip.current, true);
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={e => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        resize(height + (e.key === "ArrowUp" ? 24 : -24), true);
      }}>
      <span className="h-1 w-12 rounded-full bg-muted-foreground/30 transition-colors group-hover:bg-primary group-focus-visible:bg-primary"/>
    </div>
    <Suspense fallback={<div role="status" className="workspace-floating-surface h-full rounded-2xl p-4 text-sm">{tr("Opening terminal…")}</div>}>
      <TerminalPanel {...props}/>
    </Suspense>
  </section>;
}
