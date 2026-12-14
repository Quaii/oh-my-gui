import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { FolderPlus, MessageSquare, Settings2 } from "lucide-react";
import { api } from "../lib/api";
import { tr } from "@/lib/language";
import { SETTINGS_ITEMS } from "./settings/SettingsNavigation";
import { Button } from "./ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "./ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

const defaults = { palette: "K", newChat: "Shift+N", settings: ",", sidebar: "J", rail: "B", files: "Shift+E" };
type Action = keyof typeof defaults;
const labels: Record<Action, string> = {
  palette: "Command palette", newChat: "New chat", settings: "Toggle settings",
  sidebar: "Toggle sidebar", rail: "Toggle session details", files: "Browse files",
};
const actions = Object.keys(defaults) as Action[];
const storage = "ompfe.shortcuts";
const change = "omp:shortcuts-changed";
const show = "omp:open-commands";
const prefix = /Mac/i.test(navigator.platform) ? "⌘+" : "Ctrl+";
const reserved = new Set("A C F H L N O P Q R S T V W X Y Z Shift+T Shift+W Shift+R Shift+Z Shift+V Shift+P Shift+S".split(" "));

function chord(event: KeyboardEvent) {
  if (event.altKey || !(event.metaKey || event.ctrlKey) || event.isComposing) return "";
  return (event.shiftKey ? "Shift+" : "") + event.key.toUpperCase();
}
function subscribe(update: () => void) {
  window.addEventListener(change, update);
  window.addEventListener("storage", update);
  return () => { window.removeEventListener(change, update); window.removeEventListener("storage", update); };
}
function useBindings() {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(storage));
  return useMemo(() => {
    try {
      const value = JSON.parse(raw || "{}");
      if (actions.every(action => typeof value[action] === "string" && /^(Shift\+)?[A-Z,]$/.test(value[action]) &&
        !reserved.has(value[action])) && new Set(actions.map(action => value[action])).size === actions.length)
        return value as typeof defaults;
    } catch { /* use the shipped defaults */ }
    return defaults;
  }, [raw]);
}

export function ShortcutSettings() {
  const bindings = useBindings();
  const [record, setRecord] = useState<Action>();
  const [error, setError] = useState("");
  function save(next: typeof defaults) {
    localStorage.setItem(storage, JSON.stringify(next));
    window.dispatchEvent(new Event(change));
    setRecord(undefined);
    setError("");
  }
  return <section className="settings-card grid gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="settings-heading-title">{tr("Keyboard shortcuts")}</h3>
      <Button variant="ghost" size="sm" onClick={() => save(defaults)}>{tr("Reset shortcuts")}</Button>
    </div>
    <p className="text-sm text-muted-foreground">{tr("Choose a shortcut and press a new combination. Escape cancels.")}</p>
    {actions.map(action => <div key={action} className="flex flex-wrap items-center justify-between gap-2 text-sm">
      {action === "palette" ? <button className="hover:underline" onClick={() => window.dispatchEvent(new Event(show))}>{tr("Open command palette")}</button> : tr(labels[action])}
      <Button size="sm" variant="secondary" aria-label={tr(labels[action]) + " " + prefix + bindings[action]} aria-pressed={record === action}
        onClick={() => { setError(""); setRecord(record === action ? undefined : action); }}
        onBlur={() => { setRecord(undefined); setError(""); }}
        onKeyDown={event => {
          if (record !== action || event.key === "Tab") return;
          event.stopPropagation();
          event.preventDefault();
          if (event.key === "Escape") { setRecord(undefined); setError(""); return; }
          if (["Shift","Control","Meta","Alt"].includes(event.key)) return;
          const key = chord(event.nativeEvent);
          if (!/^(Shift\+)?[A-Z,]$/.test(key) || reserved.has(key)) return setError(tr("Choose an available shortcut with") + " " + prefix + tr("a letter"));
          const duplicate = actions.find(other => other !== action && bindings[other] === key);
          if (duplicate) return setError(tr("Already assigned to") + " " + tr(labels[duplicate]));
          save({ ...bindings, [action]: key });
        }}>
        <kbd>{record === action ? tr("Press keys…") : prefix + bindings[action]}</kbd>
      </Button>
    </div>)}
    {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
  </section>;
}

type Session = { path: string; name?: string; preview?: string; cwd?: string };
type Project = { path: string; name: string };
type Props = {
  shortcuts: Partial<Record<Exclude<Action, "palette">, () => void>>;
  onHome: () => void;
  onPlan?: () => void;
  planning: boolean;
  onSettings: (id: string) => void;
  projects: Project[];
  sessions: Session[];
  onSession: (session: Session, match?: { stamp: number; query: string }) => void;
  onProject: (path: string) => void;
};

export function WorkspaceCommands(props: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const bindings = useBindings();
  const [hits, setHits] = useState<{ path:string; stamp:number; snippet:string }[]>([]);
  const [status, setStatus] = useState("");
  useEffect(() => {
    const query = search.trim();
    setHits([]);
    setStatus("");
    if (!open || query.length < 3 || query.length > 120) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus("Searching conversations…");
      try {
        const result = await api("/api/sessions/search", { method:"POST", body:JSON.stringify({query}), signal:controller.signal });
        if (!controller.signal.aborted) { setHits(result.hits); setStatus(""); }
      } catch {
        if (!controller.signal.aborted) setStatus("Conversation search unavailable.");
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, search]);
  function launch() {
    if (document.documentElement.dataset.desktopSetup === "true" || document.querySelector('[aria-modal="true"], [role="dialog"][data-state="open"]')) return;
    setSearch("");
    setOpen(true);
  }
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (open || event.defaultPrevented || event.repeat || document.documentElement.dataset.desktopSetup === "true" ||
      (event.target as HTMLElement)?.closest?.('[role="dialog"], [role="alertdialog"], .monaco-editor, .cm-editor')) return;
    const key = chord(event);
    const action = actions.find(name => bindings[name] === key);
    if (!action) return;
    const run = action === "palette" ? launch : props.shortcuts[action];
    if (run) { event.preventDefault(); run(); }
  });
  useEffect(() => {
    const handle = (event: KeyboardEvent) => keydown(event);
    window.addEventListener("keydown", handle);
    window.addEventListener(show, launch);
    return () => { window.removeEventListener("keydown", handle); window.removeEventListener(show, launch); };
  }, []);
  if (!open) return null;
  const choose = (run: () => void) => () => { setOpen(false); run(); };
  const query = search.trim().toLowerCase();
  const matches = (title: string) => query.split(/\s+/).every(word => title.toLowerCase().includes(word));
  const planLabel = tr(props.planning ? "Exit plan mode" : "Start plan mode");
  return <Dialog open onOpenChange={setOpen}>
    <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-xl">
      <DialogTitle className="sr-only">{tr("Command palette")}</DialogTitle>
      <DialogDescription className="sr-only">{tr("Search actions, chats, projects and settings.")}</DialogDescription>
      <Command shouldFilter={false}>
        <CommandInput value={search} onValueChange={setSearch} className="pr-10" placeholder={tr("Find an action, chat, project or setting…")}/>
        <CommandList className="max-h-[min(60dvh,28rem)]">
          <CommandEmpty>{tr("No results")}</CommandEmpty>
          <CommandGroup heading={tr("Workspace")}>
            {matches(tr("Home")) && <CommandItem value="home" onSelect={choose(props.onHome)}>{tr("Home")}</CommandItem>}
            {actions.map(action => {
              const run = action !== "palette" && props.shortcuts[action];
              return run && matches(tr(labels[action])) ? <CommandItem value={action} key={action} onSelect={choose(run)}>
                {tr(labels[action])}<CommandShortcut>{prefix + bindings[action]}</CommandShortcut>
              </CommandItem> : null;
            })}
            {props.onPlan && matches(planLabel) && <CommandItem value="plan" onSelect={choose(props.onPlan)}>{planLabel}<CommandShortcut>/plan</CommandShortcut></CommandItem>}
          </CommandGroup>
          {status && <p role="status" className="p-3 text-xs text-muted-foreground">{tr(status)}</p>}
          {hits.length > 0 && <CommandGroup heading={tr("Messages")}>
            {hits.map((hit, i) => {
              const session = props.sessions.find(item => item.path === hit.path);
              if (!session) return null;
              return <CommandItem key={i} value={"match-" + i} onSelect={choose(() => props.onSession(session, {stamp:hit.stamp,query}))}>
                <MessageSquare/><div className="min-w-0">
                  <div className="truncate">{session.name || session.preview || tr("Untitled chat")}</div>
                  <div className="truncate text-xs text-muted-foreground">{hit.snippet}</div>
                </div>
              </CommandItem>;
            })}
          </CommandGroup>}
          <CommandGroup heading={tr("Chats")}>
            {props.sessions.filter(item => item.path && matches([item.name, item.preview, item.cwd].join(" "))).slice(0, 25).map(item =>
              <CommandItem value={"chat-" + item.path} key={item.path} onSelect={choose(() => props.onSession(item))}>
                <MessageSquare/><span className="truncate">{item.name || item.preview || tr("Untitled chat")}</span>
                <span className="ml-auto max-w-[35%] truncate text-xs text-muted-foreground">{item.cwd?.split(/[\\/]/).pop()}</span>
              </CommandItem>)}
          </CommandGroup>
          <CommandGroup heading={tr("New chat in project")}>
            {props.projects.filter(item => matches(item.name + " " + item.path)).slice(0, 25).map(item =>
              <CommandItem key={item.path} value={"project-" + item.path} onSelect={choose(() => props.onProject(item.path))}>
                <FolderPlus/><span className="truncate">{item.name}</span>
              </CommandItem>)}
          </CommandGroup>
          <CommandGroup heading={tr("Settings")}>
            {SETTINGS_ITEMS.filter(item => matches(tr("Settings") + " " + tr(item.label))).map(item =>
              <CommandItem key={item.id} value={"settings-" + item.id} onSelect={choose(() => props.onSettings(item.id))}>
                <Settings2/>{tr(item.label)}
              </CommandItem>)}
          </CommandGroup>
        </CommandList>
      </Command>
    </DialogContent>
  </Dialog>;
}
