import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { TerminalOwner } from "../../../shared/terminal";
import { FolderPlus, MessageSquare, Settings2, SquareTerminal } from "lucide-react";
import { api } from "../lib/api";
import { tr } from "@/lib/language";
import { SETTINGS_ITEMS } from "./settings/SettingsNavigation";
import { Button } from "./ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "./ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

const defaults = { palette: "K", newChat: "Shift+N", settings: ",", sidebar: "J", rail: "B", files: "Shift+E", composer: "Shift+I", next: "Shift+J", previous: "Shift+K", attention: "Shift+U", voice: "Shift+M", jobs: "Shift+L", git: "Shift+G", terminal: "`", workers: "Shift+D" };
type Action = keyof typeof defaults;
const labels: Record<Action, string> = {
  palette: "Command palette", newChat: "New chat", settings: "Toggle settings",
  sidebar: "Toggle sidebar", rail: "Toggle session details", files: "Browse files",
  composer: "Focus composer", next: "Next chat", previous: "Previous chat",
  attention: "Next waiting or unread chat", voice: "Open dictation", jobs: "Open jobs and shell", git: "Review Git changes",
  terminal: "Toggle integrated terminal", workers: "Manage subagents",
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
      const stored = JSON.parse(raw || "{}");
      const value = { ...defaults, ...stored };
      // Keep older bindings when a newly added shortcut would collide.
      for (const action of actions) {
        if (action in stored || !actions.some(other => other !== action && value[action] === value[other])) continue;
        const free = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map(key => "Shift+" + key).find(key => !reserved.has(key) && !Object.values(value).includes(key));
        if (free) value[action] = free;
      }
      if (actions.every(action => typeof value[action] === "string" && /^(Shift\+)?[A-Z,`]$/.test(value[action]) &&
        !reserved.has(value[action])) && new Set(actions.map(action => value[action])).size === actions.length)
        return value as typeof defaults;
    } catch { /* use the shipped defaults */ }
    return defaults;
  }, [raw]);
}

export function ShortcutSettings() {
  const bindings = useBindings();
  const [record, setRecord] = useState<Action>();
  const [restore, setRestore] = useState<typeof defaults>();
  function exportBindings() {
    // Limit backups to known keybindings. Never serialize arbitrary application storage.
    const keys = Object.fromEntries(actions.map(action => [action, bindings[action]]));
    const blob = new Blob([JSON.stringify({ version: 1, shortcuts: keys }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "oh-my-gui-shortcuts.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  async function importBindings(file: File) {
    setError("");
    setRestore(undefined);
    try {
      if (file.size > 16384) throw Error();
      const backup = JSON.parse(await file.text());
      // Older exports predate the integrated terminal and subagents.
      if (backup?.shortcuts && typeof backup.shortcuts === "object") {
        for (const added of ["terminal", "workers"] as const) {
          if (added in backup.shortcuts) continue;
          const values = Object.values(backup.shortcuts);
          backup.shortcuts[added] = [defaults[added], ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map(k => "Shift+" + k)]
            .find(k => !reserved.has(k) && !values.includes(k));
        }
      }
      if (backup?.version !== 1 || !backup.shortcuts || !actions.every(action => {
        const key = backup.shortcuts[action];
        return typeof key === "string" && /^(Shift\+)?[A-Z,`]$/.test(key) && !reserved.has(key);
      })) throw Error();
      const keys = Object.fromEntries(actions.map(action => [action, backup.shortcuts[action]])) as typeof defaults;
      if (new Set(Object.values(keys)).size !== actions.length) throw Error();
      setRestore(keys);
    } catch { setError(tr("Choose a valid Oh My GUI shortcuts backup with no conflicting keys.")); }
  }
  const [error, setError] = useState("");
  function save(next: typeof defaults) {
    try { localStorage.setItem(storage, JSON.stringify(next)); }
    catch { setError(tr("Unable to save shortcuts on this device.")); return; }
    setRestore(undefined);
    window.dispatchEvent(new Event(change));
    setRecord(undefined);
    setError("");
  }
  return <section className="settings-card grid gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="settings-heading-title">{tr("Keyboard shortcuts")}</h3>
      <div className="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" onClick={exportBindings}>{tr("Export shortcuts")}</Button>
        <Button variant="ghost" size="sm" asChild><label className="cursor-pointer focus-within:ring-2">{tr("Import shortcuts")}
          <input className="sr-only" type="file" accept=".json,application/json" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importBindings(file);
          }}/>
        </label></Button>
        <Button variant="ghost" size="sm" onClick={() => save(defaults)}>{tr("Reset shortcuts")}</Button>
      </div>
    </div>
    <p className="text-sm text-muted-foreground">{tr("Choose a shortcut and press a new combination. Escape cancels.")}</p>
    {restore && <div className="rounded-xl bg-secondary p-3 text-sm">
      <p>{tr("Replace your current shortcuts with these bindings?")}</p>
      {actions.filter(action => restore[action] !== bindings[action]).map(action => <div key={action} className="flex justify-between gap-2">
        <span>{tr(labels[action])}</span><kbd>{prefix + restore[action]}</kbd>
      </div>)}
      <div className="mt-2 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => setRestore(undefined)}>{tr("Cancel")}</Button>
        <Button size="sm" onClick={() => save(restore)}>{tr("Restore shortcuts")}</Button>
      </div>
    </div>}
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
          if (!/^(Shift\+)?[A-Z,`]$/.test(key) || reserved.has(key)) return setError(tr("Choose an available shortcut with") + " " + prefix + tr("a letter"));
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
  onTerminal: (owner: TerminalOwner) => void;
  onPlan?: () => void;
  planning: boolean;
  onSettings: (id: string) => void;
  projects: Project[];
  sessions: Session[];
  onSession: (session: Session, match?: { stamp: number; query: string }) => void;
  onProject: (path: string) => void;
};

export function WorkspaceCommands(props: Props) {
  const opener = useRef<HTMLElement | null>(null);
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
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSearch("");
    setOpen(true);
  }
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (open || event.defaultPrevented || event.repeat || document.documentElement.dataset.desktopSetup === "true" ||
      (event.target as HTMLElement)?.closest?.('[role="dialog"], [role="alertdialog"], .monaco-editor, .cm-editor')) return;
    const key = chord(event);
    const action = actions.find(name => bindings[name] === key);
    if (!action) return;
    if (action !== "terminal" && (event.target as HTMLElement)?.closest?.(".xterm")) return;
    const run = action === "palette" ? launch : props.shortcuts[action];
    if (run) { event.preventDefault(); run(); }
  });
  useEffect(() => {
    const handle = (event: KeyboardEvent) => keydown(event);
    window.addEventListener("keydown", handle);
    window.addEventListener(show, launch);
    return () => { window.removeEventListener("keydown", handle); window.removeEventListener(show, launch); };
  }, []);
  const [owners, setOwners] = useState<TerminalOwner[]>([]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void api<{ owners: TerminalOwner[] }>("/api/terminal", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setOwners(data.owners); })
      .catch(() => { if (!controller.signal.aborted) setOwners([]); });
    return () => { controller.abort(); setOwners([]); };
  }, [open]);
  if (!open) return null;
  const choose = (run: () => void) => () => { opener.current = null; setOpen(false); run(); };
  const query = search.trim().toLowerCase();
  const matches = (title: string) => query.split(/\s+/).every(word => title.toLowerCase().includes(word));
  const planLabel = tr(props.planning ? "Exit plan mode" : "Start plan mode");
  return <Dialog open onOpenChange={setOpen}>
    <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-xl" onCloseAutoFocus={event => {
      event.preventDefault();
      const target = opener.current;
      opener.current = null;
      if (target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true });
    }}>
      <DialogTitle className="sr-only">{tr("Command palette")}</DialogTitle>
      <DialogDescription className="sr-only">{tr("Search actions, chats, projects and settings.")}</DialogDescription>
      <Command shouldFilter={false}>
        <CommandInput value={search} onValueChange={setSearch} className="pr-10" placeholder={tr("Find an action, chat, project or setting…")}/>
        <CommandList className="max-h-[min(60dvh,28rem)]">
          <CommandEmpty>{tr("No results")}</CommandEmpty>
          {!!owners.length && <CommandGroup heading={tr("Running terminals")}>
            {owners.filter(owner => matches([tr("Terminal"), owner.name, owner.cwd].join(" "))).map(owner =>
              <CommandItem key={owner.key} value={"terminal-" + owner.key} onSelect={choose(() => props.onTerminal(owner))}>
                <SquareTerminal/><span className="truncate">{owner.name || owner.cwd}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{owner.count} · {tr("Open terminal")}</span>
              </CommandItem>)}
          </CommandGroup>}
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
