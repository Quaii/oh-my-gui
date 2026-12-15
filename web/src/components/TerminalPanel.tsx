import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Columns2, Copy, MessageSquarePlus, Plus, Search, SquareTerminal, Type, X } from "lucide-react";
import { toast } from "sonner";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { connectTerminal, requestTerminal, type Session, type TerminalAppearance } from "./terminal-client";
import type { TerminalShell, TerminalSnapshot } from "../../../shared/terminal";
import "@xterm/xterm/css/xterm.css";

type Props = Session & { onClose: () => void };
const names = { bash: "Bash", powershell: "PowerShell" };
const appearanceKey = "ompfe.terminal-appearance";
const recoveryKey = "ompfe.terminal-recovery";
const durations = [5, 15, 30, 60];
function readRecovery() {
  try {
    const saved = JSON.parse(localStorage.getItem(recoveryKey) ?? "{}");
    return { minutes: durations.find(n => n === saved.minutes) ?? 5, auto: saved.auto === true };
  } catch { return { minutes: 5, auto: false }; }
}
const families = ["", "Cascadia Mono", "Consolas", "Menlo", "DejaVu Sans Mono"];
const defaults: TerminalAppearance = { family: "", bell: false, fontSize: 13, cursorStyle: "bar", cursorBlink: true };
function readAppearance(): TerminalAppearance {
  try {
    const value = JSON.parse(localStorage.getItem(appearanceKey) ?? "null");
    if (Number.isInteger(value?.fontSize) && value.fontSize >= 10 && value.fontSize <= 24 &&
      ["bar", "block", "underline"].includes(value.cursorStyle) && typeof value.cursorBlink === "boolean") {
      return { family: families.includes(value.family) ? value.family : "", bell: value.bell === true, fontSize: value.fontSize, cursorStyle: value.cursorStyle, cursorBlink: value.cursorBlink };
    }
  } catch { /* Use defaults if storage is unavailable. */ }
  return defaults;
}

function Action({ label, children, onClick, disabled }: {
  label: string; children: ReactNode; onClick: () => void; disabled?: boolean;
}) {
  return <Tooltip>
    <TooltipTrigger asChild>
      <Button type="button" size="icon-sm" variant="ghost" aria-label={label} disabled={disabled} onClick={onClick}>{children}</Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>;
}

async function copyText(text: string) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast.success(tr("Selection copied"));
  } catch {
    toast.error(tr("Could not copy the selection."));
  }
}

export function TerminalPanel(props: Props) {
  // A chat switch invalidates all pending requests, search text and scrollback.
  return <SessionTerminals key={JSON.stringify([props.chatKey, props.sessionId])} {...props} />;
}

function SessionTerminals({ chatKey, sessionId, onClose }: Props) {
  const [inventory, setInventory] = useState<Pick<TerminalSnapshot, "shells" | "terminals" | "recoverable" | "recoveryUnavailable">>();
  const [selectedId, setSelectedId] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState(false);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [missing, setMissing] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const activeButton = useRef<HTMLButtonElement>(null);
  const [appearance, setAppearance] = useState(readAppearance);
  const [recovery, setRecovery] = useState(readRecovery);
  function saveRecovery(next: ReturnType<typeof readRecovery>) {
    try {
      localStorage.setItem(recoveryKey, JSON.stringify(next));
      setRecovery(next);
    } catch { toast.error(tr("Could not save terminal recovery settings.")); }
  }
  const [pair, setPair] = useState<string[]>([]);
  const hosts = useRef(new Map<string, HTMLDivElement>());
  const connections = useRef(new Map<string, ReturnType<typeof connectTerminal>>());
  const client = useRef<ReturnType<typeof connectTerminal> | null>(null);
  const pending = useRef<AbortController | null>(null);
  const tabs = inventory?.terminals ?? [];
  const shells = inventory?.shells ?? [];
  const profiles = inventory?.recoverable ?? [];
  const visible = pair.filter(id => tabs.some(tab => tab.id === id));
  const active = tabs.find(tab => tab.id === selectedId) ?? tabs.find(tab => visible.includes(tab.id)) ?? tabs.at(-1);
  const panes = active && visible.length === 2 && visible.includes(active.id) ? visible : active ? [active.id] : [];
  function choose(id: string, split = false) {
    if (split && active) setPair([active.id, id]);
    else if (!panes.includes(id)) setPair(panes.map(item => item === active?.id ? id : item));
    setSelectedId(id);
  }
  function customize(patch: Partial<TerminalAppearance>) {
    const next = { ...appearance, ...patch };
    setAppearance(next);
    try { localStorage.setItem(appearanceKey, JSON.stringify(next)); }
    catch { toast.error(tr("Could not save terminal appearance.")); }
  }
  const exited = active?.ended !== undefined;
  const session = { chatKey, sessionId };

  async function change(action: "list" | "restore" | "forget" | "open" | "close", shell?: TerminalShell, profile?: string, split = false, remote?: string, piDirectory?: string) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setConfirm(false);
    try {
      let result = await requestTerminal(session, { action, shell, remote, piDirectory, id: action === "close" ? active?.id : profile,
        recoveryMinutes: recovery.minutes }, controller.signal);
      if (action === "list" && recovery.auto && !result.terminals.length) {
        let count = 0;
        // Only attempt an authenticated live attachment. Never launch a new
        // shell automatically, replay input, or discard an expired profile.
        for (const saved of result.recoverable ?? []) {
          if (controller.signal.aborted) return;
          if (!result.shells.includes(saved.shell)) continue;
          try {
            result = await requestTerminal(session, { action: "restore", liveOnly: true, id: saved.id }, controller.signal);
            if (result.reattached) count++;
          } catch { /* Leave unavailable tabs in Recover tabs. */ }
        }
        if (count && !controller.signal.aborted) toast.info(tr("Reconnected terminals") + " · " + count);
      }
      if (controller.signal.aborted) return;
      setInventory(result);
      setDestination(null);
      if (action === "restore") toast.info(tr(result.reattached ? "Reconnected to the running shell." : "Previous shell ended. Opened a fresh shell."));
      if (result.recoveryUnavailable) toast.warning(tr("Couldn’t save terminal recovery information."));
      if ((action === "open" || action === "restore") && result.id) choose(result.id, split);
      if (action === "list") setRevision(value => value + 1);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : tr("Unable to load terminals."));
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    void change("list");
    return () => pending.current?.abort();
  }, []);

  useEffect(() => () => {
    for (const connection of connections.current.values()) connection.dispose();
    connections.current.clear();
    client.current = null;
  }, [revision]);

  useEffect(() => {
    for (const [id, connection] of connections.current) {
      if (panes.includes(id)) continue;
      if (client.current === connection) client.current = null;
      connection.dispose();
      connections.current.delete(id);
    }
    for (const id of panes) {
      if (connections.current.has(id)) continue;
      const connection = connectTerminal(hosts.current.get(id)!, session, tabs.find(tab => tab.id === id)!, {
        onBell: () => toast.info(tr("Terminal bell") + " · " + id.slice(0, 8), { id: "bell-" + id }),
        onCopy: copyText, onFind: openSearch,
        onSelection: selected => { if (client.current === connections.current.get(id)) setSelection(selected); },
        onError: message => { if (!pending.current) setError(message); },
        onSnapshot: ({ terminals, shells, recoverable, recoveryUnavailable }) => {
          if (pending.current) return;
          // Don't render the panel for every chunk of terminal output.
          setInventory(previous => previous?.shells.join() === shells.join() && previous.terminals.length === terminals.length &&
            terminals.every((tab, i) => tab.id === previous.terminals[i].id && tab.ended === previous.terminals[i].ended)
            ? previous : { terminals, shells, recoverable, recoveryUnavailable });
        },
      });
      connections.current.set(id, connection);
    }
    for (const connection of connections.current.values()) connection.setAppearance(appearance);
  }, [panes[0], panes[1], revision, appearance]);

  useEffect(() => {
    client.current?.search.clearDecorations();
    client.current = connections.current.get(active?.id ?? "") ?? null;
    setSelection(client.current?.term.hasSelection() ?? false);
    setFinding(false);
    setQuery("");
    setMissing(false);
    setConfirm(false);
    activeButton.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    client.current?.term.focus();
  }, [active?.id, revision]);

  function attach() {
    const text = client.current?.term.getSelection();
    if (!text || !active) return;
    const event = new CustomEvent("omp:composer-context", { cancelable: true,
      detail: { label: names[active.shell] + " · " + tr("Terminal selection"), text, chatKey },
    });
    if (!window.dispatchEvent(event)) toast.success(tr("Selection added to chat draft"));
    else toast.error(tr("Could not attach the selection. Check your chat draft."));
  }

  function openSearch() {
    setFinding(true);
    searchInput.current?.select();
  }
  function find(value: string, backwards = false, incremental = false) {
    const search = client.current?.search;
    if (!search) return;
    if (!value) {
      search.clearDecorations();
      setMissing(false);
    } else {
      setMissing(!(backwards ? search.findPrevious(value) : search.findNext(value, { incremental })));
    }
  }
  function closeSearch() {
    setFinding(false);
    client.current?.search.clearDecorations();
    client.current?.term.focus();
  }

  const [remoteDir, setRemoteDir] = useState<string | null>(null);
  const [reviewSSH, setReviewSSH] = useState(false);
  const [destination, setDestination] = useState<string | null>(null);
  const atLimit = tabs.length >= 4;
  return <section aria-label={tr("Terminal")} className="workspace-floating-surface flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl text-sm text-foreground"
    onKeyDown={event => {
      if (event.key === "`" && (event.ctrlKey || event.metaKey)) return;
      event.stopPropagation();
      if (event.key === "Escape") {
        if (destination !== null) { setDestination(null); setError(""); }
        else if (confirm) setConfirm(false);
        else if (finding) closeSearch();
      }
    }}>
    <div className="flex min-w-0 shrink-0 items-center gap-1 px-2 py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {!active && <span className="inline-flex items-center gap-2 px-2 font-medium"><SquareTerminal className="size-4"/>{tr("Terminal")}</span>}
        {tabs.map((tab, index) => {
          const selected = tab.id === active?.id;
          const name = tab.remote ? (tab.piDirectory ? "Pi · SSH · " : "SSH · ") + tab.remote : names[tab.shell] + " " + (index + 1);
          return <div key={tab.id} className={"inline-flex shrink-0 items-center rounded-lg " + (selected ? "bg-secondary text-foreground" : "text-muted-foreground")}>
            <Button type="button" variant="ghost" size="sm" ref={selected ? activeButton : undefined} aria-pressed={selected}
              title={tab.remote || tab.cwd} disabled={busy} onClick={() => {
                if (selected) client.current?.term.focus();
                else { choose(tab.id); setError(""); }
              }}>
              <SquareTerminal className="size-3.5"/><span className="max-w-48 truncate">{name}</span>
              {tab.ended !== undefined && <span className="text-xs text-muted-foreground">{tr(tab.disconnected ? "Disconnected" : "Exited")}</span>}
            </Button>
            {selected && <Action label={(exited ? tr("Close") : tr("Stop")) + " " + name} disabled={busy}
              onClick={() => {
                if (exited) void change("close");
                else { setError(""); setConfirm(true); }
              }}><X className="size-3.5"/></Action>}
          </div>;
        })}
      </div>
      {!!profiles.length && <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="sm" variant="secondary" disabled={busy}>
            {tr("Recover tabs")} · {profiles.length}<ChevronDown/>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" className="w-72">
          <p className="px-2 py-2 text-xs leading-relaxed text-muted-foreground">
            {tr("After a runtime crash, reconnect during the recovery window to keep the live shell. After quitting or expiry, manual recovery opens a fresh shell. Commands are never replayed.")}
          </p>
          {profiles.map(item => <div key={item.id} className="flex items-center gap-1">
            <DropdownMenuItem disabled={atLimit || !shells.includes(item.shell)} className="flex-1"
              onSelect={() => void change("restore", undefined, item.id)}>
              <SquareTerminal/>{names[item.shell]}
              <span className="text-xs text-muted-foreground">{new Date(item.started).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}</span>
            </DropdownMenuItem>
            <DropdownMenuItem aria-label={tr("Forget saved tab") + " " + names[item.shell]} title={tr("Forget saved tab")}
              onSelect={() => void change("forget", undefined, item.id)}><X/></DropdownMenuItem>
          </div>)}
          {(atLimit || profiles.some(item => !shells.includes(item.shell))) && <p className="px-2 py-1 text-xs text-muted-foreground">
            {tr(atLimit ? "Close a tab before restoring another." : "Only shells enabled in this chat can be reopened.")}
          </p>}
        </DropdownMenuContent>
      </DropdownMenu>}
      {active && <>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="ghost" className="gap-0 px-1" title={atLimit ? tr("Up to four terminals per chat") : tr("New terminal")}
              aria-label={tr("New terminal")} disabled={atLimit || busy || !shells.length}><Plus/><ChevronDown className="size-3"/></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end">
            {shells.map(shell => <DropdownMenuItem key={shell} onSelect={() => void change("open", shell)}>
              <SquareTerminal/>{names[shell]}
            </DropdownMenuItem>)}
            <DropdownMenuItem onSelect={() => { setRemoteDir(null); setReviewSSH(false); setDestination(""); setFinding(false); setConfirm(false); setError(""); }}>
              <SquareTerminal/>{tr("Connect via SSH")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Action label={tr(panes.length === 2 ? "Show only active pane" : "Split terminal")} disabled={busy || (tabs.length < 2 && (!shells.length || !!active.remote))}
          onClick={() => {
            if (panes.length === 2) { setPair([]); client.current?.term.focus(); return; }
            const other = tabs.find(tab => tab.id !== active.id);
            if (other) choose(other.id, true);
            else void change("open", shells.includes(active.shell) ? active.shell : shells[0], undefined, true);
          }}><Columns2/></Action>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={tr("Terminal appearance")} title={tr("Terminal appearance")}><Type/></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end">
            {families.filter(font => !font || document.fonts.check('13px "' + font + '"')).map(font =>
              <DropdownMenuItem key={font} onSelect={() => customize({ family: font })}>
                {font || tr("Workspace font")}{appearance.family === font && " ✓"}
              </DropdownMenuItem>)}
            <DropdownMenuItem onSelect={() => customize({ bell: !appearance.bell })}>
              {tr("Terminal bell")}{appearance.bell && " ✓"}
            </DropdownMenuItem>
            <p className="px-2 py-1 text-xs text-muted-foreground">{tr("Crash recovery for new shells")}</p>
            {durations.map(minutes => <DropdownMenuItem key={minutes} onSelect={() => saveRecovery({ ...recovery, minutes })}>
              {minutes} min{recovery.minutes === minutes && " ✓"}
            </DropdownMenuItem>)}
            <DropdownMenuItem onSelect={() => saveRecovery({ ...recovery, auto: !recovery.auto })}>
              {tr("Reconnect live shells on open")}{recovery.auto && " ✓"}
            </DropdownMenuItem>
            <p className="px-2 py-1 text-xs text-muted-foreground">{tr("Font size")} · {appearance.fontSize}px</p>
            {[-1, 1].map(delta => <DropdownMenuItem key={delta} disabled={appearance.fontSize === (delta < 0 ? 10 : 24)}
              onSelect={event => { event.preventDefault(); customize({ fontSize: appearance.fontSize + delta }); }}>
              {tr(delta < 0 ? "Smaller text" : "Larger text")}
            </DropdownMenuItem>)}
            <p className="px-2 py-1 text-xs text-muted-foreground">{tr("Cursor")}</p>
            {(["bar", "block", "underline"] as const).map(style => <DropdownMenuItem key={style}
              onSelect={() => customize({ cursorStyle: style })}>
              {tr({bar:"Bar",block:"Block",underline:"Underline"}[style])}{appearance.cursorStyle === style && " ✓"}
            </DropdownMenuItem>)}
            <DropdownMenuItem onSelect={() => customize({ cursorBlink: !appearance.cursorBlink })}>
              {tr("Blink cursor")}{appearance.cursorBlink && " ✓"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => customize(defaults)}>{tr("Reset appearance")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Action label={tr("Find in terminal")} onClick={() => finding ? closeSearch() : openSearch()}><Search/></Action>
        <Action label={tr("Copy selection")} disabled={!selection} onClick={() => void copyText(client.current?.term.getSelection() ?? "")}><Copy/></Action>
        <Action label={tr("Add selection to chat draft")} disabled={!selection} onClick={attach}><MessageSquarePlus/></Action>
      </>}
      <Action label={tr("Hide terminal panel")} onClick={onClose}><X/></Action>
    </div>

    {destination !== null && <form className="mx-3 mb-2 grid min-h-0 overflow-auto gap-1.5 rounded-lg bg-secondary p-2" onSubmit={event => {
      event.preventDefault();
      if (busy || !destination.trim()) return;
      if (remoteDir !== null && !reviewSSH) { setReviewSSH(true); return; }
      void change("open", shells[0], undefined, false, destination.trim(), remoteDir?.trim());
    }}>
      <div className="flex items-center gap-2">
        <Input autoFocus required maxLength={255} aria-label={tr("SSH destination")} className="h-8 min-w-0 flex-1"
          autoComplete="off" spellCheck={false} placeholder={tr("SSH alias or user@host")} disabled={busy}
          value={destination} onChange={event => { setReviewSSH(false); setDestination(event.target.value); }}/>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => { setDestination(null); setError(""); }}>{tr("Cancel")}</Button>
        <Button type="submit" size="xs" disabled={busy || !destination.trim() || remoteDir?.trim() === ""}>{tr(remoteDir === null ? "Connect" : reviewSSH ? "Start remote Pi" : "Review")}</Button>
      </div>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={remoteDir !== null} disabled={busy}
          onChange={event => { setReviewSSH(false); setRemoteDir(event.target.checked ? "" : null); }}/>
        {tr("Start Pi on the remote host")}
      </label>
      {remoteDir !== null && <>
        <Input required maxLength={512} aria-label={tr("Remote project directory")} className="h-8"
          autoComplete="off" spellCheck={false} placeholder="/home/user/project" disabled={busy} value={remoteDir}
          onChange={event => { setReviewSSH(false); setRemoteDir(event.target.value); }}/>
        {reviewSSH && <p className="break-all font-mono text-xs">{destination.trim()} · {remoteDir.trim()} · pi</p>}
        <p className="text-xs">{tr("Requires Pi installed on a trusted POSIX host. The remote CLI uses its own credentials, extensions and permissions. Desktop project restrictions do not apply there.")}</p>
      </>}
      <p className="text-xs text-muted-foreground">{tr("Use a known OpenSSH host. Chat stays local. SSH tabs never reconnect automatically.")}</p>
    </form>}
    {error ? <div role="alert" className="flex min-h-0 shrink-0 items-center justify-between gap-2 px-3 pb-2 text-xs">
      <span className="max-h-12 overflow-y-auto break-words text-destructive">{error}</span>
      <Button size="xs" variant="secondary" disabled={busy} onClick={() => void change("list")}>{tr("Reconnect")}</Button>
    </div> : confirm && active ? <div role="group" className="flex shrink-0 items-center gap-2 px-3 pb-2 text-xs">
      <span className="min-w-0 flex-1">{tr("Stop this shell and its running commands?")}</span>
      <Button size="xs" variant="ghost" onClick={() => setConfirm(false)}>{tr("Cancel")}</Button>
      <Button size="xs" variant="destructive" onClick={() => void change("close")}>{tr("Stop terminal")}</Button>
    </div> : finding && active && <div className="flex shrink-0 items-center gap-1 px-3 pb-2">
      <Input ref={searchInput} className="h-8 flex-1" autoFocus aria-label={tr("Find in terminal")} placeholder={tr("Find in terminal")}
        value={query} onChange={event => { setQuery(event.target.value); find(event.target.value, false, true); }}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); find(query, event.shiftKey); } }}/>
      {missing && <span role="status" className="text-xs text-muted-foreground">{tr("No matches")}</span>}
      <Action label={tr("Previous match")} disabled={!query} onClick={() => find(query, true)}><ArrowUp/></Action>
      <Action label={tr("Next match")} disabled={!query} onClick={() => find(query)}><ArrowDown/></Action>
      <Action label={tr("Close search")} onClick={closeSearch}><X/></Action>
    </div>}

    {active ? <>
      <div className="mx-3 flex min-h-0 flex-1 gap-2">
        {panes.map(id => {
          const tab = tabs.find(item => item.id === id)!;
          return <div key={id} className="flex min-h-0 min-w-0 flex-1 flex-col">
          {panes.length > 1 && <span className="truncate py-0.5 font-mono text-xs text-muted-foreground" title={tab.remote || tab.cwd}>
            {tab.remote ? "SSH · " + tab.remote : tr("Local") + " · " + tab.cwd}
          </span>}
          <div ref={node => { if (node) hosts.current.set(id, node); else hosts.current.delete(id); }}
          onFocusCapture={() => setSelectedId(id)} onPointerDownCapture={() => setSelectedId(id)}
          className={"min-h-0 min-w-0 flex-1 overflow-hidden border-primary font-mono text-foreground [&>.xterm]:h-full " +
            (panes.length === 2 ? "border-t-2 pt-1 " + (active.id === id ? "" : "border-t-muted") : "")}/></div>;
        })}
      </div>
      <div className="flex shrink-0 items-center gap-3 px-3 py-1.5 text-xs text-muted-foreground">
        <span className="flex-1 truncate font-mono" title={active.remote || active.cwd}>{active.remote ? "SSH · " + active.remote + (active.piDirectory ? " · Pi · " + active.piDirectory : "") : active.cwd}</span>
        {exited && <span role="status">{tr(active.disconnected ? "Disconnected" : "Exited")}{active.exitCode !== undefined && " · " + active.exitCode}</span>}
      </div>
    </> : !error && destination === null && <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-auto px-3 pb-3 text-center">
      {busy ? <span role="status">{tr("Loading terminals…")}</span> : shells.length ? <>
        <span className="text-xs text-muted-foreground">{tr("Start a local shell in this chat’s working directory.")}</span>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {shells.map(shell => <Button key={shell} size="sm" variant="secondary" onClick={() => void change("open", shell)}>
            <SquareTerminal/>{names[shell]}
          </Button>)}
          <Button size="sm" variant="secondary" onClick={() => { setRemoteDir(null); setReviewSSH(false); setDestination(""); }}>{tr("Connect via SSH")}</Button>
        </div>
      </> : <>
        <span role="status" className="max-w-lg text-xs text-muted-foreground">
          {tr("Terminals require a trusted project, an enabled built-in shell and a mode that allows changes.")}
        </span>
        <Button size="xs" variant="secondary" onClick={() => void change("list")}>{tr("Check again")}</Button>
      </>}
    </div>}
  </section>;
}
