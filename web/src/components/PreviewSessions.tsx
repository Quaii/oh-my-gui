import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, RotateCw, X } from "lucide-react";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";

type Session = [id: string, url: string];
type Action = "new" | "navigate" | "back" | "forward" | "focus" | "close" | "reload";

export function PreviewSessions({address, useAddress}: {address?: string; useAddress: (url: string) => void}) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const current = sessions.find(([id]) => id === selected) ?? sessions[0];
  const pending = useRef(false);

  useEffect(() => {
    let closed = false, reading = false;
    async function refresh() {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const list = await invoke<Session[]>("preview_sessions");
        if (!closed) setSessions(previous => previous.length === list.length &&
          previous.every(([id, url], i) => list[i][0] === id && list[i][1] === url) ? previous : list);
      } catch {
        if (!closed) setFailed(true);
      } finally { reading = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 2000);
    window.addEventListener("focus", refresh);
    return () => { closed = true; clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [revision]);

  async function run(action: Action) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      if (action === "new") setSelected(await invoke<string>("preview_page", {address}));
      else if (current) await invoke("preview_control", {id: current[0], action, address: action === "navigate" ? address : null});
    } catch { setFailed(true); }
    finally {
      pending.current = false;
      setBusy(false);
      setRevision(value => value + 1);
    }
  }

  return <section className="grid min-w-0 gap-2">
    {address && <div className="flex flex-wrap gap-2">
      {current && <Button type="button" disabled={busy} onClick={() => void run("navigate")}>{tr("Go to address")}</Button>}
      <Button variant="outline" type="button" disabled={busy} onClick={() => void run("new")}>
        <Globe/>{tr(current ? "New private preview" : "Open in private preview")}
      </Button>
    </div>}
    {current && <div className="grid min-w-0 gap-2 rounded-xl bg-secondary p-2">
      <div className="flex gap-1 overflow-x-auto" aria-label={tr("Private previews")}>
        {sessions.map(([id, url], index) => <Button key={id} type="button" size="sm"
          disabled={busy} aria-pressed={id === current[0]} onClick={() => setSelected(id)}
          variant={id === current[0] ? "default" : "ghost"}>
          {index + 1} &middot; {url ? new URL(url).hostname : tr("Loading...")}
        </Button>)}
      </div>
      <p className="truncate px-2 text-xs text-muted-foreground" title={current[1]}>{current[1]}</p>
      <div className="flex flex-wrap items-center gap-1">
        {([["back", "Back", ArrowLeft], ["forward", "Forward", ArrowRight], ["reload", "Reload", RotateCw],
          ["focus", "Show preview", ExternalLink], ["close", "Close preview", X]] as const).map(([action, label, Icon]) =>
          <Button type="button" key={action} size="icon" variant="ghost" title={tr(label)}
            disabled={busy} aria-label={tr(label)} onClick={() => void run(action)}><Icon/></Button>)}
        <Button type="button" className="ml-auto" variant="outline" size="sm" disabled={busy || !current[1] || current[1].length > 4096}
          onClick={() => useAddress(current[1])}>{tr("Use page address")}</Button>
      </div>
      <p className="px-2 text-xs text-muted-foreground">{tr("Preview addresses omit the query and fragment. Only the address above will be attached.")}</p>
    </div>}
    {failed && <p role="alert" className="text-sm text-destructive">{tr("Preview unavailable. Use the external link instead.")}</p>}
  </section>;
}
