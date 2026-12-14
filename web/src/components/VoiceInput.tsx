import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { api } from "@/lib/api";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

const portKey = "ompfe.speech.port";
const modelKey = "ompfe.speech.model";

export function VoiceInput({ onText, disabled }: { onText: (text: string) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [port, setPort] = useState(() => localStorage.getItem(portKey) || "8000");
  const [model, setModel] = useState(() => localStorage.getItem(modelKey) || "whisper-1");
  const [state, setState] = useState<"idle" | "permission" | "recording" | "ready" | "working">("idle");
  const [error, setError] = useState("");
  const audio = useRef<Blob | null>(null);
  const recording = useRef<MediaRecorder | null>(null);
  const request = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const mime = typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" &&
    ["audio/webm", "audio/mp4", "audio/ogg"].find(value => MediaRecorder.isTypeSupported(value));

  function release() {
    window.clearTimeout(timer.current);
    const recorder = recording.current;
    recording.current = null;
    recorder?.stream.getTracks().forEach(track => track.stop());
    request.current?.abort();
    request.current = null;
    audio.current = null;
  }
  useEffect(() => release, []);
  function close() {
    release();
    setOpen(false);
    setState("idle");
    setError("");
  }
  async function record() {
    if (!mime) return;
    release();
    const controller = request.current = new AbortController();
    setError("");
    setState("permission");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (controller.signal.aborted) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const recorder = recording.current = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (!controller.signal.aborted) chunks.push(event.data); };
      recorder.onstop = () => {
        if (controller.signal.aborted) return;
        window.clearTimeout(timer.current);
        recorder.stream.getTracks().forEach(track => track.stop());
        audio.current = new Blob(chunks, { type: mime });
        if (!audio.current.size || audio.current.size > 6 * 1024 * 1024) {
          setError(tr("Record a shorter clip and try again."));
          setState("idle");
        } else setState("ready");
      };
      recorder.onerror = () => {
        if (controller.signal.aborted) return;
        release();
        setError(tr("Recording stopped unexpectedly."));
        setState("idle");
      };
      recorder.start();
      setState("recording");
      timer.current = window.setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, 60000);
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      if (controller.signal.aborted) return;
      setError(tr("Microphone unavailable. Check your system permissions."));
      setState("idle");
    }
  }
  async function transcribe() {
    if (!audio.current || disabled || state !== "ready") return;
    const controller = request.current = new AbortController();
    setState("working");
    setError("");
    try {
      const file = audio.current;
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(Error(tr("Cannot read the recording.")));
        reader.readAsDataURL(file);
      });
      const result = await api("/api/transcribe", { method: "POST", signal: controller.signal,
        body: JSON.stringify({ port: Number(port), model: model.trim(), audio: encoded, mime: file.type }) });
      if (controller.signal.aborted) return;
      localStorage.setItem(portKey, port);
      localStorage.setItem(modelKey, model.trim());
      close();
      onText(result.text);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError((reason as Error).message);
      setState("ready");
    }
  }
  const locked = state !== "idle" && state !== "ready";
  return <>
    <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} title={tr("Dictate")} aria-label={tr("Dictate")} onClick={() => setOpen(true)}><Mic/></Button>
    <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tr("Dictate a message")}</DialogTitle>
          <DialogDescription>{tr(/Win/i.test(navigator.platform) ? "For Windows voice typing, focus the message box and press Windows + H." :
            "You can use system dictation directly in the message box.")}</DialogDescription>
        </DialogHeader>
        {mime ? <>
          <p className="text-sm">{tr("For local transcription, run a compatible speech server on this computer. Record up to one minute. Only Transcribe sends audio to that server and adds text to your draft.")}</p>
          <code className="break-all text-xs text-muted-foreground">http://127.0.0.1:{port}/v1/audio/transcriptions</code>
          <div className="flex gap-3 text-sm">
            <label className="grid w-24 gap-1">{tr("Port")}<input className="min-w-0 rounded-lg bg-secondary p-2" disabled={locked} type="number" min={1024} max={65535} value={port} onChange={event => setPort(event.target.value)} /></label>
            <label className="grid min-w-0 flex-1 gap-1">{tr("Model")}<input className="min-w-0 rounded-lg bg-secondary p-2" disabled={locked} maxLength={120} value={model} onChange={event => setModel(event.target.value)} /></label>
          </div>
          <span role="status" className="text-sm">{error || (state === "recording" ? tr("Recording…") : state === "permission" ? tr("Waiting for microphone access…") : state === "working" ? tr("Transcribing…") : state === "ready" ? tr("Recording ready") : null)}</span>
        </> : null}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{tr("Cancel")}</Button>
          {mime && (state === "recording"
            ? <Button onClick={() => { if (recording.current?.state === "recording") recording.current.stop(); }}><Square/>{tr("Stop")}</Button>
            : <Button disabled={locked || disabled} variant={state === "ready" ? "secondary" : "default"} onClick={record}><Mic/>{tr(state === "ready" ? "Record again" : "Record")}</Button>)}
          {state === "ready" && <Button disabled={disabled || !model.trim() || !(Number(port) >= 1024 && Number(port) <= 65535)} onClick={transcribe}>{tr("Transcribe")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
