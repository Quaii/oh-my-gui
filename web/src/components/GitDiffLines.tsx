import { useMemo } from "react";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";

type Props = {
  lines: string[];
  limit: number;
  line?: number;
  comments: Record<number, string>;
  busy: boolean;
  split: boolean;
  wrap: boolean;
  select: (line: number) => void;
  actions: Map<number, string>;
  apply: (line: number, file: string) => void;
  actionLabel: string;
};

// Keep original indices across layout switches, since review notes and hunk actions
// refer to the unmodified Git output. Never pair a change across hunk boundaries.
function pairLines(lines: string[], limit: number, split: boolean) {
  const rows: { left?: number; right?: number; full?: number }[] = [];
  let inHunk = false;
  const end = Math.min(lines.length, limit);
  for (let i = 0; i < end;) {
    const text = lines[i];
    if (text.startsWith("diff --git ")) inHunk = false;
    if (text.startsWith("@@ ")) inHunk = true;
    if (split && inHunk && /^[+-]/.test(text)) {
      const before = i;
      while (i < end && lines[i].startsWith("-")) i++;
      const after = i;
      while (i < end && lines[i].startsWith("+")) i++;
      for (let n = 0; n < Math.max(after - before, i - after); n++) {
        rows.push({ left: before + n < after ? before + n : undefined, right: after + n < i ? after + n : undefined });
      }
    } else {
      rows.push(split && inHunk && text.startsWith(" ") ? { left: i, right: i } : { full: i });
      i++;
    }
  }
  return rows;
}

export function GitDiffLines({ lines, limit, line, comments, busy, split, wrap, select, actions, apply, actionLabel }: Props) {
  const rows = useMemo(() => pairLines(lines, limit, split), [lines, limit, split]);
  function cell(i?: number) {
    if (i === undefined) return <span/>;
    const text = lines[i];
    const tone = text.startsWith("+") ? "bg-emerald-500/10" : text.startsWith("-") ? "bg-red-500/10" : "";
    return <button type="button" data-review-line={i} onClick={() => select(i)} disabled={busy} aria-pressed={line === i}
      className={"block min-w-0 flex-1 px-2 py-0.5 text-start hover:bg-accent " +
        (wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere] " : "overflow-auto whitespace-pre ") +
        (line === i || comments[i] ? "bg-accent" : tone)}>
      {comments[i] && <span className="me-1 text-primary">●</span>}{text || " "}
    </button>;
  }
  return <div dir="ltr">
    {split && <div className="sticky top-0 grid grid-cols-2 bg-secondary p-2 font-sans font-medium">
      <span>{tr("Before")}</span><span>{tr("After")}</span>
    </div>}
    {rows.map(({ full, left, right }, index) => full === undefined
      ? <div key={index} className="grid grid-cols-2 items-start divide-x divide-border">{cell(left)}{cell(right)}</div>
      : <div key={index} className="flex items-start">
          {cell(full)}
          {actions.has(full) && <Button size="xs" variant="outline" className="me-1 font-sans"
            disabled={busy} onClick={() => apply(full, actions.get(full)!)}>{tr(actionLabel)}</Button>}
        </div>)}
  </div>;
}
