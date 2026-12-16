import { useRef, useState } from "react";
import { PreviewSessions } from "./PreviewSessions";
import { isDesktopHost } from "@/lib/desktop";
import type { DraftImage } from "@/lib/composer-queue";
import { readImage } from "./ComposerAttachments";
import { ExternalLink, Globe, Paperclip } from "lucide-react";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Switch } from "./ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "./ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

function webUrl(value: string) {
  if (!/^https?:\/\//i.test(value.trim()) || /[\r\n]/.test(value)) return;
  try {
    const url = new URL(value.trim());
    if (!url.username && !url.password) return url;
  } catch { /* Wait for the rest of the address. */ }
}

type Props = {
  maxBytes: number;
  imageAvailable: boolean;
  addImage: (image: DraftImage) => void;
  onFile: () => void;
  disabled: boolean;
  editing: boolean;
  add: (item: { label:string; text:string }) => boolean | undefined;
};

export function AttachmentMenu({editing, onFile, disabled, add, maxBytes, imageAvailable, addImage}: Props) {
  const [shot, setShot] = useState<DraftImage>();
  const [points, setPoints] = useState<{x:number; y:number}[]>([]);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const preview = useRef<HTMLImageElement>(null);
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [full, setFull] = useState(false);
  const [error,setError] = useState("");
  const title = tr(editing ? "Attach images" : "Attach files or a web page");
  const url = webUrl(input);
  const extra = url && (url.search || url.hash);
  const address = url && (full ? url.href : url.origin + url.pathname);
  const trigger = <button type="button" className="composer-chip" disabled={disabled} aria-label={title} onClick={editing ? onFile : undefined}>
    <Paperclip className="size-3"/>
  </button>;

  function close() {
    generation.current++;
    setShot(undefined); setPoints([]); setLoading(false);
    setOpen(false);
    setInput(""); setFull(false); setExcerpt(""); setError("");
  }
  async function screenshot(file: File) {
    const request = ++generation.current;
    setError(""); setShot(undefined); setPoints([]);
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > maxBytes) {
      setLoading(false);
      setError(tr("Choose a PNG, JPEG or WebP up to") + " " + maxBytes / 1048576 + " MB.");
      return;
    }
    setLoading(true);
    try {
      const image = await readImage(file);
      if (request === generation.current) setShot(image);
    } catch {
      if (request === generation.current) setError(tr("Couldn’t read this file."));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }
  function attach() {
    if (!url || !address || disabled || editing || loading) return;
    if (shot && !imageAvailable) return setError(tr("Remove an image from the draft first."));
    let image = shot;
    if (shot && points.length) {
      const source = preview.current;
      if (!source?.naturalWidth) return setError(tr("Wait for the screenshot to load."));
      const canvas = document.createElement("canvas");
      canvas.width = source.naturalWidth;
      canvas.height = source.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return setError(tr("Couldn’t mark this screenshot."));
      ctx.drawImage(source, 0, 0);
      const radius = Math.max(8, canvas.width * .035);
      points.forEach((point, index) => {
        const x = point.x * canvas.width, y = point.y * canvas.height;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = "white"; ctx.lineWidth = radius * .26; ctx.stroke();
        ctx.strokeStyle = "#dc2626"; ctx.lineWidth = radius * .15; ctx.stroke();
        const labelX = Math.max(radius * .5, Math.min(canvas.width - radius * .5, x + radius * .65));
        const labelY = Math.max(radius * .5, Math.min(canvas.height - radius * .5, y - radius * .65));
        ctx.beginPath();
        ctx.arc(labelX, labelY, radius * .5, 0, Math.PI * 2);
        ctx.fillStyle = "#dc2626"; ctx.fill();
        ctx.fillStyle = "white"; ctx.font = "bold " + radius * .65 + "px sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(index + 1), labelX, labelY);
      });
      const data = canvas.toDataURL("image/png").split(",")[1];
      if (!data || data.length * .75 > maxBytes) return setError(tr("Use a smaller screenshot or clear the mark."));
      image = {data, name:"marked-page.png", mimeType:"image/png", size:Math.ceil(data.length * .75)};
    }
    if (add({label: url.hostname, text: [address, excerpt.trim()].filter(Boolean).join("\n\n")})) {
      if (image) addImage(image);
      close();
    }
    else setError(tr("Check the draft attachment count and text size."));
  }
  if (editing) return trigger;
  return <>
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild><DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger></TooltipTrigger>
        <TooltipContent side="top" className="composer-attachment-tooltip">{title}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className="composer-attachment-menu">
        <DropdownMenuItem onSelect={onFile}><Paperclip/>{tr("Images or text files")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setOpen(true)}><Globe/>{tr("Web page")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog open={open} onOpenChange={v => {if (!v) close();}}>
      <DialogContent className="composer-attachment-review max-h-[90dvh] overflow-y-auto"
        onPaste={event => {
          const file = event.clipboardData.files[0];
          if (file) { event.preventDefault(); event.stopPropagation(); void screenshot(file); }
        }}>
        <DialogHeader>
          <DialogTitle>{tr("Attach a web page")}</DialogTitle>
          <DialogDescription>{tr("Paste a link and any text you want Pi to see. Review private details before sending. Pages are never fetched automatically.")}</DialogDescription>
        </DialogHeader>
        <label className="grid gap-2 text-sm">{tr("Page address")}
          <Input autoFocus type="url" maxLength={4096} placeholder="https://…" value={input}
            onChange={event => {setInput(event.target.value); setFull(false); setError("");}}/>
        </label>
        {!!input && !url && <p role="status" className="text-sm text-destructive">{tr("Enter an HTTP or HTTPS address without login credentials.")}</p>}
        {extra && <label className="flex items-center justify-between gap-3 text-sm">
          {tr("Include query and fragment (may contain tokens)")}<Switch checked={full} onCheckedChange={setFull}/>
        </label>}
        {address && <a className="flex items-start gap-2 break-all text-sm text-primary hover:underline" target="_blank"
          rel="noopener noreferrer" href={address}><ExternalLink className="mt-1 size-4 shrink-0"/>{address}</a>}
        {open && isDesktopHost() && <PreviewSessions address={address} useAddress={value => {
          setInput(value); setFull(false); setError("");
        }}/>}
        <label className="grid gap-2 text-sm">{tr("Choose or paste a screenshot (optional)")}
          <Input type="file" accept="image/png,image/jpeg,image/webp" disabled={loading}
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void screenshot(file);
            }}/>
        </label>
        {shot && <div className="grid gap-2 text-sm">
          {tr("Mark up to nine details and refer to their numbers in your feedback.")}
          <button type="button" className="relative mx-auto block max-w-full cursor-crosshair"
            disabled={points.length >= 9} aria-label={tr("Mark screenshot")} onClick={event => {
              const box = event.currentTarget.getBoundingClientRect();
              setPoints([...points, event.detail ? {x:(event.clientX-box.left)/box.width, y:(event.clientY-box.top)/box.height} : {x:.5, y:.5}]);
            }}>
            <img ref={preview} className="block max-h-[30dvh] max-w-full" alt={tr("Screenshot preview")}
              onError={() => {setShot(undefined); setError(tr("Couldn’t read this file."));}}
              src={`data:${shot.mimeType};base64,${shot.data}`}/>
            {points.map((point,index) => <span key={index} className="absolute aspect-square w-[7%] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-red-600 ring-1 ring-white"
              style={{left:point.x*100+"%", top:point.y*100+"%"}}>
                <span className="absolute -right-1 -top-1 size-4 rounded-full bg-red-600 text-center text-xs font-bold text-white">{index + 1}</span>
              </span>)}
          </button>
          <div className="flex flex-wrap gap-2">
            {points.length > 0 && <Button type="button" variant="ghost" onClick={() => setPoints(points.slice(0,-1))}>{tr("Undo mark")}</Button>}
            <Button type="button" variant="ghost" onClick={() => {setShot(undefined); setPoints([]); setError("");}}>{tr("Remove screenshot")}</Button>
          </div>
        </div>}
        <label className="grid gap-2 text-sm">{tr("Feedback or excerpt (optional)")}
          <Textarea rows={3} value={excerpt} maxLength={60000} onChange={e => setExcerpt(e.target.value)}/>
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{tr("Cancel")}</Button>
          <Button disabled={!url || disabled || loading} onClick={attach}><Paperclip/>{tr("Attach to draft")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
