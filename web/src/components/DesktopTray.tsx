import { localMessage, tr } from "@/lib/language";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { get, post } from "../lib/api";
import { applyThemeImmediately, getTheme } from "../lib/theme";
import { ArrowUpRight, Settings2 as Settings, LogOut, RefreshCw, Plus, MessageCircleQuestion, ShieldQuestion } from "lucide-react";
import { Brand } from "./Brand";

type Chat = { key?: string; path?: string; name: string; waiting?: boolean; waitingKind?: string; cwd?: string };
type TrayData = { recent: Chat[]; running: Chat[] };
export function DesktopTray() {
  const [data, setData] = useState<TrayData | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const theme = () => {
      applyThemeImmediately(getTheme());
      window.dispatchEvent(new Event("omp:appearance"));
    };
    let refreshing = false, ready = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      theme();
      try {
        const next = await get<TrayData>("/api/desktop/tray");
        if (active) {
          setData(next);
          setError("");
        }
      } catch (error: any) {
        if (active) setError(error.message);
      } finally {
        if (active && !ready) {
          await post("/api/desktop/tray-action", { action: "ready" })
            .then(() => { ready = true; }).catch(() => {});
        }
        refreshing = false;
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape")
        void post("/api/desktop/tray-action", { action: "dismiss" });
    };
    const timer = setInterval(() => {
      if (!ready || document.hasFocus()) void refresh();
    }, 2500);
    void refresh();
    window.addEventListener("omp:tray-open", refresh);
    window.addEventListener("storage", theme);
    window.addEventListener("keydown", escape);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("omp:tray-open", refresh);
      window.removeEventListener("storage", theme);
      window.removeEventListener("keydown", escape);
    };
  }, []);
  async function action(action: string, chat?: Chat) {
    setBusy(true);
    setError("");
    try {
      await post("/api/desktop/tray-action", {
        action,
        key: chat?.key,
        path: chat?.path,
      });
    } catch (error: any) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }
  const waiting = data?.running.filter(chat => chat.waiting) ?? [];
  const active = data?.running.filter(chat => !chat.waiting) ?? [];
  const groups = [
    { title: "Needs approval", list: waiting.filter(chat => chat.waitingKind === "permission") },
    { title: "Needs an answer", list: waiting.filter(chat => chat.waitingKind !== "permission") },
    { title: "Running", list: active },
    { title: "Recent chats", list: data?.recent || [] },
  ];
  return (
    <main className="desktop-tray" aria-label={tr("Oh My GUI tray menu")}>
      <header>
        <button disabled={busy} onClick={() => action("show")} aria-label={tr("Open Oh My GUI")}>
          <Brand className="size-5" />Oh My GUI
        </button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => action("new")}>
          <Plus className="size-4" />{tr("New chat")}
        </Button>
      </header>
      <div className="desktop-tray-lists">
        {error && (
          <div
            role="alert"
            className="m-1 rounded-lg border p-2 text-xs text-destructive [overflow-wrap:anywhere]"
          >
            {localMessage(error)}
            <button
              className="mt-2 flex gap-2 text-foreground"
              onClick={() => window.dispatchEvent(new Event("omp:tray-open"))}
            >
              <RefreshCw className="size-3" />
              {tr("Retry")}
            </button>
          </div>
        )}
        {!data && !error && <p className="p-3 text-muted-foreground" role="status">{tr("Loading chats…")}</p>}
        {data && !groups.some(group => group.list.length) && <div className="tray-empty">
          <strong>{tr("No recent chats")}</strong><p>{tr("Start a chat to see its progress here.")}</p>
        </div>}
        {groups.map(({ title, list }) => list.length > 0 && (
          <section key={title} aria-label={localMessage(title)}>
            <h2>{localMessage(title)}<span className="ml-auto tabular-nums">{list.length}</span></h2>
            {list.map(chat => {
              const project = chat.cwd?.split(/[\\/]/).filter(Boolean).pop();
              return <button key={chat.key || chat.path} disabled={busy} onClick={() => action("chat", chat)} title={chat.name}>
                {chat.waitingKind === "permission" ? <ShieldQuestion className="size-4 shrink-0 text-primary" /> :
                  chat.waiting ? <MessageCircleQuestion className="size-4 shrink-0 text-primary" /> :
                  <span className={title === "Running" ? "tray-running-dot" : "tray-chat-dot"} />}
                <span className="min-w-0">
                  <span className="block truncate">{chat.name}</span>
                  {project && <small className="block truncate text-muted-foreground">{project}</small>}
                </span>
                <ArrowUpRight className="ml-auto size-3.5 shrink-0 opacity-50" />
              </button>;
            })}
          </section>
        ))}
      </div>
      <footer>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => void action("settings")}
        >
          <Settings className="size-4" />
          {tr("Settings")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => void action("quit")}
        >
          <LogOut className="size-4" />
          {tr("Quit")}
        </Button>
      </footer>
    </main>
  );
}
