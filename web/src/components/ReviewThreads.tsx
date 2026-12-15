import { useState } from "react";
import { tr } from "../lib/language";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { GitHubPublish, type GitHubTarget } from "./GitHubPublish";
import type { ReviewAnchor } from "../../../server/src/github-activity";

// Diff display indices include metadata and unrelated files. Reconstruct the
// file line from the nearest unified hunk, preserving both line counters.
function anchorFor(lines: string[], index: number, base?: string): ReviewAnchor | undefined {
  if (!Number.isInteger(index) || !/^[ +\-]/.test(lines[index] ?? "")) return;
  let hunk = index - 1;
  while (hunk >= 0 && !lines[hunk].startsWith("@@ ")) {
    if (lines[hunk].startsWith("diff --git ")) return;
    hunk--;
  }
  const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(lines[hunk] ?? "");
  if (!range) return;
  let old = Number(range[1]), current = Number(range[2]);
  for (let i = hunk + 1; i < index; i++) {
    if (/^[ -]/.test(lines[i])) old++;
    if (/^[ +]/.test(lines[i])) current++;
  }
  const deleted = lines[index][0] === "-";
  if (deleted && !base) return;
  let start = hunk;
  while (start >= 0 && !lines[start].startsWith("diff --git ")) start--;
  const prefix = deleted ? "--- a/" : "+++ b/";
  for (let i = start + 1; i < hunk && !lines[i].startsWith("@@ "); i++) {
    if (!lines[i].startsWith(prefix)) continue;
    const path = lines[i].slice(prefix.length).replace(/\t$/, "");
    if (!path || path.includes("\uFFFD")) return;
    return deleted ? { path, line: old, side: "LEFT", base } : { path, line: current, side: "RIGHT" };
  }
}

type Thread = { id: string; snapshot: string; commit: string; file: string; index: number;
  notes: { text: string; at: number }[]; resolved: boolean };
type Props = {
  committed: boolean;
  base?: string;
  target?: GitHubTarget;
  sessionId: string;
  snapshot: string;
  commit: string;
  lines: string[];
  comments: Record<number, string>;
  clear: () => void;
  select: (line: number) => void;
};

function loadThreads(key: string) {
  const saved = localStorage.getItem(key);
  if (!saved) return [];
  const data = JSON.parse(saved);
  if (!Array.isArray(data) || !data.every(row => typeof row?.id === "string" && typeof row.snapshot === "string"
    && typeof row.commit === "string" && typeof row.file === "string" && Number.isInteger(row.index)
    && Array.isArray(row.notes) && row.notes.every((n: any) => typeof n?.text === "string" && Number.isFinite(n.at))))
    throw Error("Invalid saved threads.");
  return data as Thread[];
}

// Persist user-authored text only after an explicit save. The snapshot guards
// against accidentally attaching a thread to an unrelated line after editing.
export function ReviewThreads({sessionId, snapshot, commit, lines, comments, clear, select, target, committed, base}: Props) {
  const key = "omg:review-threads:" + sessionId;
  const [threads, setThreads] = useState<Thread[]>(() => {try {return loadThreads(key);} catch {return [];}});
  const [error, setError] = useState("");
  const [reply, setReply] = useState<Record<string,string>>({});
  const [remove, setRemove] = useState("");
  const notes = Object.entries(comments).filter(([, text]) => !!text.trim());
  function save(next: Thread[]) {
    try {
      if (JSON.stringify(loadThreads(key)) !== JSON.stringify(threads)) {
        setError(tr("Threads changed in another window. Reopen this review before saving."));
        return false;
      }
      const encoded = JSON.stringify(next);
      if (encoded.length > 200000) {
        setError(tr("This chat’s saved notes are full. Remove older threads before adding more."));
        return false;
      }
      if (next.length) localStorage.setItem(key, encoded);
      else localStorage.removeItem(key);
      setThreads(next);
      setError("");
      return true;
    } catch { setError(tr("Could not save this review locally. Copy your notes before leaving.")); return false; }
  }
  function store() {
    const next = [...threads];
    for (const [number, text] of notes) {
      const index = Number(number);
      const note = { text: text.trim(), at: Date.now() };
      const found = next.findIndex(item => item.snapshot === snapshot && item.index === index && !item.resolved);
      if (found >= 0) next[found] = {...next[found], notes: [...next[found].notes, note]};
      else {
        let i = index;
        while (i > 0 && !lines[i].startsWith("diff --git ")) i--;
        const file = lines[i]?.startsWith("diff --git ") ? lines[i].slice(11) : tr("Diff");
        next.unshift({ id: crypto.randomUUID(), file, index, snapshot, commit, notes: [note], resolved: false });
      }
    }
    if (save(next)) clear();
  }
  if (!threads.length && !notes.length && !error) return null;
  return <section className="space-y-2">
    {!!notes.length && <Button size="sm" variant="outline" onClick={store}>{tr("Save notes on this device")}</Button>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!!threads.length && <details className="rounded-xl bg-muted p-3">
      <summary className="cursor-pointer">{tr("Local review threads")} · {threads.length}</summary>
      <div className="mt-2 max-h-80 space-y-3 overflow-auto">
        {threads.map(thread => {
          const value = reply[thread.id] || "";
          const update = (patch: Partial<Thread>) => save(threads.map(row => row === thread ? {...row, ...patch} : row));
          return <article key={thread.id} className="space-y-2 rounded-lg bg-background p-3">
            <p className="break-all text-xs text-muted-foreground">{thread.file} · {thread.commit.slice(0,8)} · {tr("Diff line")} {thread.index + 1}
              {thread.snapshot !== snapshot && " · " + tr("Different snapshot")}</p>
            {thread.notes.map((note, i) => <p key={i} className="select-text whitespace-pre-wrap break-words">
              <time className="block text-xs text-muted-foreground">{new Date(note.at).toLocaleString()}</time>{note.text}
            </p>)}
            {!thread.resolved && <Textarea aria-label={tr("Follow-up note")} className="min-h-12" value={value}
              placeholder={tr("Add a local note…")} maxLength={8192}
              onChange={event => setReply({...reply, [thread.id]:event.target.value})}/>}
            <div className="flex flex-wrap gap-1">
              {!thread.resolved && <Button size="xs" disabled={!value.trim()} onClick={() => {
                if (update({notes:[...thread.notes, {text: value.trim(), at:Date.now()}]})) setReply({...reply,[thread.id]:""});
              }}>{tr("Add note")}</Button>}
              {thread.snapshot === snapshot && <Button variant="ghost" size="xs" onClick={() => select(thread.index)}>{tr("Show line")}</Button>}
              <Button variant="ghost" size="xs" disabled={!!value} onClick={() => update({resolved: !thread.resolved})}>
                {tr(thread.resolved ? "Reopen" : "Resolve")}
              </Button>
              <Button variant="ghost" size="xs" onClick={() => {
                if (remove === thread.id) save(threads.filter(item => item !== thread));
                setRemove(remove === thread.id ? "" : thread.id);
              }}>{tr(remove === thread.id ? "Confirm removal" : "Remove…")}</Button>
              {remove === thread.id && <Button variant="ghost" size="xs" onClick={() => setRemove("")}>{tr("Cancel")}</Button>}
            </div>
            {target && thread.commit === commit && !thread.resolved && !value &&
              <GitHubPublish key={snapshot + thread.notes.length} target={target}
                anchor={committed && thread.snapshot === snapshot ? anchorFor(lines, thread.index, base) : undefined}
                inlineBody={thread.notes.map(note => note.text).join("\n\n")}
                comment={[thread.file + " · " + tr("Local diff line") + " " + (thread.index + 1),
                  ...thread.notes.map(note => note.text)].join("\n\n")}/>}
          </article>;
        })}
      </div>
    </details>}
  </section>;
}
