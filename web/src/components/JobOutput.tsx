import { useEffect, useRef, useState } from "react";
import type { BackgroundJob } from "../../../shared/session-tools";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";

export function JobOutput({ job, attach }: { job: BackgroundJob; attach: (title: string, text: string) => void }) {
  const box = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState("");
  const [size, setSize] = useState(() => Number(localStorage.getItem("ompfe.output.size")) || 12);
  const [wrap, setWrap] = useState(() => localStorage.getItem("ompfe.output.wrap") !== "no");
  const needle = query.trim().toLowerCase();
  const lines = needle ? job.output.split("\n").filter(line => line.toLowerCase().includes(needle)) : [];
  const output = needle ? lines.join("\n") : job.output;
  useEffect(() => {
    if (box.current && !needle && following.current && job.interactive) box.current.scrollTop = box.current.scrollHeight;
  }, [job.interactive, needle, output]);
  return <>
    <div className="my-2 flex flex-wrap items-center gap-2">
      <input type="search" className="min-w-24 flex-1 rounded-lg bg-secondary px-3 py-2 text-xs" placeholder={tr("Filter output lines…")}
        aria-label={tr("Filter output lines")} value={query} onChange={event => { setQuery(event.target.value); setSelection(""); }}/>
      {needle && <span className="text-xs tabular-nums text-muted-foreground">{lines.length} {tr("lines")}</span>}
      <select className="rounded-lg bg-secondary p-2 text-xs" aria-label={tr("Output font size")} value={size} onChange={event => {
        setSize(Number(event.target.value));
        localStorage.setItem("ompfe.output.size", event.target.value);
      }}>{[11,12,13,14,16,18].map(value => <option key={value} value={value}>{value}px</option>)}</select>
      <Button size="sm" variant={wrap ? "secondary" : "ghost"} aria-pressed={wrap} onClick={() => {
        setWrap(!wrap);
        localStorage.setItem("ompfe.output.wrap", wrap ? "no" : "yes");
      }}>{tr("Wrap")}</Button>
    </div>
    <pre ref={box} onScroll={event => {
      const node = event.currentTarget;
      following.current = node.scrollHeight - node.clientHeight - node.scrollTop < 24;
    }} onMouseUp={event => {
      const range = window.getSelection();
      setSelection(range && event.currentTarget.contains(range.anchorNode) && event.currentTarget.contains(range.focusNode) ? range.toString() : "");
    }} style={{ fontSize: size }} className={"max-h-[34dvh] select-text overflow-auto rounded-lg bg-secondary p-3 font-mono " +
      (wrap ? "whitespace-pre-wrap break-all" : "whitespace-pre")}>
      {output || (needle ? tr("No matching lines") : job.ended ? tr("No output") : tr("Waiting for output…"))}
    </pre>
    {output && <div className="mt-2 flex flex-wrap gap-2">
      {selection && <Button size="sm" variant="secondary" onClick={() => attach(job.kind + " · " + tr("Selection"), selection)}>
        {tr("Attach selection")} · {selection.length.toLocaleString()}
      </Button>}
      <Button size="sm" variant="outline" onClick={() => attach(job.kind + " · " + tr("Output"), output)}>
        {needle ? tr("Attach filtered lines") : tr("Add output to chat draft")}
      </Button>
    </div>}
  </>;
}
