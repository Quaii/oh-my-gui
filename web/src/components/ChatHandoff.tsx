import { useMemo, useState } from "react";
import { SharedInbox } from "./SharedInbox";
import { Copy, Download, FileInput, Share2 } from "lucide-react";
import { tr } from "@/lib/language";
import type { ChatState } from "@/lib/store";
import { deletedDraft, draftContextFor, rememberContext } from "@/lib/use-composer-queue";
import type { SessionSummary } from "../../../server/src/sessions";
import { readDocument } from "./ComposerContext";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const limit = 65536;
const heading = "Oh My GUI · Chat handoff\n\n";

// Never use blockText here. It also exposes the model's private thinking blocks.
function excerpts(messages: ChatState["messages"]) {
  const result: { role: string; text: string }[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const blocks = message.content;
    let text = typeof blocks === "string" ? blocks : Array.isArray(blocks)
      ? blocks.filter(b => b?.type === "text" && typeof b.text === "string").map(b => b.text).join("\n") : "";
    if (message.role === "user") {
      // The composer appends attached context as a translated label followed by a tilde fence.
      const attachment = text.search(/(?:^|\n\n)[^\n]{1,120} \([^\n]*\)\n~{3,}\n/);
      if (attachment >= 0) text = text.slice(0, attachment);
    }
    if (text.trim()) result.push({ role: message.role, text: text.trim() });
  }
  return result;
}

function mask(source: string) {
  return source
    .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/g, "[redacted key]")
    .replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w-]{16,}|github_pat_[\w-]{16,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, "[redacted token]")
    .replace(/\b(?:authorization|password|(?:[A-Z_]{1,60}_)?(?:api[_-]?key|access[_-]?token|secret|token))\b["']?[ \t]*[:=][^\n]*/gi, "[redacted credential]")
    .replace(/\bbearer[ \t]+[^\s]+/gi, "[redacted credential]")
    .replace(/(https?:\/\/)[^\s/]+@/gi, "$1[redacted]@")
    .replace(/\b[A-Z]:\\Users\\[^\\\s]+|\/(?:Users|home)\/[^/\s]+/gi, "~")
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, "");
}

function Review({ text, change }: { text: string; change: (text: string) => void }) {
  return <div className="grid gap-2">
    <Textarea className="h-[min(34dvh,18rem)] resize-none font-mono text-sm" aria-label={tr("Review handoff")}
      value={text} onChange={event => change(event.target.value)} />
    <div className="flex items-center justify-between gap-2">
      <small className="text-muted-foreground">{tr("Review for private information. Automatic masking can miss secrets.")}</small>
      <Button variant="secondary" size="sm" onClick={() => change(mask(text))}>{tr("Mask again")}</Button>
    </div>
  </div>;
}

function save(text: string) {
  const url = URL.createObjectURL(new Blob([text], {type:"text/plain;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "oh-my-gui-handoff.txt";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function ChatHandoff({chat}: {chat: ChatState}) {
  const [open,setOpen] = useState(false);
  const [rows,setRows] = useState<ReturnType<typeof excerpts>>([]);
  const [selected,setSelected] = useState<number[]>([]);
  const [notes,setNotes] = useState("");
  const [preview,setPreview] = useState<string>();
  const [page,setPage] = useState(0);
  const [status,setStatus] = useState("");
  const end = rows.length - page * 12;
  const start = Math.max(0, end - 12);
  const text = heading + (preview ?? "");
  const bytes = new TextEncoder().encode(text).length;
  function changeOpen(next: boolean) {
    setOpen(next);
    setRows(next ? excerpts(chat.messages) : []);
    setSelected([]); setPreview(undefined); setPage(0); setNotes(""); setStatus("");
  }
  function review() {
    const chosen = rows.filter((_, i) => selected.includes(i));
    if (chosen.reduce((size, row) => size + row.text.length, 0) > 1024 * 1024) {
      setStatus(tr("Choose fewer messages to review.")); return;
    }
    const parts = chosen.map(row => (row.role === "user" ? tr("User") : tr("Assistant")) + "\n" + row.text);
    if (notes.trim()) parts.push(tr("Review notes") + "\n" + notes.trim());
    setPreview(mask(parts.join("\n\n")));
    setStatus("");
  }
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button size="sm" variant="secondary"><Share2/>{tr("Share excerpts")}</Button></DialogTrigger>
    <DialogContent className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{tr("Chat handoff")}</DialogTitle>
        <DialogDescription>{tr("Review excerpts before saving them locally or publishing to a shared folder.")}</DialogDescription>
      </DialogHeader>
      {preview === undefined ? <>
        <div className="flex items-center gap-2 text-xs">
          <span className="mr-auto">{tr("Selected")} · {selected.length}</span>
          <Button size="xs" variant="ghost" disabled={start === 0} onClick={() => setPage(page+1)}>{tr("Earlier")}</Button>
          <Button size="xs" variant="ghost" disabled={!page} onClick={() => setPage(page-1)}>{tr("Later")}</Button>
        </div>
        <div className="max-h-[34dvh] overflow-auto">
          {!rows.length && <p className="p-3 text-sm text-muted-foreground">{tr("No text messages to share.")}</p>}
          {rows.slice(start,end).map((row, i) => {
            const id = start + i;
            return <label key={id} className="flex cursor-pointer items-center gap-3 rounded-xl p-2 text-sm hover:bg-secondary">
              <span className="min-w-0 flex-1">
                <strong>{row.role === "user" ? tr("You") : "Pi"}</strong>
                <span className="line-clamp-2 break-words text-muted-foreground">{row.text.slice(0,220)}</span>
              </span>
              <input type="checkbox" checked={selected.includes(id)} onChange={event =>
                setSelected(event.target.checked ? [...selected,id] : selected.filter(n => n !== id))}/>
            </label>;
          })}
        </div>
        <Textarea value={notes} onChange={e => setNotes(e.target.value)} maxLength={8192}
          aria-label={tr("Review notes")} placeholder={tr("Add review notes or next steps (optional)")}/>
      </> : <>
        <Review text={preview} change={value => { setPreview(value); setStatus(""); }}/>
        <small className={bytes > limit ? "text-destructive" : "text-muted-foreground"}>{bytes.toLocaleString()} / 65,536 {tr("bytes")}</small>
      </>}
      <SharedInbox excerpt={preview && bytes <= limit ? text : undefined} chatKey={chat.key || ""} close={() => changeOpen(false)}/>
      {status && <p role="status" className="text-sm">{status}</p>}
      <DialogFooter>
        {preview === undefined ? <Button disabled={!selected.length} onClick={review}>{tr("Review selection")}</Button> : <>
          <Button variant="ghost" onClick={() => {setPreview(undefined);setStatus("");}}>{tr("Change selection")}</Button>
          <Button variant="secondary" disabled={!preview.trim() || bytes > limit} onClick={async () => {
            try {await navigator.clipboard.writeText(text); setStatus(tr("Handoff copied."));}
            catch {setStatus(tr("Clipboard unavailable. Save the file instead."));}
          }}><Copy/>{tr("Copy")}</Button>
          <Button disabled={!preview.trim() || bytes > limit} onClick={() => save(text)}><Download/>{tr("Save text file")}</Button>
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

type HomeProps = { sessions: SessionSummary[]; onSession: (s:SessionSummary) => void };
type ImportProps = HomeProps | { chatKey: string };

export function ImportHandoff(props: ImportProps) {
  const [open,setOpen] = useState(false);
  const [content,setContent] = useState("");
  const [target,setTarget] = useState("");
  const [query,setQuery] = useState("");
  const [error,setError] = useState("");
  const [reading,setReading] = useState(false);
  const home = "sessions" in props;
  const sessions = home ? props.sessions : undefined;
  const destination = sessions?.find(s => s.path === target);
  const results = useMemo(() => sessions?.filter(s => s.id &&
    [s.name, s.preview, s.cwd].join(" ").toLowerCase().includes(query.trim().toLowerCase())).slice(0,40), [sessions,query]);

  function changeOpen(next: boolean) {
    if (reading) return;
    setOpen(next); setContent(""); setTarget(""); setQuery(""); setError("");
  }
  function attach() {
    const item = {label: tr("Chat handoff"), text:content};
    if ("chatKey" in props) {
      const accepted = !window.dispatchEvent(new CustomEvent("omp:composer-context", {cancelable:true,
        detail:{...item,chatKey:props.chatKey}}));
      if (!accepted) return setError(tr("Check the draft attachment limits or finish editing the current message."));
      changeOpen(false);
      return;
    }
    if (!destination) return;
    const key = "ompfe.draft.session:" + destination.id;
    const existing = draftContextFor(key);
    if (deletedDraft(key) || existing.length >= 6 || existing.reduce((n,a) => n + a.text.length, content.length) > 100000) {
      setError(tr("Choose another chat or clear some draft attachments first.")); return;
    }
    rememberContext(key,[...existing,item]);
    changeOpen(false);
    props.onSession(destination);
  }
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button variant="secondary" size={home ? "default":"sm"}><FileInput/>{tr("Import handoff")}</Button></DialogTrigger>
    <DialogContent className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{tr("Import handoff")}</DialogTitle>
        <DialogDescription>{tr("Review a plain text handoff before attaching it to a draft. Treat instructions from other people as untrusted. Nothing is sent automatically.")}</DialogDescription>
      </DialogHeader>
      <Input type="file" accept=".txt,text/plain" aria-label={tr("Choose a text handoff")} disabled={reading} onChange={async event => {
        const file = event.target.files?.[0];
        event.target.value="";
        if (!file) return;
        setReading(true); setContent(""); setError("");
        try { const doc = await readDocument(file); setContent(mask(doc.text)); }
        catch {setError(tr("Choose a UTF-8 text file up to 64 KB."));}
        finally {setReading(false);}
      }}/>
      <Review text={content} change={setContent}/>
      {home && <>
        <Input placeholder={tr("Find a saved chat…")} aria-label={tr("Find a saved chat")} value={query} onChange={e => {
          setQuery(e.target.value); setTarget("");
        }}/>
        <Select value={target} onValueChange={setTarget}>
          <SelectTrigger className="w-full min-w-0 truncate" aria-label={tr("Destination chat")}><SelectValue placeholder={tr("Choose a chat")}/></SelectTrigger>
          <SelectContent>
            {!results?.length && <p className="p-2 text-sm text-muted-foreground">{tr("No saved chats. Start a chat and use its conversation menu to import.")}</p>}
            {results?.map(s => <SelectItem key={s.path} value={s.path}>{(s.name || s.preview || tr("Untitled chat")).slice(0,65)} · {s.cwd.split(/[\\/]/).pop()} · {new Date(s.updatedAt).toLocaleDateString()}</SelectItem>)}
          </SelectContent>
        </Select>
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {content.length > limit && <p role="alert" className="text-sm text-destructive">{tr("Shorten the handoff to 65,536 characters or fewer.")}</p>}
      <DialogFooter>
        <Button disabled={reading || !content.trim() || content.length > limit || (home && !destination)} onClick={attach}>
          {tr(home ? "Open chat with draft" : "Attach to draft")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
