import { tr } from "@/lib/language";
import { Empty } from "../ui/feedback";
import {SettingsFilter} from "./SettingsHeading";
import {useEffect} from "react";
import { useMemo, useState, useSyncExternalStore } from "react";
import type { Setting } from "../../lib/settings";
import { getPalettePrefs, setPalettePrefs, subscribePalette, isInChatPalette } from "../../lib/settings";
import { Button } from "@/components/ui/button";
import { RefreshCw, RotateCcw } from "lucide-react";
import { SlidingTabs } from "@/components/ui/sliding-tabs";
import { Group, Toggle } from "./Controls";
import { ConfigList } from "./ConfigList";

export function CommandsPanel({
  commands,chatKey,refreshCommands,
  settings,
  onSave,
  onReset,
  onRun,
}: {
  commands: any[]; chatKey:string|null; refreshCommands:()=>void;
  settings: Setting[];
  onSave: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
  onRun: (name: string) => void;
}) {
  useEffect(()=>{if(chatKey)refreshCommands();},[chatKey,refreshCommands]);
  const prefs = useSyncExternalStore(subscribePalette, getPalettePrefs, getPalettePrefs);
  const [q, setQ] = useState("");

  const sorted = useMemo(() => [...commands].sort((a, b) => a.name.localeCompare(b.name)), [commands]);
  const filtered = sorted.filter(c => !q || `/${c.name} ${c.description ?? ""} ${c.source ?? ""} ${c.aliases?.join(" ") ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const inChat = filtered.filter((c) => isInChatPalette(c.name, prefs));
  const onlySettings = filtered.filter((c) => !isInChatPalette(c.name, prefs));

  const toggle = (name: string) => {
    setPalettePrefs({ overrides: { ...prefs.overrides, [name]: !isInChatPalette(name, prefs) } });
  };

  const sourceKeys = settings.filter((s) => s.key.startsWith("commands.") || s.key === "enableSkillCommands");

  const row = (c: any, on: boolean) => (
    <div key={c.name + ":" + c.source} className="flex items-center gap-[var(--space-content)] border-b border-border py-[var(--space-row)] last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="break-all font-mono text-sm font-medium text-foreground">/{c.shortName ?? c.name}</span>
          {c.source && <span className="text-xs text-muted-foreground">{tr(c.source)}</span>}
          {!!c.aliases?.length && <span className="break-words font-mono text-xs text-muted-foreground">{c.aliases.map((a: string) => "/" + a).join(" ")}</span>}
          {!!c.subcommands?.length && <span className="text-xs text-muted-foreground">{c.subcommands.length} {tr("subcommands")}</span>}
        </div>
        {c.description && <p className="mt-1 break-words text-xs text-muted-foreground">{c.description}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <Toggle value={on} onChange={() => toggle(c.name)} label={`Show /${c.shortName ?? c.name} in the composer’s slash menu`} />
        <Button variant="outline" size="sm" onClick={() => onRun(c.shortName ?? c.name)} aria-label={`Run /${c.shortName ?? c.name} in chat`}>{tr("Run")}</Button>
      </div>
    </div>
  );

  return (
    <div className="settings-stack">
      <div className="settings-toolbar flex flex-wrap items-center gap-2">
        <SettingsFilter
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr("Filter commands…")}
          aria-label={tr("Filter commands")}
          
        />
        <SlidingTabs controls="command-visibility" label={tr("Default command visibility")} value={prefs.mode}
          tabs={[{id:"curated",label:"Essentials"},{id:"all",label:"All commands"}]}
          onChange={mode=>setPalettePrefs({mode:mode==="all"?"all":"curated"})}/>
        <Button size="icon" title={tr("Reload commands")} aria-label={tr("Reload commands")} disabled={!chatKey} onClick={refreshCommands}><RefreshCw/></Button>
        <Button variant="secondary" title={tr("Restore visibility defaults")} disabled={!Object.keys(prefs.overrides).length} onClick={() => setPalettePrefs({ overrides: {} })}><RotateCcw/>{tr("Reset overrides")}</Button>
      </div>

      <div id="command-visibility" role="tabpanel" className="settings-stack">
      <p className="settings-status text-xs">{chatKey?tr("This session provides extension commands, prompts and skills. Hiding a command only changes the menu on this device. Built-in Pi actions live in session controls or the Pi CLI."):tr("Open a conversation to load its commands.")}</p>

      {filtered.length === 0 ? (q.trim()
        ? <Empty search title={tr("No matching commands")} action={{label:"Clear search",onClick:()=>setQ("")}}>{tr("Try another command name or keyword.")}</Empty>
        : <Empty title={tr("No commands available")} action={chatKey ? {label:"Reload commands", onClick:refreshCommands} : undefined}>
            {chatKey ? tr("Pi hasn’t returned any commands for this conversation.") : tr("Open a conversation to see its slash commands.")}
          </Empty>
      ) : <>
        {inChat.length > 0 && <Group title={"In slash menu · "+inChat.length}>{inChat.map(c => row(c,true))}</Group>}
        {onlySettings.length > 0 && <Group title={"Settings only · "+onlySettings.length}>{onlySettings.map(c => row(c,false))}</Group>}
      </>}
      </div>
      {sourceKeys.length>0 && <details>
        <summary className="cursor-pointer text-sm font-medium">{tr("Command source settings")}</summary>
        <div className="mt-[var(--space-content)]">
          <ConfigList settings={sourceKeys} onSave={onSave} onReset={onReset} />
        </div>
      </details>}
    </div>
  );
}
