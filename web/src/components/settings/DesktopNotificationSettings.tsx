import { localMessage, tr } from "@/lib/language";
import { useEffect, useState } from "react";
import { get, post } from "@/lib/api";
import { Group, Toggle } from "./Controls";

type NotificationStatus = {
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
  </>;
  return compact ? <div className="desktop-setup-inset">{row}</div> : <Group title={tr("Desktop notifications")}>{row}</Group>;
}
