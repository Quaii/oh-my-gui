import { tr } from "@/lib/language";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { blockText } from "../lib/store";
import type { groupedTranscript } from "../lib/transcript";
import { Button } from "./ui/button";

// Search the source messages, including turns whose content is off screen.
export function FindInChat({ rows, target }: { target?: {stamp:number;query:string}; rows: ReturnType<typeof groupedTranscript> }) {
  const [query, setQuery] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => {
    const term = query?.trim().toLowerCase();
    if (!term) return [];
    return rows.filter(({message}) => (message.turnMessages ?? [message]).some((item: any) =>
      [blockText(item.content), item.text, item.summary].some(value =>
        typeof value === "string" && value.toLowerCase().includes(term))));
  }, [rows, query]);
  useEffect(() => {
    if (!target) return;
    setQuery(target.query);
    const all = rows.filter(({message}) => (message.turnMessages ?? [message]).some((item:any) =>
      [blockText(item.content), item.text, item.summary].some(value => typeof value === "string" && value.toLowerCase().includes(target.query))));
    setCursor(Math.max(0, all.findIndex(({message}) => (message.turnMessages ?? [message]).some((item:any) => item.timestamp === target.stamp))));
  }, [target]);
  const current = matches.length ? cursor % matches.length : 0;
  useEffect(() => {
    const open = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f" || event.defaultPrevented ||
          document.querySelector('[role="dialog"]') || (event.target as Element)?.closest?.(".file-workspace")) return;
      event.preventDefault();
      setQuery(previous => previous ?? "");
      input.current?.select();
    };
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, []);
  useEffect(() => {
    const match = matches[current];
    if (!match) return;
    const node = document.getElementById(`msg-${match.index}`);
    if (!node) return;
    node.classList.add("transcript-match");
    node.scrollIntoView({ block: "center", behavior: "instant" });
    return () => node.classList.remove("transcript-match");
  }, [matches, current]);
  if (query === null) return null;
  const move = (offset: number) => setCursor((current + offset + matches.length) % (matches.length || 1));
  return <div role="search" onKeyDown={event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    setQuery(null);
  }} className="chat-find workspace-floating-surface absolute z-30 flex items-center gap-1 p-1 shadow-lg">
    <input autoFocus ref={input} value={query} placeholder={tr("Find in chat")} aria-label={tr("Find in chat")}
      className="min-w-0 bg-transparent px-2 text-sm outline-none"
      onChange={event => { setCursor(0); setQuery(event.target.value); }}
      onKeyDown={event => {
        if (event.key === "Enter") move(event.shiftKey ? -1 : 1);
      }}/>
    <span aria-live="polite" className="whitespace-nowrap text-xs text-muted-foreground">{matches.length ? `${current+1} / ${matches.length}` : query?.trim() ? tr("No matches") : tr("Type to find")}</span>
    <Button size="icon-xs" variant="ghost" aria-label={tr("Previous match")} disabled={!matches.length} onClick={() => move(-1)}><ChevronUp/></Button>
    <Button size="icon-xs" variant="ghost" aria-label={tr("Next match")} disabled={!matches.length} onClick={() => move(1)}><ChevronDown/></Button>
    <Button size="icon-xs" variant="ghost" aria-label={tr("Close search")} onClick={() => setQuery(null)}><X/></Button>
  </div>;
}

