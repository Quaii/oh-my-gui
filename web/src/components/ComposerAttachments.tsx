import { memo, useMemo, useState, type ReactNode } from "react";
import { LoaderCircle, X } from "lucide-react";
import { tr } from "@/lib/language";
import type { DraftImage } from "@/lib/composer-queue";
import type { DraftContext } from "@/lib/use-composer-queue";
import { FileIcon } from "./FileIcon";
import { Attachment, AttachmentMedia } from "./ui/attachment";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

export async function readImage(file: File): Promise<DraftImage> {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reader.onabort = () => reject(new Error(tr("Couldn’t read this file.")));
    reader.readAsDataURL(file);
  });
  if (!data) throw new Error(tr("Empty image"));
  return { data, mimeType: file.type, name: file.name, size: file.size };
}

function Pill({ label, detail, icon, open, remove }: {
  label: string; detail: string; icon: ReactNode; open: () => void; remove: () => void;
}) {
  return <Attachment size="sm" className="composer-attachment">
    <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left"
      title={label} aria-label={tr("Preview") + " " + label} onClick={open}>
      <AttachmentMedia>{icon}</AttachmentMedia>
      <span className="min-w-0">
        <span className="block truncate text-xs font-medium">{label}</span>
        <span className="block truncate text-xs text-muted-foreground">{detail}</span>
      </span>
    </button>
    <button type="button" className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
      aria-label={tr("Remove") + " " + label} onClick={remove}>
      <X className="size-3.5" />
    </button>
  </Attachment>;
}

const ImagePreview = memo(function ImagePreview({ image }: { image: DraftImage }) {
  const src = useMemo(() => "data:" + image.mimeType + ";base64," + image.data, [image]);
  return <img src={src} alt={image.name || tr("Image")} className="size-full object-cover" />;
});

export function ComposerAttachments({ images, items, reading, edit, remove, removeImage }: {
  images: DraftImage[]; items: DraftContext[]; reading: boolean;
  edit: (index: number) => void; remove: (index: number) => void; removeImage: (index: number) => void;
}) {
  const [preview, setPreview] = useState<DraftImage | null>(null);
  if (!images.length && !items.length && !reading) return null;
  return <div className="composer-attachments" role="group" aria-label={tr("Attachments")}>
    {items.map((item, index) => <Pill key={"text-" + index} label={item.label}
      detail={item.text.length.toLocaleString() + " " + tr("chars")} icon={<FileIcon path={item.label} />}
      open={() => edit(index)} remove={() => remove(index)} />)}
    {images.map((image, index) => <Pill key={"image-" + index} label={image.name || tr("Image")}
      detail={image.size ? Math.ceil(image.size / 1024).toLocaleString() + " KB" : tr("Image")}
      icon={<ImagePreview image={image} />} open={() => setPreview(image)} remove={() => removeImage(index)} />)}
    {reading && <span role="status" className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
      <LoaderCircle className="size-4 motion-safe:animate-spin" />{tr("Reading files…")}
    </span>}
    {preview && <Dialog open onOpenChange={open => { if (!open) setPreview(null); }}>
      <DialogContent aria-describedby={undefined} className="composer-attachment-review sm:max-w-3xl">
        <DialogTitle className="truncate pe-8">{preview.name || tr("Image")}</DialogTitle>
        <div className="min-h-0 overflow-hidden rounded-xl [&>img]:max-h-[65dvh] [&>img]:object-contain">
          <ImagePreview image={preview} />
        </div>
      </DialogContent>
    </Dialog>}
  </div>;
}
