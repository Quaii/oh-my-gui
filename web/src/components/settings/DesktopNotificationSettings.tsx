import { localMessage, tr } from "@/lib/language";
import { useEffect, useState } from "react";
import { get, post } from "@/lib/api";
import { eventLabels, type NotificationKind, type NotificationOptions } from "../../../../shared/notification-options";
import { Group, Toggle } from "./Controls";

type NotificationStatus = {
  options: NotificationOptions;
  enabled: boolean;
  permission: "granted" | "prompt" | "denied" | "unavailable";
};

const endpoint = "/api/desktop/notifications";

export function DesktopNotificationSettings({ compact = false, onBusy }: { compact?: boolean; onBusy?: (busy: boolean) => void } = {}) {
  const [status, setStatus] = useState<NotificationStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (busy) return;
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const next = await get<NotificationStatus>(endpoint);
        if (active) { setStatus(next); setError(""); }
      } catch (error) {
        if (active) setError((error as Error).message);
      } finally { loading = false; }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [busy]);

  async function toggle(enabled: boolean) {
    setBusy(true);
    onBusy?.(true);
    setError("");
    try {
      setStatus(await post<NotificationStatus>(endpoint, { enabled }));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }

  const options = status?.options;
  async function change(patch: Partial<NotificationOptions>) {
    if (busy || !options) return;
    setBusy(true);
    setError("");
    try {
      const next = await post<Pick<NotificationStatus, "options">>(endpoint, { options: { ...options, ...patch } });
      setStatus(current => current && ({ ...current, ...next }));
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  const unavailable = status?.permission === "unavailable";
  const denied = status?.permission === "denied";

  const row = <>
    <div className="setting-row flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium">{tr("Agent activity")}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {busy ? tr("Updating notifications…") : !status && !error ? tr("Checking notification settings…") : tr("Get an alert when Pi needs input, finishes or encounters an error while you’re away. Alerts omit message content.")}
        </p>
        {denied && <p className="mt-1 text-xs text-muted-foreground">
          {tr("Allow notifications for Oh My GUI in macOS System Settings → Notifications.")}
        </p>}
        {unavailable && <p className="mt-1 text-xs text-muted-foreground">{tr("Notifications are unavailable in this build.")}</p>}
        {error && <p role="alert" className="mt-1 text-xs text-destructive">{localMessage(error)}</p>}
      </div>
      <Toggle label={tr("Agent activity notifications")} value={!!status?.enabled} disabled={!status || busy || denied || unavailable}
        onChange={toggle} />
    </div>
    {!compact && options && /Windows/i.test(navigator.userAgent) &&
      <div className="setting-row flex items-center justify-between gap-4">
        <div><p className="text-sm">{tr("Keep awake during work")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{tr("Delay automatic sleep while Pi is working or a background job is running. The display can still turn off.")}</p></div>
        <Toggle label={tr("Keep awake during work")} value={options.keepAwake} disabled={busy} onChange={keepAwake => change({ keepAwake })}/>
      </div>}
    {!compact && status?.enabled && options && <>
      <div className="setting-row flex items-center justify-between gap-4">
        <div><p className="text-sm">{tr("Notification sound")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{tr("Request the system alert sound. Your device’s sound settings still apply.")}</p></div>
        <Toggle label={tr("Notification sound")} value={options.sound} disabled={busy} onChange={sound => change({ sound })}/>
      </div>
      {/Windows/i.test(navigator.userAgent) && <div className="setting-row flex items-center justify-between gap-4">
        <span className="text-sm">{tr("Flash the taskbar when the window is in the background")}</span>
        <Toggle label={tr("Flash the taskbar")} value={options.taskbar} disabled={busy} onChange={taskbar => change({ taskbar })}/>
      </div>}
      {(Object.keys(eventLabels) as NotificationKind[]).map(kind => <div key={kind} className="setting-row flex items-center justify-between gap-4">
        <span className="text-sm">{tr(eventLabels[kind])}</span>
        <Toggle label={tr(eventLabels[kind])} value={!options.muted.includes(kind)} disabled={busy}
          onChange={enabled => change({ muted: enabled ? options.muted.filter(item => item !== kind) : [...options.muted, kind] })}/>
      </div>)}
      <div className="setting-row flex flex-wrap items-center justify-between gap-4">
        <div><p className="text-sm">{tr("Quiet hours")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{tr("Silence desktop alerts during these hours in your local time.")}</p></div>
        <div className="flex items-center gap-2">
          {options.quiet && (["start", "end"] as const).map(field => <input type="time" key={field + options[field]}
            aria-label={tr(field === "start" ? "Quiet hours start" : "Quiet hours end")} disabled={busy}
            className="rounded-lg bg-secondary px-2 py-1 text-sm" defaultValue={options[field]}
            onBlur={event => {
              const value = event.currentTarget.value;
              event.currentTarget.value = options[field];
              if (value && value !== options[field]) void change({ [field]: value });
            }}/>)}
          <Toggle label={tr("Quiet hours")} value={options.quiet} disabled={busy} onChange={quiet => change({quiet})}/>
        </div>
      </div>
    </>}
  </>;
  return compact ? <div className="desktop-setup-inset">{row}</div> : <Group title={tr("Desktop notifications")}>{row}</Group>;
}
