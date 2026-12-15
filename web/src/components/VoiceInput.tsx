import { useEffect, useRef, useState } from "react";
import { OnDeviceSpeech, supportsLocalSpeech } from "./OnDeviceSpeech";
import { Mic, Square } from "lucide-react";
import { speechPcm } from "@/lib/speech-pcm";
import { api } from "@/lib/api";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

const portKey = "ompfe.speech.port";
const modelKey = "ompfe.speech.model";

export function VoiceInput({ onText, disabled }: { onText: (text: string) => void; disabled: boolean }) {
  const [source, setSource] = useState<"offline" | "browser" | "server">();
  const [installed, setInstalled] = useState<boolean>();
  const current = source ?? (installed ? "offline" : supportsLocalSpeech ? "browser" : "server");
  const local = current === "browser";
  const offline = current === "offline";
  const [localBusy, setLocalBusy] = useState(false);
  const [catalog, setCatalog] = useState<{models: string[]; catalog: boolean}>();
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "permission" | "recording" | "ready" | "working">("idle");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState(() => localStorage.getItem("ompfe.speech.device") || "");
  const [language, setLanguage] = useState(() => localStorage.getItem("ompfe.speech.language") || "");
  const [terms, setTerms] = useState(() => localStorage.getItem("ompfe.speech.terms") || "");
  const [preview, setPreview] = useState("");
  useEffect(() => {
    const launch = () => { if (!disabled) setOpen(true); };
    window.addEventListener("omp:voice-input", launch);
    return () => window.removeEventListener("omp:voice-input", launch);
  }, [disabled]);
  useEffect(() => {
    if (!open || local || !navigator.mediaDevices?.enumerateDevices) return;
    let active = true;
    const refresh = () => void navigator.mediaDevices.enumerateDevices().then(items => {
      if (active) setDevices(items.filter(item => item.kind === "audioinput" && item.deviceId));
    }).catch(() => {});
    refresh();
    navigator.mediaDevices.addEventListener("devicechange", refresh);
    return () => {
      active = false;
      navigator.mediaDevices.removeEventListener("devicechange", refresh);
    };
  }, [open, local, state]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const [port, setPort] = useState(() => localStorage.getItem(portKey) || "8000");
  const [model, setModel] = useState(() => localStorage.getItem(modelKey) || "whisper-1");
  const [error, setError] = useState("");
  const audio = useRef<Blob | null>(null);
  const recording = useRef<MediaRecorder | null>(null);
  const request = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const mime = typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" &&
    ["audio/webm", "audio/mp4", "audio/ogg"].find(value => MediaRecorder.isTypeSupported(value));

  useEffect(() => {
    if (!open || installed !== undefined) return;
    if (!mime || typeof OfflineAudioContext === "undefined") {
      setInstalled(false);
      return;
    }
    const controller = new AbortController();
    void api<{ installed: boolean }>("/api/transcribe", {
      method: "POST", body: JSON.stringify({ action: "installed" }), signal: controller.signal,
    }).then(result => {
      if (!controller.signal.aborted) setInstalled(result.installed === true);
    }).catch(() => {
      if (!controller.signal.aborted) setInstalled(false);
    });
    return () => controller.abort();
  }, [open, mime, installed]);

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
    setPreview("");
    setOpen(false);
    setLocalBusy(false);
    setChecking(false);
    setState("idle");
    setError("");
  }
  async function check() {
    const controller = request.current = new AbortController();
    setCatalog(undefined);
    setChecking(true);
    setError("");
    try {
      const result = await api<{models:string[];catalog:boolean}>("/api/transcribe", {
        method:"POST", signal:controller.signal, body: JSON.stringify({ action:"check",port:Number(port) }),
      });
      if (!controller.signal.aborted) setCatalog(result);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally { if (!controller.signal.aborted) setChecking(false); }
  }
  async function record() {
    if (!mime) return;
    release();
    const controller = request.current = new AbortController();
    setError("");
    setPreview("");
    setState("permission");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: device ? {deviceId: {exact: device}} : true });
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
        } else {
          setPreview(URL.createObjectURL(audio.current));
          setState("ready");
        }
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
      const file = offline ? await speechPcm(audio.current) : audio.current;
      if (controller.signal.aborted) return;
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(Error(tr("Cannot read the recording.")));
        reader.readAsDataURL(file);
      });
      const result = await api("/api/transcribe", { method: "POST", signal: controller.signal,
        body: JSON.stringify(offline
          ? { action: "offline", language, terms: terms.trim(), audio: encoded }
          : { port: Number(port), model: model.trim(), language, terms: terms.trim(), audio: encoded, mime: file.type }) });
      if (controller.signal.aborted) return;
      try {
        localStorage.setItem("ompfe.speech.device", device);
        localStorage.setItem("ompfe.speech.language", language);
        localStorage.setItem("ompfe.speech.terms", terms.trim());
        if (!offline) {
          localStorage.setItem(portKey, port);
          localStorage.setItem(modelKey, model.trim());
        }
      } catch { /* The transcript still belongs in the composer. */ }
      close();
      onText(result.text);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError((reason as Error).message);
      setState("ready");
    }
  }
  const locked = checking || (state !== "idle" && state !== "ready");
  return <>
    <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} title={tr("Dictate")} aria-label={tr("Dictate")} onClick={() => setOpen(true)}><Mic/></Button>
    <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tr("Dictate a message")}</DialogTitle>
          <DialogDescription>{tr(/Win/i.test(navigator.platform) ? "For Windows voice typing, focus the message box and press Windows + H." :
            "You can use system dictation directly in the message box.")}</DialogDescription>
        </DialogHeader>
        {installed === undefined ? <p role="status">{tr("Checking offline speech…")}</p> : <>
        {(supportsLocalSpeech || installed) && mime && <div role="group" aria-label={tr("Speech source")} className="flex flex-wrap gap-1">
          {(["offline", "browser", "server"] as const).map(mode => {
            if ((mode === "offline" && !installed) || (mode === "browser" && !supportsLocalSpeech)) return null;
            return <Button key={mode} size="sm"
              disabled={locked || localBusy || state === "ready"} aria-pressed={current === mode}
              variant={current === mode ? "secondary" : "ghost"} onClick={() => {setError(""); setSource(mode);}}>
              {tr(mode === "offline" ? "Offline Whisper" : mode === "browser" ? "On device" : "Local server")}
            </Button>;
          })}
        </div>}
        {local ? <OnDeviceSpeech disabled={disabled} close={close} onBusy={setLocalBusy} insert={value => {close(); onText(value);}}/> : <>
        {mime ? <>
          {offline ? <p className="text-sm">{tr("Record up to one minute. Whisper Tiny transcribes on this computer and adds the text to your draft.")}</p> : <>
          <p className="text-sm">{tr("For local transcription, run a compatible speech server on this computer. Record up to one minute. Only Transcribe sends audio to that server and adds text to your draft.")}</p>
          <code className="break-all text-xs text-muted-foreground">http://127.0.0.1:{port}/v1/audio/transcriptions</code>
          <div className="flex gap-3 text-sm">
            <label className="grid w-24 gap-1">{tr("Port")}<input className="min-w-0 rounded-lg bg-secondary p-2" disabled={locked} type="number" min={1024} max={65535} value={port} onChange={event => { setCatalog(undefined); setPort(event.target.value); }} /></label>
            <label className="grid min-w-0 flex-1 gap-1">{tr("Model")}<input className="min-w-0 rounded-lg bg-secondary p-2" disabled={locked} list="speech-model-list" maxLength={120} value={model} onChange={event => setModel(event.target.value)} /></label>
          </div>
          <datalist id="speech-model-list">{catalog?.models.map(id => <option key={id} value={id}/>)}</datalist>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <Button size="sm" variant="secondary" disabled={locked || !(Number(port) >= 1024 && Number(port) <= 65535)}
              onClick={check}>{tr(checking ? "Checking…" : "Check server")}</Button>
            <span role="status">{catalog ? catalog.catalog ? tr("Models reported") + " · " + catalog.models.length
              : tr("Server reachable. No model list available.") : tr("Checks the model list without sending audio.")}</span>
          </div>
          </>}
          <div className="flex flex-wrap gap-3 text-sm">
            <label className="grid min-w-0 flex-1 gap-1">{tr("Microphone")}
              <select className="min-w-0 rounded-lg bg-secondary p-2" disabled={locked} value={device} onChange={event => setDevice(event.target.value)}>
                <option value="">{tr("System default")}</option>
                {device && !devices.some(item => item.deviceId === device) && <option value={device}>{tr("Saved microphone")}</option>}
                {devices.map((item, index) => <option value={item.deviceId} key={item.deviceId}>{item.label || tr("Microphone") + " " + (index + 1)}</option>)}
              </select>
            </label>
            <label className="grid gap-1">{tr("Language")}
              <select className="rounded-lg bg-secondary p-2" disabled={locked} value={language} onChange={event => setLanguage(event.target.value)}>
                <option value="">{tr("Detect automatically")}</option>
                {["de","en","es","fr","it","ja","ko","nl","pl","pt","ru","tr","uk","zh"].map(code =>
                  <option key={code} value={code}>{new Intl.DisplayNames(undefined, {type:"language"}).of(code)}</option>)}
              </select>
            </label>
          </div>
          <label className="grid gap-1 text-sm">{tr("Vocabulary hints (optional)")}
            <input maxLength={500} disabled={locked} className="rounded-lg bg-secondary p-2" placeholder="Pi, Tauri, TypeScript" value={terms} onChange={event => setTerms(event.target.value)} />
            <span className="text-xs text-muted-foreground">{tr("Saved on this device and included with local transcription requests.")}</span>
          </label>
          {preview && <audio controls aria-label={tr("Preview recording")} className="h-10 w-full" src={preview}/>}
          <span role="status" className="text-sm">{error || (state === "recording" ? tr("Recording…") : state === "permission" ? tr("Waiting for microphone access…") : state === "working" ? tr("Transcribing…") : state === "ready" ? tr("Recording ready") : null)}</span>
        </> : null}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{tr("Cancel")}</Button>
          {mime && (state === "recording"
            ? <Button onClick={() => { if (recording.current?.state === "recording") recording.current.stop(); }}><Square/>{tr("Stop")}</Button>
            : <Button disabled={locked || disabled} variant={state === "ready" ? "secondary" : "default"} onClick={record}><Mic/>{tr(state === "ready" ? "Record again" : "Record")}</Button>)}
          {state === "ready" && <Button disabled={locked || disabled || (!offline && (!model.trim() || !(Number(port) >= 1024 && Number(port) <= 65535)))} onClick={transcribe}>{tr("Transcribe")}</Button>}
        </DialogFooter>
        </>}
        </>}
      </DialogContent>
    </Dialog>
  </>;
}
