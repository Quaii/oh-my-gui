import { localMessage, tr } from "@/lib/language";
import {LanguagePicker} from "./LanguagePicker";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { ArrowLeft, ArrowRight, Check, FolderPlus, KeyRound, LoaderCircle, MessageSquarePlus, RefreshCw, X } from "lucide-react";
import { Button } from "./ui/button";
import { ThemeSelector } from "./ui/theme-selector";
import { DesktopNotificationSettings } from "./settings/DesktopNotificationSettings";
import { OnboardingPreview } from "./OnboardingPreview";
import { usePiPresets } from "./PiPresets";
import { presets, type Feature } from "../../../shared/presets";
import { APP_THEMES, applyTheme, getTheme } from "../lib/theme";
import { get, post } from "../lib/api";
import { navigate } from "../lib/route";
import "./onboarding.css";

type Catalog = { count: number; providers: string[] };
type Destination = "workspace" | "chat" | "project" | "providers";
const steps = ["Appearance", "Pi tools", "Notifications", "Get started"];
const descriptions: Record<string, string> = {
  Essential: "Use Pi’s built-in tools without extras.",
  Recommended: "Add approval prompts, planning, checkpoints and task tracking.",
  "Power User": "Enable every extra, including parallel review and web guidance.",
  Custom: "Keep the individual tools you already selected.",
};
function presetName(selection: Feature[]) {
  return Object.keys(presets).find(name => presets[name].length === selection.length &&
    presets[name].every(key => selection.includes(key))) ?? "Custom";
}

export function Onboarding({ version, replay, onDone }: {
  version: string; replay: boolean; onDone: () => void;
}) {
  const [step, setStep] = useState(0);
  const [visited, setVisited] = useState(0);
  const [theme, setTheme] = useState(getTheme);
  const [catalog, setCatalog] = useState<Catalog | null>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [permissionPending, setPermissionPending] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const submitting = useRef(false);
  const returnFocus = useRef(document.activeElement);
  const tools = usePiPresets();
  const [custom, setCustom] = useState<Feature[] | null>(null);
  const busy = saving || permissionPending || tools.reloading;
  const last = step === steps.length - 1;
  const available = !!catalog?.count;
  const palette = APP_THEMES.find(option => option.value === theme) ?? APP_THEMES[0];
  const preset = tools.loaded ? presetName(tools.selected) : "Existing";

  useEffect(() => {
    if (tools.loaded && !tools.dirty && preset === "Custom") setCustom(tools.selected);
  }, [tools.loaded, tools.dirty, preset, tools.selected]);
  useEffect(() => {
    let active = true;
    setCatalog(undefined);
    get<Catalog>("/api/desktop/setup/models").then(data => {
      if (active) setCatalog(data);
    }).catch(() => { if (active) setCatalog(null); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  function go(next: number) {
    if (busy || (step === 1 && next > step && !tools.loaded && !tools.error)) return;
    setError("");
    setVisited(n => Math.max(n, next));
    setStep(next);
  }

  async function finish(destination: Destination, skip = false) {
    if (busy || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      if (!skip) await tools.save();
      if (!replay) await post("/api/desktop/setup", {});
      if (!skip && theme !== getTheme()) applyTheme(theme);
      if (destination === "providers") {
        localStorage.setItem("ompfe.settings.panel", "providers");
        window.dispatchEvent(new Event("omp:settings-panel"));
        navigate("/settings");
      }
      onDone();
      if (destination === "project" || destination === "chat") {
        window.dispatchEvent(new CustomEvent("omp:setup-start", { detail: destination }));
      }
    } catch (reason) {
      submitting.current = false;
      setSaving(false);
      setError((reason as Error).message);
    }
  }

  function cancel() {
    if (busy || submitting.current) return;
    if (replay) onDone();
    else void post("/api/desktop/window", { action: "close-confirmed" }).catch(reason => setError(reason.message));
  }
  useEffect(() => {
    window.addEventListener("omp:close-requested", cancel);
    return () => window.removeEventListener("omp:close-requested", cancel);
  }, [busy, replay, onDone]);

  const title = [
    "Choose your theme",
    "How should Pi work?",
    "Desktop notifications",
    available ? "Your workspace is ready" : catalog === undefined ? "Checking your models…" : catalog === null ? "Check your providers" : "Connect a provider",
  ][step];
  const description = [
    "Preview a theme here. Change it later in Settings → Appearance.",
    "Choose a starting point for new chats. Adjust individual tools in Settings → Pi presets.",
    "Keep working in another window while Pi runs. The tray shows which chats need you.",
    available ? "We found your Pi configuration. New chats use the same provider accounts and settings as Pi on this device." :
      "In Providers, sign in with a supported account, add an API key or connect a local model.",
  ][step];

  return <Dialog.Root open onOpenChange={open => { if (!open) cancel(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="intro-overlay" />
      <Dialog.Content className="intro-dialog" aria-busy={busy}
        onOpenAutoFocus={event => { event.preventDefault(); heading.current?.focus(); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const target = returnFocus.current;
          if (replay && target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
        }}
        onInteractOutside={event => event.preventDefault()}
        onKeyDown={event => {
          if (event.key === "Enter" && event.target === heading.current && !last) {
            event.preventDefault();
            go(step + 1);
          }
        }}
        onEscapeKeyDown={event => {
          event.preventDefault();
          if (step) go(step - 1);
          else if (replay) cancel();
        }}>
        <OnboardingPreview step={step} palette={palette} selected={tools.selected} preset={preset} version={version} />
        <div className="intro-form">
          <header onMouseDown={event => {
            if (window.__OMP_CUSTOM_CHROME__ && event.button === 0 && !(event.target as Element).closest("button"))
              void post("/api/desktop/window", { action: "drag" }).catch(() => {});
          }}>
            <nav aria-label={tr("Setup progress")}>
              {steps.map((name, index) => <button key={name} disabled={busy || index > visited}
                aria-label={localMessage(name)} title={localMessage(name)} aria-current={index === step ? "step" : undefined}
                data-filled={index <= step} onClick={() => go(index)} />)}
            </nav>
            <span className="min-w-0 truncate">{step + 1} / {steps.length} · {tr(steps[step])}</span>
            {step===0 && <LanguagePicker compact/>}
            <Button className="ml-auto" variant="ghost" size="icon-sm" disabled={busy} onClick={cancel}
              aria-label={replay ? tr("Cancel setup") : tr("Exit Oh My GUI")} title={replay ? tr("Cancel setup") : tr("Exit Oh My GUI")}><X /></Button>
          </header>
          <div className="intro-page" key={step}>
            <Dialog.Title ref={heading} tabIndex={-1}>{localMessage(title)}</Dialog.Title>
            <Dialog.Description>{localMessage(description)}</Dialog.Description>
            {step === 0 && <ThemeSelector className="intro-themes grid grid-cols-4" itemClassName="w-full"
              themes={APP_THEMES} value={theme} onChange={setTheme} disabled={busy} />}
            {step === 1 && <div className="intro-options" role="group" aria-label={tr("Pi presets")}>
              {!tools.loaded ? tools.error ? <>
                <p role="alert">{tr("Couldn’t load your tools. Continue to keep your current settings.")}</p>
                <Button variant="outline" onClick={tools.retry}><RefreshCw />{tr("Retry")}</Button>
              </> : <p role="status">{tr("Loading your tools…")}</p> :
              [...Object.entries(presets), ...((custom || preset === "Custom") ?
                [["Custom", custom ?? tools.selected] as const] : [])].map(([name, keys]) =>
                <button key={name} type="button" aria-pressed={preset === name} disabled={busy}
                  onClick={() => tools.setSelected(keys)}>
                  <span><strong>{localMessage(name)}</strong><small>{localMessage(descriptions[name])}</small></span>
                  <i>{preset === name && <Check size={12} strokeWidth={3} />}</i>
                </button>)}
            </div>}
            {step === 2 && <>
              <DesktopNotificationSettings compact onBusy={setPermissionPending} />
              <p className="intro-note">{tr("This switch takes effect immediately. You can change it later in Settings → General.")}</p>
            </>}
            {last && <>
              <div className="intro-models">
                <div role="status">
                  <strong>{catalog === undefined ? tr("Reading Pi’s model list…") : !catalog ? tr("Couldn’t load the model list") :
                    available ? `${tr("Configured models")}: ${catalog.count}` : tr("No models configured yet")}</strong>
                  <small title={catalog?.providers.join(", ")}>{available ? catalog?.providers.join(", ") : tr("No model requests are sent during setup.")}</small>
                </div>
                <Button disabled={busy || catalog === undefined} variant="ghost" size="icon-sm" title={tr("Refresh models")}
                  aria-label={tr("Refresh models")} onClick={() => setAttempt(n => n + 1)}>
                  <RefreshCw className={catalog === undefined ? "motion-safe:animate-spin" : ""} />
                </Button>
              </div>
              {available && <p className="intro-note">{tr("Setup checks your local model list without sending a prompt. Open Providers to change accounts or reconnect.")}</p>}
              <div className="intro-actions">
                {available && <Button variant="outline" disabled={busy} onClick={() => finish("chat")}><MessageSquarePlus />{tr("New chat")}</Button>}
                {available && <Button variant="outline" disabled={busy} onClick={() => finish("project")}><FolderPlus />{tr("New project")}</Button>}
                <Button variant={available ? "ghost" : "default"} disabled={busy || catalog === undefined} onClick={() => finish("providers")}><KeyRound />{tr("Open Providers")}</Button>
              </div>
            </>}
          </div>
          {(error || (tools.loaded && tools.error)) && <div>
            <p className="intro-error" role="alert">{localMessage(error || tools.error)}</p>
            {tools.loaded && tools.error && <Button variant="outline" disabled={busy}
              onClick={() => {setError(""); tools.retry();}}>{tr("Discard preset changes and reload")}</Button>}
          </div>}
          <footer>
            {step ? <Button variant="ghost" disabled={busy} onClick={() => go(step - 1)}><ArrowLeft />{tr("Back")}</Button> :
              <Button variant="ghost" disabled={busy} onClick={replay ? cancel : () => finish("workspace", true)}>
                {replay ? tr("Cancel") : tr("Skip setup")}
              </Button>}
            <Button disabled={busy || (step === 1 && !tools.loaded && !tools.error)}
              variant={last && !available ? "outline" : "default"} onClick={() => last ? finish("workspace") : go(step + 1)}>
              {saving ? <><LoaderCircle className="motion-safe:animate-spin" />{tr("Saving…")}</> :
                <>{last ? replay ? tr("Save and close") : tr("Open workspace") : tr("Continue")}<ArrowRight /></>}
            </Button>
          </footer>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

