import { localMessage, tr } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import { Check, Folder, LoaderCircle } from "lucide-react";
import { DesktopSetupFrame } from "./DesktopSetupFrame";
import { Button } from "./ui/button";
import { invoke } from "@tauri-apps/api/core";

const action = (action: "check" | "ready" | "close" | "uninstall") => invoke<string>("removal_action", { action });

export function DesktopUninstaller() {
  const [destination, setDestination] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState(false);
  const pending = useRef(false);

  async function close() {
    if (pending.current) return;
    try {
      await action("close");
    } catch (error) { setError(String(error)); }
  }

  async function load() {
    setError("");
    try {
      setDestination(await action("check"));
    } catch (error) { setError(String(error)); }
  }

  useEffect(() => {
    void load();
    void action("ready").catch(reason => setError(String(reason)));
    window.addEventListener("omp:close-requested", close);
    return () => {
      window.removeEventListener("omp:close-requested", close);
    };
  }, []);

  async function remove() {
    if (pending.current || !destination) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await action("uninstall");
      setRemoved(true);
    } catch (error) { setError(String(error)); }
    finally { pending.current = false; setBusy(false); }
  }

  return <DesktopSetupFrame steps={["Review", "Remove app", "Finish"]} current={removed ? 2 : busy ? 1 : 0}
    busy={busy} onCancel={close} panelClassName="desktop-installer">
    <section aria-live="polite">
      <h1>{removed ? tr("Oh My GUI was removed") : busy ? tr("Removing Oh My GUI…") : tr("Uninstall Oh My GUI?")}</h1>
      <p>{removed ? tr("Thanks for trying Oh My GUI. Your work will be here if you return.")
        : tr("This removes the desktop application and its shortcuts for your Windows account.")}</p>
      <div className="desktop-setup-inset">
        <h2 className="flex items-center gap-2">
          {busy ? <LoaderCircle className="size-4 motion-safe:animate-spin" /> : removed ? <Check className="size-4" /> : <Folder className="size-4" />}
          {removed ? tr("Your data is still on this device") : tr("What stays on this device")}
        </h2>
        <p>{tr("Project files, Pi chats, provider connections, settings and the downloaded Pi runtime.")}</p>
      </div>
      {!removed && <p className="desktop-path" title={destination}>{destination || (error ? "" : tr("Checking installation…"))}</p>}
      {error && <div role="alert" className="desktop-installer-error wrap-anywhere">{localMessage(error)}</div>}
    </section>
    <footer>
      {!removed && <Button variant="ghost" disabled={busy} onClick={close}>{tr("Cancel")}</Button>}
      {removed ? <Button onClick={close}>{tr("Close")}</Button> : !destination && error
        ? <Button onClick={load}>{tr("Check again")}</Button>
        : <Button variant="destructive" disabled={busy || !destination} onClick={remove}>{busy ? tr("Removing…") : tr("Uninstall")}</Button>}
    </footer>
  </DesktopSetupFrame>;
}

