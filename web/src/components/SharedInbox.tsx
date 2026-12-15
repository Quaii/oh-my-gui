import { useEffect, useState } from "react";
import { post } from "@/lib/api";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

type Entry = { id: string; author: string; text: string; replyTo?: string };
type Feed = { posts: Entry[]; total: number };
const endpoint = "/api/shared-inbox";

export function SharedInbox({ excerpt, chatKey, close }: { excerpt?: string; chatKey: string; close: () => void }) {
  const [folder, setFolder] = useState(() => localStorage.getItem("omg.sharedInbox") || "");
  const [directory, connect] = useState("");
  const [author, setAuthor] = useState(() => localStorage.getItem("omg.sharedAuthor") || "");
  const [feed, setFeed] = useState<Feed>();
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState<Entry>();
  const [review, setReview] = useState<Entry>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  useEffect(() => {
    if (!directory) return;
    let active = true;
    let timer: number;
    async function read() {
      try {
        const data = await post<Feed>(endpoint, { directory, action: "read" });
        if (active) { setFeed(data); setError(""); }
      } catch (e) { if (active) setError((e as Error).message); }
      if (active) timer = window.setTimeout(read,15000);
    }
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [directory,refresh]);

  async function publish(item: Entry) {
    setBusy(true); setError(""); setStatus("");
    try {
      await post(endpoint, { ...item, directory, action:"post" });
      setReview(undefined); setDraft(""); setReply(undefined);
      setStatus(tr("Saved to the shared folder.")); reload(n => n+1);
      try { localStorage.setItem("omg.sharedAuthor",item.author); } catch {}
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function attach(item: Entry) {
    const event = new CustomEvent("omp:composer-context", { cancelable:true,
      detail:{chatKey,label:tr("Shared note") + " · " + item.author,text:item.text} });
    if (!window.dispatchEvent(event)) close();
    else setError(tr("Check the draft and attachment limits."));
  }

  return <details className="rounded-xl bg-secondary p-3 text-sm" onToggle={e => {
    if (!e.currentTarget.open && !busy) { connect(""); setFeed(undefined); setReview(undefined); setReply(undefined); }
  }}>
    <summary className="cursor-pointer font-medium">{tr("Shared inbox")}</summary>
    <div className="mt-3 grid gap-2">
      <p className="text-xs text-muted-foreground">{tr("Use the same synced folder on each device. Anyone with access can read or change these plain text notes. Sender names are unverified.")}</p>
      <div className="flex items-center gap-2">
        <Input disabled={!!directory} placeholder={tr("Full path to synced folder")} value={folder} onChange={e => setFolder(e.target.value)}/>
        <Button size="sm" disabled={busy || !folder.trim()} onClick={() => {
          setFeed(undefined); setReply(undefined); setReview(undefined); setError(""); setStatus(""); setDraft("");
          connect(directory ? "" : folder.trim());
          if (!directory) try { localStorage.setItem("omg.sharedInbox",folder.trim()); } catch {}
        }}>{tr(directory ? "Disconnect" : "Connect")}</Button>
      </div>
      {error && <p role="alert" className="break-all text-destructive">{error}</p>}
      {status && <p role="status">{status}</p>}
      {directory && !feed && !error && <p role="status">{tr("Loading…")}</p>}
      {feed && !review && <>
        <div className="flex justify-between items-center">
          <small>{feed.posts.length} / {feed.total} · {tr("Latest 50 notes")}</small>
          <Button size="xs" variant="ghost" onClick={() => reload(n => n+1)}>{tr("Refresh")}</Button>
        </div>
        <div className="max-h-52 space-y-2 overflow-auto">
          {feed.posts.map(item => <details key={item.id} className="rounded-lg bg-background p-2">
            <summary className="cursor-pointer break-words">{item.author} · {new Date(Number(item.id.split("-")[1])).toLocaleString()}
              {item.replyTo && <span> ↩ {feed.posts.find(p => p.id === item.replyTo)?.author || item.replyTo.slice(4,17)}</span>}
              <span className="block truncate text-muted-foreground">{item.text.slice(0,90)}</span>
            </summary>
            <p className="my-2 select-text whitespace-pre-wrap break-words">{item.text}</p>
            <Button size="xs" variant="outline" onClick={() => setReply(item)}>{tr("Reply")}</Button>
            <Button size="xs" variant="ghost" onClick={() => attach(item)}>{tr("Attach to draft")}</Button>
          </details>)}
        </div>
        <Input maxLength={50} placeholder={tr("Display name")} value={author} onChange={e => setAuthor(e.target.value)}/>
        {reply && <button className="truncate text-left" onClick={() => setReply(undefined)}>↩ {reply.author} · {reply.text.slice(0,60)} ×</button>}
        <Textarea maxLength={16000} placeholder={tr("Write a shared note")} value={draft} onChange={e => setDraft(e.target.value)}/>
        <div className="flex flex-wrap gap-2">
          {excerpt && <Button variant="outline" size="sm" disabled={!!draft} onClick={() => setDraft(excerpt)}>{tr("Use reviewed excerpt")}</Button>}
          <Button size="sm" disabled={!author.trim() || !draft.trim()} onClick={() => setReview({id:"",author,text:draft,replyTo:reply?.id})}>{tr("Review note")}</Button>
        </div>
      </>}
      {review && <>
        <strong className="break-all">{review.author} → {directory}</strong>
        <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words select-text">{review.text}</p>
        <div className="flex gap-2">
          <Button disabled={busy} variant="outline" onClick={() => setReview(undefined)}>{tr("Back")}</Button>
          <Button disabled={busy} onClick={() => void publish(review)}>{tr("Publish to folder")}</Button>
        </div>
      </>}
    </div>
  </details>;
}
