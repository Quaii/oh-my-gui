import { tr } from "@/lib/language";
import { useEffect } from "react";
import { revealDesktop } from "../lib/desktop";
import { Brand } from "./Brand";

export function DesktopStarting() {
  useEffect(() => {
    const close = () => {
      void fetch("/api/desktop/window", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close-confirmed" }),
      }).catch(() => {});
    };
    window.addEventListener("omp:close-requested", close);
    const cancel = revealDesktop("workspace");
    return () => {
      cancel();
      window.removeEventListener("omp:close-requested", close);
    };
  }, []);

  return <div role="status" className="grid h-full flex-1 place-content-center justify-items-center gap-3 bg-background text-foreground">
    <Brand className="size-10 motion-safe:animate-pulse" />
    <span className="text-sm text-muted-foreground">{tr("Opening Oh My GUI…")}</span>
  </div>;
}
