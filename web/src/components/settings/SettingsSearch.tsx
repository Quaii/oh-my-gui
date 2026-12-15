import { useEffect, type RefObject } from "react";
import { ChevronRight } from "lucide-react";
import { tr } from "@/lib/language";
import { isDesktopHost } from "@/lib/desktop";
import type { Setting } from "@/lib/settings";
import { SETTINGS_GROUPS, type SettingsPanelId } from "./SettingsNavigation";
import { ConfigList, matchesQuery, type ConfigListProps } from "./ConfigList";
import { Empty } from "./Controls";

type Topic = [title: string, aliases: string];
type Destination = { panel: SettingsPanelId; title?: string };

// Index the controls that live outside Pi's settings schema. Searching must
// never mount other panels, connect to a provider, or index account values.
const topics: Partial<Record<SettingsPanelId, Topic[]>> = {
  appearance: [
    ["Workspace theme", "colour color scheme dark light graphite carbon ash ink paper linen frost sage"],
    ["Background", "shader effect animate opacity blur tint image motion main panel wallpaper"],
    ["Sidebar theme", "palette floating panel frosted acrylic blur strength opacity color"],
    ["Workspace icons", "lucide phosphor heroicons bootstrap remix tabler"],
    ["Editor icons", "file explorer icon theme"],
    ["Colors", "customize accent contrast dividers messages replies code blocks"],
    ["Typography", "font heading code chat text size line height"],
    ["Background image", "upload choose remove custom wallpaper"],
    ["Customize this theme", "import export reset advanced"],
  ],
  notifications: [
    ["Interface language", "locale translation display"],
    ["Surfaces & layout", "scale zoom corner radius shadow frosted menus translucent cards glass"],
    ["Keyboard shortcuts", "hotkeys bindings keys command palette reset export import backup restore"],
    ["Desktop notifications", "alerts sound notify approval questions agent activity finished completion tray quiet hours"],
  ],
  usage: [["Usage over time", "activity tokens requests prices model costs API billing charts"]],
  skills: [["Advanced skill discovery", "rescan directory paths loaded disable show hide command menu"]],
  "context-files": [["Prompts & rules", "AGENTS.md instructions system prompt templates project user files"]],
  extensions: [
    ["Marketplace", "npm extensions plugins packages discover install downloads"],
    ["Installed packages", "configure update remove reload extensions settings"],
  ],
  mcp: [["MCP servers", "connection import discover project user json live state tools"]],
  models: [["Models", "chat picker visibility hide filter"], ["Project defaults", "starting model new chats folder"], ["Follow-up suggestions", "role smol model thinking"]],
  providers: [
    ["Provider accounts", "sign in login oauth API key codex anthropic openai chatgpt"],
    ["Custom API providers", "add provider authentication endpoint base url protocol model catalog ollama"],
  ],
  routing: [["Routing", "classifier model routes classification prompt"]],
  presets: [["Pi presets", "bundled packages recommended approvals permission delegation history"]],
  interaction: [["While Pi is working", "queue steer send message"], ["Messages & retries", "steering behavior follow up retry trust"]],
  tools: [["Built-in tools", "read write bash edit grep find ls default tools"]],
  commands: [["Commands", "slash menu visibility essentials hide overrides aliases"]],
  context: [["Conversation history", "compaction summaries branch context window"]],
  shell: [["Package and CLI commands", "npm install update shell prefix"]],
  runtime: [
    ["Release idle sessions", "hibernation memory timeout free idle inactive sessions"],
    ["Runtime diagnostics", "diagnostics storage repair runtime pi sdk version logs"],
    ["Network & connections", "transport proxy timeout"],
    ["Launch configuration", "flags arguments overrides startup"],
  ],
  updates: [["Updates & changelog", "releases version downloads"]],
  about: [["Getting started", "onboarding open setup welcome"], ["Credits", "licenses libraries"]],
  native: [["Runtime maintenance", "terminal cli pi native commands"]],
  all: [["Compare active settings", "global defaults session project"], ["All settings", "modified explicit overrides"]],
  config: [["settings.json", "raw config editor form file"]],
  capabilities: [["Runtime capabilities", "extension compatibility sdk support limitations"]],
};

const normalize = (value: string) => value.toLocaleLowerCase().replace(/[-_./]+/g, " ");

function findDestinations(query: string) {
  const tokens = normalize(query).trim().split(/\s+/).filter(Boolean);
  return SETTINGS_GROUPS.flatMap(group => group.items.flatMap(item => {
    const matches = (words: string) => tokens.length && tokens.every(token => normalize(words).includes(token));
    const page = [group.section, tr(group.section), item.label, tr(item.label)].join(" ");
    const sections = (topics[item.id] ?? []).filter(([title, aliases]) => {
      if (!isDesktopHost() && ["Desktop notifications", "Getting started"].includes(title)) return false;
      return matches([page, title, tr(title), aliases].join(" "));
    });
    if (!matches(page) && !sections.length) return [];
    return [{ ...item, group: group.section, title: matches(page) ? undefined : sections[0]?.[0] }];
  }));
}

export function SettingsSearch({ settings, query, clearSearch, onSelect, onSave, onReset }: ConfigListProps & {
  query: string;
  onSelect: (destination: Destination) => void;
}) {
  const pages = findDestinations(query);
  const fields: Setting[] = settings.filter(s => matchesQuery(s, query));
  if (!pages.length && !fields.length) return <Empty search title={tr("No matching settings")}
    action={clearSearch && { label: "Clear search", onClick: clearSearch }}>{tr("Try a shorter name or a single keyword.")}</Empty>;
  return <div className="settings-stack">
    {pages.length > 0 && <div className="settings-card settings-card-list">
      {pages.map(({ id, icon: Icon, label, title, group }) => <button key={id} type="button"
        onClick={() => onSelect({ panel: id, title })}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left text-sm hover:bg-secondary focus-visible:bg-secondary">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{tr(title || label)}</span>
          <span className="text-xs text-muted-foreground">{tr(group)}{title && title !== label && " / " + tr(label)}</span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" />
      </button>)}
    </div>}
    {fields.length > 0 && <>
      <p className="setting-description">{tr("These controls edit global defaults. Trusted projects and session overrides can take precedence.")}</p>
      <ConfigList settings={fields} onSave={onSave} onReset={onReset} expandAdvanced />
    </>}
  </div>;
}

// Lazy panels may not be present on the navigation frame. Stop observing as
// soon as the heading is available, or if the user moves somewhere else.
export function useSettingsDestination(
  viewport: RefObject<HTMLDivElement | null>, title?: string,
) {
  useEffect(() => {
    const root = viewport.current;
    if (!root || !title) return;
    const reveal = () => {
      const match = Array.from(root.querySelectorAll<HTMLElement>("h1,h2,h3,summary,label,.setting-label,.appearance-option p,button"))
        .find(node => !node.closest('[aria-hidden="true"],[inert],[hidden]') && node.textContent?.trim() === tr(title));
      if (!match) return false;
      for (let parent = match.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      if (!match.hasAttribute("tabindex") && !match.matches("summary,button")) match.tabIndex = -1;
      match.focus({ preventScroll: true });
      match.scrollIntoView({ block: "center", behavior: "instant" });
      return true;
    };
    if (reveal()) return;
    const observer = new MutationObserver(() => { if (reveal()) observer.disconnect(); });
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert"] });
    const timer = window.setTimeout(() => observer.disconnect(), 5000);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [viewport, title]);
}
