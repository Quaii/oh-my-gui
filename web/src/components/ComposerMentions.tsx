import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { CornerDownLeft, FileText, Folder, MessagesSquare, Slash, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { tr } from "@/lib/language";
import { getSessionMeta } from "@/lib/sessionmeta";
import { projectForSession, workspacePath } from "../../../shared/workspace";
import { FileIcon } from "./FileIcon";
import { ComposerSuggestionMenu } from "./ComposerMenu";
import type { ComposerProps } from "./Composer";

export type SessionRef = { path: string; cwd: string; name?: string; id: string; preview?: string };
type Entry = { name: string; directory: boolean };
type Match = { id: string; label: string; kind: "file" | "folder" | "skill" | "chat" | "command"; source?: string; excerpt?: string; detail?: string; hint?: string };
const icons = { command: Slash, file: FileText, folder: Folder, skill: Sparkles, chat: MessagesSquare };

const localCommands: Record<string, string> = {
  settings: "notifications", models: "models", providers: "providers", usage: "usage",
  skills: "skills", marketplace: "extensions", mcp: "mcp", shortcuts: "notifications",
  appearance: "appearance", tools: "tools", routing: "routing",
};
export function localPanel(name: string, registered: ComposerProps["commands"]) {
  if (!Object.hasOwn(localCommands, name) || registered.some(command => command.name === name || command.aliases?.includes(name))) return;
  return localCommands[name];
}

function commandMatches(commands: ComposerProps["commands"], term: string): Match[] {
  const query = term.toLowerCase();
  const matches = new Map<string, Match & { rank: number }>();
  for (const command of commands) {
    if (!command.name || matches.has(command.name)) continue;
    const name = command.name.toLowerCase();
    const alias = command.aliases?.some((value: string) => value.toLowerCase().includes(query));
    let rank = name === query ? 0 : name.startsWith(query) ? 1 : name.includes(query) || alias ? 2 : 3;
    if (rank === 3 && !command.description?.toLowerCase().includes(query)) {
      let i = 0;
      for (const char of name) if (char === query[i]) i++;
      if (i !== query.length) continue;
      rank = 4;
    }
    const source = command.source === "skill" ? tr("Skill") : command.source === "prompt" ? tr("Prompt") : tr("Command");
    matches.set(command.name, { rank, id: "/" + command.name, label: "/" + command.name, kind: "command",
      detail: command.description, hint: command.input?.hint || source });
  }
  for (const name of Object.keys(localCommands)) {
    if (!name.includes(query) || !localPanel(name, commands)) continue;
    matches.set(name, { rank: name === query ? 0 : 2, id: "/" + name, label: "/" + name, kind: "command",
      detail: tr("Open in Settings"), hint: tr("Workspace") });
  }
  return [...matches.values()].sort((a, b) => a.rank - b.rank);
}

export function useComposerSuggestions(
  { chat, cwd, projects, sessions, commands }: ComposerProps, input: RefObject<HTMLTextAreaElement | null>,
  text: string, setText: (text: string) => void, review: (item: { label: string; text: string; source?: string }) => void, editing: boolean,
) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(-1);
  const [active, setActive] = useState("");
  const [listing, setListing] = useState<{ url: string; entries: Entry[]; failed?: boolean }>();
  const slash = !editing && caret === text.length && /^\/[^\s/]*$/.test(text);
  const token = caret >= 0 && !editing && !/\S/.test(text.charAt(caret))
    ? text.slice(0, caret).match(/(?:^|\s)@("[^"\n]*|[^\s"]*)$/)?.[1] : undefined;
  const query = (token ?? "").replace(/^"/, "").replace(/\\/g, "/");
  const directory = query.slice(0, query.lastIndexOf("/") + 1);
  const search = query.slice(directory.length);
  const url = token !== undefined && chat.key && cwd && !query.startsWith("/") && !query.includes(":") && !query.split("/").includes("..")
    ? "/api/files?" + new URLSearchParams({ key: chat.key, mention: "1", path: directory || ".", q: search }) : "";
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { entries } = await api<{ entries: Entry[] }>(url, { signal: controller.signal });
        if (!controller.signal.aborted) setListing({ url, entries });
      } catch {
        if (!controller.signal.aborted) setListing({ url, entries: [], failed: true });
      }
    }, 140);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [url]);

  const options = useMemo(() => {
    if (slash) return commandMatches(commands, text.slice(1));
    const matches: Match[] = [];
    if (token === undefined) return matches;
    if (url && listing?.url === url) {
      for (const entry of listing.entries) {
        const label = directory + entry.name;
        matches.push({ kind: entry.directory ? "folder" : "file", label, id: "file:" + label,
          detail: label.includes("/") ? label.slice(0, label.lastIndexOf("/")) : undefined });
      }
    }
    // Command arguments can include paths, but never append a separate chat excerpt.
    if (text.startsWith("/") || directory) return matches;
    const term = query.toLowerCase();
    for (const command of commands.filter(c => c.name?.startsWith("skill:") && c.name.toLowerCase().includes(term)).slice(0, 5)) {
      matches.push({ kind: "skill", label: command.name.slice(6), id: command.name });
    }
    if (!cwd || !term) return matches;
    const root = projectForSession({ cwd }, projects);
    let count = 0;
    for (const session of sessions) {
      if (!session.cwd || session.id === chat.state?.sessionId || session.path === chat.state?.sessionFile) continue;
      const label = session.name || session.preview || "";
      if (!label.toLowerCase().includes(term)) continue;
      if (root ? projectForSession(session, projects) !== root : workspacePath(session.cwd) !== workspacePath(cwd)) continue;
      const meta = getSessionMeta(session.path);
      if (meta.archived || (meta.projectId !== undefined && meta.projectId !== (root?.id ?? null))) continue;
      matches.push({ kind: "chat", label: label.slice(0, 90), id: "chat:" + session.id, source: session.path, excerpt: (session.preview || label).slice(0, 240) });
      if (++count === 12) break;
    }
    return matches;
  }, [slash, text, listing, token, url, directory, query, commands, sessions, cwd, projects, chat.state?.sessionId, chat.state?.sessionFile]);

  const selected = options.find(item => item.id === active) ?? options[0];
  const waiting = !!url && listing?.url !== url;
  const open = token !== undefined || (slash && options.length > 0);
  const index = selected ? options.indexOf(selected) : -1;
  useLayoutEffect(() => {
    const node = list.current;
    const item = node?.children[index] as HTMLElement | undefined;
    if (!item || !node) return;
    if (item.offsetTop < node.scrollTop) node.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > node.scrollTop + node.clientHeight) {
      node.scrollTop = item.offsetTop + item.offsetHeight - node.clientHeight;
    }
  }, [index, selected?.id, open]);

  function close() { setCaret(-1); setActive(""); }
  function track(event: React.SyntheticEvent<HTMLTextAreaElement>) {
    const field = event.currentTarget;
    setCaret(field.selectionStart === field.selectionEnd ? field.selectionStart : -1);
    setActive("");
  }
  function choose(item: Match) {
    if (item.kind === "command") {
      setText(item.label + " ");
      close();
      input.current?.focus();
      return;
    }
    if (token === undefined) return;
    const start = caret - token.length - 1;
    const before = text.slice(0, start);
    const after = text.slice(caret);
    const folder = item.kind === "folder";
    const quote = /\s/.test(item.label) ? '"' : "";
    let insertion: string;
    if (item.kind === "chat") {
      review({ label: tr("Chat excerpt") + " · " + item.label, source: item.source, text: item.excerpt ?? "" });
      insertion = "";
    } else if (item.kind === "skill") {
      insertion = start === 0 ? "/" + item.id + " " : tr("Use the skill") + " " + item.label + " ";
    } else {
      insertion = "@" + quote + item.label + (folder ? "/" : quote + " ");
    }
    const position = start + insertion.length;
    setText(before + insertion + after);
    setActive("");
    setCaret(folder ? position : -1);
    if (item.kind !== "chat") requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(position, position);
    });
  }

  return {
    close,
    inputProps: {
      onSelect: track, onFocus: track, onInput: track, onBlur: close,
      "aria-autocomplete": "list" as const,
      "aria-controls": open ? id : undefined,
      "aria-activedescendant": open && selected ? id + "-" + index : undefined,
    },
    onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
      if (!open || event.shiftKey || event.nativeEvent.isComposing) return false;
      if (event.key === "Escape") close();
      else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && selected) {
        const delta = event.key === "ArrowDown" ? 1 : -1;
        setActive(options[(index + delta + options.length) % options.length].id);
      } else if (event.key === "Enter" || event.key === "Tab") {
        if (selected && (!waiting || selected.id === active)) choose(selected);
        else if (!waiting) return false;
      } else return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
    menu: open && <ComposerSuggestionMenu title={tr(slash ? "Commands" : "Add context")} close={close}>
      <div className="composer-menu-heading text-muted-foreground" role="status">
        <span className="min-w-0 flex-1 truncate">{slash ? tr("Commands") : waiting ? tr("Looking up files…") :
          options.length ? tr("Add context") : listing?.failed && listing.url === url ? tr("Couldn’t load files") : tr("No matching references")}</span>
        {selected && <span className="text-xs font-normal tabular-nums">{index + 1} / {options.length}</span>}
      </div>
      <div role="listbox" id={id} ref={list} aria-label={tr(slash ? "Commands" : "Add context")}
        aria-busy={waiting} className="relative min-h-0 overflow-y-auto overscroll-contain">
        {options.map((item, i) => {
          const Icon = icons[item.kind];
          const file = item.kind === "file" || item.kind === "folder";
          const hint = item.hint || (item.kind === "chat" ? tr("Review excerpt") :
            item.kind === "folder" ? tr("Open folder") : item.kind === "skill" ? tr("Skill") : tr("File path"));
          return <div key={item.id} id={id + "-" + i} role="option" aria-selected={i === index}
            className="composer-suggestion" title={item.label}
            onMouseMove={() => { if (index !== i) setActive(item.id); }} onClick={() => choose(item)}>
            {item.kind === "file" ? <FileIcon path={item.label} /> : <Icon className="size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{file ? item.label.split("/").at(-1) : item.label}</span>
              {item.detail && <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>}
            </span>
            <span className="max-w-[30%] truncate text-xs text-muted-foreground">{hint}</span>
            <CornerDownLeft aria-hidden className={"size-3.5 shrink-0 " + (i === index ? "" : "invisible")} />
          </div>;
        })}
      </div>
    </ComposerSuggestionMenu>,
  };
}
