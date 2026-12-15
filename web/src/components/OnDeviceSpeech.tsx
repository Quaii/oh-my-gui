import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";
import { DialogFooter } from "./ui/dialog";

type Options = { langs: string[]; processLocally: true };
type Pack = "available" | "unavailable" | "downloadable" | "downloading";
interface Recognition {
  processLocally: boolean;
  continuous: boolean;
  lang: string;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult?: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror?: (event: { error: string }) => void;
  onend?: () => void;
}
type RecognitionClass = {
  new(): Recognition;
  available(options: Options): Promise<Pack>;
  install(options: Options): Promise<boolean>;
};

// Feature detection must precede assigning processLocally. Older implementations
// accept arbitrary properties and otherwise send recordings to a remote service.
function localSpeech() {
  const host = globalThis as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  const recognizer = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  return recognizer && "processLocally" in recognizer.prototype &&
    typeof recognizer.available === "function" && typeof recognizer.install === "function" ? recognizer : undefined;
}
export const supportsLocalSpeech = !!localSpeech();
const locales = Array.from(new Set([navigator.language, "en-US", "en-GB", "de-DE", "fr-FR", "es-ES",
  "it-IT", "ja-JP", "ko-KR", "nl-NL", "pl-PL", "pt-BR", "ru-RU", "tr-TR", "uk-UA", "zh-CN"]));
const labels = {
  available: "Ready for on-device dictation.",
  unavailable: "This language is unavailable on this device.",
  downloadable: "Download the speech pack to use this language.",
  downloading: "Language pack download in progress…",
};

export function OnDeviceSpeech({disabled, close, insert, onBusy}: {
  disabled: boolean; close: () => void; insert: (value: string) => void; onBusy: (busy: boolean) => void;
}) {
  const [locale, setLocale] = useState(navigator.language);
  const [pack, setPack] = useState<Pack>();
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [revision, setRevision] = useState(0);
  const active = useRef<Recognition | null>(null);
  const generation = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    onBusy(listening || busy);
  }, [listening, busy, onBusy]);
  useEffect(() => () => {
    generation.current++;
    clearTimeout(timer.current);
    const engine = active.current;
    active.current = null;
    engine?.abort();
  }, []);
  useEffect(() => {
    const engine = localSpeech();
    if (!engine) return;
    const controller = new AbortController();
    let poll: number;
    async function check() {
      try {
        const status = await engine!.available({ langs: [locale], processLocally: true });
        if (controller.signal.aborted) return;
        setPack(status);
        if (status === "downloading") poll = window.setTimeout(check, 2000);
      } catch {
        if (!controller.signal.aborted) setError(tr("Could not check on-device speech support."));
      }
    }
    void check();
    return () => { controller.abort(); window.clearTimeout(poll); };
  }, [locale, revision]);

  async function install() {
    const engine = localSpeech();
    if (!engine || busy) return;
    const current = ++generation.current;
    setError(""); setBusy(true);
    try {
      if (!await engine.install({ langs: [locale], processLocally: true })) throw Error();
    } catch {
      if (current === generation.current) setError(tr("The speech pack could not be installed."));
    } finally {
      if (current === generation.current) { setBusy(false); setRevision(value => value + 1); }
    }
  }

  function start() {
    const Engine = localSpeech();
    if (!Engine || pack !== "available" || active.current) return;
    setError("");
    try {
      const speech = new Engine();
      speech.lang = locale;
      speech.processLocally = true;
      if (speech.processLocally !== true) throw Error();
      speech.continuous = true;
      speech.interimResults = true;
      const prefix = text.trim();
      active.current = speech;
      speech.onresult = e => {
        if (active.current !== speech) return;
        const phrase = Array.from(e.results, result => result[0]?.transcript || "").join(" ");
        setText((prefix + " " + phrase).trim().slice(0,32000));
      };
      speech.onend = () => {
        if (active.current !== speech) return;
        clearTimeout(timer.current);
        active.current = null;
        setListening(false);
      };
      speech.onerror = event => {
        if (active.current !== speech) return;
        setError(tr("On-device dictation stopped.") + " " + event.error);
        speech.onend?.();
      };
      speech.start();
      setListening(true);
      timer.current = window.setTimeout(() => speech.stop(), 60000);
    } catch {
      active.current = null;
      setListening(false);
      setError(tr("Could not start on-device dictation. Check your microphone and language pack."));
    }
  }

  return <>
    <p className="text-sm text-muted-foreground">{tr("Uses your default microphone and a local speech pack. Review the transcript before adding it to your draft.")}</p>
    <label className="grid gap-1 text-sm">{tr("Language")}
      <select className="rounded-lg bg-secondary px-3 py-2" value={locale} disabled={busy || listening}
        onChange={event => { setLocale(event.target.value); setPack(undefined); setError(""); }}>
        {locales.map(code => <option key={code} value={code}>{new Intl.DisplayNames(undefined, {type:"language"}).of(code)}</option>)}
      </select>
    </label>
    <div className="flex items-center justify-between gap-2 text-sm">
      <span role="status">{error || tr(listening ? "Listening…" : busy ? "Installing…" : pack ? labels[pack] : "Checking language…")}</span>
      {pack === "downloadable" && <Button variant="secondary" disabled={busy} onClick={install}>{tr("Install pack")}</Button>}
    </div>
    <textarea aria-label={tr("Transcript")} className="min-h-28 rounded-xl bg-secondary p-3 text-sm"
      value={text} onChange={event => setText(event.target.value)} readOnly={listening} maxLength={32000}/>
    <DialogFooter>
      <Button variant="ghost" onClick={close}>{tr("Cancel")}</Button>
      {listening ? <Button onClick={() => active.current?.stop()}><Square/>{tr("Stop")}</Button>
        : <Button variant={text ? "secondary" : "default"} disabled={disabled || pack !== "available" || busy} onClick={start}>
          <Mic/>{tr(text ? "Continue" : "Dictate")}</Button>}
      {!listening && text.trim() && <Button disabled={disabled} onClick={() => insert(text.trim())}>{tr("Add to draft")}</Button>}
    </DialogFooter>
  </>;
}
