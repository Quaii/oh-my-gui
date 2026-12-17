import { useEffect, useState } from "react";
import { get, post } from "@/lib/api";
import { hasNativeInterfaceLanguage, interfaceLanguageKey, tr } from "@/lib/language";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

type Inventory = { directory: string; snapshots: string[]; active: boolean; schedule?: { hours: number; next: number; error?: string } };
type Result = { scheduleId?: string; destination: string; count: number; counts: Record<string,number>; skipped: number; failed: number; foreignLayoutSessions?: number; preferences?: Record<string,unknown> };
import { backupPreferences, keys } from "@/lib/backup-preferences";
const labels: Record<string,string> = { sessions: "Saved chats", settings: "Pi settings and instructions", prompts: "Prompts", skills: "Skills", interface: "Interface preferences and profiles" };
const endpoint = "/api/backups";

export function BackupPanel() {
  const [inventory, setInventory] = useState<Inventory>();
  const [name, setName] = useState("new");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error,setError] = useState("");
  const [result,setResult] = useState("");
  const [busy,setBusy] = useState(false);
  const [hours,setHours] = useState("0");
  const [preview,setPreview] = useState<Result>();
  const [groups,setGroups] = useState<string[]>([]);
  const create = name === "new";
  const [open,setOpen] = useState(false);
  useEffect(() => {
    if (!open || busy || (!inventory?.active && !inventory?.schedule)) return;
    const id = window.setTimeout(() => void refresh(), inventory.active ? 2500 : 30000);
    return () => clearTimeout(id);
  }, [open,busy,inventory]);

  async function refresh() {
    try { setInventory(await get<Inventory>(endpoint)); }
    catch (e) { setError((e as Error).message); }
  }
  function clear() { setPreview(undefined); setGroups([]); setHours("0"); setPassword(""); setConfirm(""); setError(""); setResult(""); }
  async function run(action: "create" | "recover" | "preview" | "restore" | "stop") {
    if (busy) return;
    setBusy(true); setError(""); setResult("");
    try {
      const preferences = action === "create" ? backupPreferences() : undefined;
      const response = await post<Result>(endpoint, { action, name, password: action === "stop" ? undefined : password,
        groups, preferences, hours: Number(hours) });
      if (response.scheduleId || action === "stop") {
        try {
          if (response.scheduleId) sessionStorage.setItem("ompfe.backup-schedule", response.scheduleId);
          else sessionStorage.removeItem("ompfe.backup-schedule");
          window.dispatchEvent(new Event("omp:backup-schedule"));
        } catch { /* The original preferences remain available to the schedule. */ }
      }
      if (action === "preview") { setPreview(response); setGroups([]); return; }
      clear();
      if (action === "stop") setResult(tr("Scheduled backups stopped."));
      else if (action === "restore") {
        let restored = 0;
        let keptNativeLanguage = false;
        for (const key of keys) {
          const value = response.preferences?.[key];
          if (typeof value !== "string") continue;
          if (key === interfaceLanguageKey && await hasNativeInterfaceLanguage()) {
            keptNativeLanguage = true;
            continue;
          }
          if (localStorage.getItem(key) !== null) continue;
          try { localStorage.setItem(key,value); restored++; } catch { response.failed++; }
        }
        setResult([tr("Files restored") + " · " + response.count, tr("Preferences restored") + " · " + restored,
          tr("Skipped") + " · " + response.skipped, tr("Failed") + " · " + response.failed,
          ...(keptNativeLanguage ? [tr("Existing desktop interface language kept.")] : []),
          tr("Restart the app to load restored data.")].join("\n"));
      } else setResult(tr(create ? "Backup saved" : "Recovered to a separate folder") + " · " + response.count + " " + tr("files") + "\n" + response.destination);
      await refresh();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <details className="settings-card p-4" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (event.currentTarget.open) void refresh(); else clear();
  }}>
    <summary data-settings-target="local-backups" className="cursor-pointer text-sm font-medium">{tr("Local backups & recovery")}</summary>
    <div className="mt-4 grid min-w-0 gap-3 text-sm">
      <p className="text-muted-foreground">{tr("Back up saved chats, interface preferences, Pi settings, prompt and skill Markdown, activity and project policies. Project files, credential stores, installed packages and unsent drafts are excluded.")}</p>
      <p className="text-xs text-muted-foreground">{tr("Chats and settings can contain secrets. Keep the passphrase somewhere safe. Copy the complete snapshot folder to a second device for safekeeping.")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Select disabled={busy} value={name} onValueChange={v => { clear(); setName(v); }}>
          <SelectTrigger aria-label={tr("Choose backup")}><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="new">{tr("Create encrypted backup")}</SelectItem>
            {inventory?.snapshots.map(id => <SelectItem key={id} value={id}>
              {new Date(Number(id.split("-")[1])).toLocaleString()} · {id.slice(-6)}
            </SelectItem>)}
          </SelectContent>
        </Select>
        <Button size="sm" variant="ghost" disabled={busy} onClick={refresh}>{tr("Refresh")}</Button>
      </div>
      <p className="select-text break-all text-xs text-muted-foreground">{inventory?.directory}</p>
      {inventory?.schedule && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-secondary p-3">
        <span>{tr("Next backup")} · {new Date(inventory.schedule.next).toLocaleString()}</span>
        <Button size="sm" variant="outline" disabled={busy || inventory.active} onClick={() => run("stop")}>{tr("Stop schedule")}</Button>
        {inventory.schedule.error && <p role="alert">{tr(inventory.schedule.error)}</p>}
      </div>}
      {create && <>
        <Select disabled={busy} value={hours} onValueChange={setHours}>
          <SelectTrigger aria-label={tr("Repeat backup")}><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="0">{tr("Once")}</SelectItem><SelectItem value="1">{tr("Hourly")}</SelectItem>
            <SelectItem value="24">{tr("Daily")}</SelectItem><SelectItem value="168">{tr("Weekly")}</SelectItem>
          </SelectContent>
        </Select>
        {hours !== "0" && <p className="text-xs text-muted-foreground">{tr("Replaces any schedule. While the app is running, the passphrase stays in memory and backups wait for idle chats. The scheduling window refreshes interface preferences every minute when available. Older snapshots are kept.")}</p>}
      </>}
      {!create && <p>{tr("Recovery writes unencrypted copies to a new folder for review. Your active configuration and chats stay unchanged.")}</p>}
      <Input type="password" autoComplete="new-password" maxLength={512} value={password} disabled={busy}
        placeholder={tr("Passphrase · at least 12 characters")} aria-label={tr("Passphrase")} onChange={event => { setPassword(event.target.value); setPreview(undefined); }}/>
      {create && <Input type="password" autoComplete="new-password" value={confirm} maxLength={512} disabled={busy}
        placeholder={tr("Confirm passphrase")} aria-label={tr("Confirm passphrase")} onChange={event => setConfirm(event.target.value)}/>}
      {preview && <fieldset className="grid gap-2 rounded-xl bg-secondary p-3" disabled={busy}>
        <p>{tr("Restore missing files only. Select data from a trusted snapshot. Settings and skills can change how Pi runs.")}</p>
        <p className="text-xs">{tr("Preview checks the passphrase, archive index, and file sizes. File contents are verified when you restore or extract.")}</p>
        {!!preview.foreignLayoutSessions && <p className="text-xs">
          {tr("Saved chats in a different session directory layout:")} {preview.foreignLayoutSessions}.{" "}
          {tr("Choose Extract to folder to recover these chats separately.")}
        </p>}
        {Object.entries(preview.counts).map(([id,count]) => <label key={id} className="flex justify-between gap-2">
          {tr(labels[id])} · {count}
          <input type="checkbox" checked={groups.includes(id)} onChange={e => setGroups(e.target.checked ? [...groups,id] : groups.filter(g => g !== id))}/>
        </label>)}
        <p className="text-xs">{tr("Existing files and extraction-only entries, including databases")} · {preview.skipped} · {tr("Unavailable")} · {preview.failed}</p>
        <Button disabled={!groups.length} onClick={() => run("restore")}>{tr("Restore selected data")}</Button>
      </fieldset>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {result && <p role="status" className="select-text whitespace-pre-wrap break-all">{result}</p>}
      <Button className="justify-self-start" disabled={busy || inventory?.active || password.length < 12 || (create && confirm !== password)} onClick={() => run(create ? "create" : "recover")}>
        {tr(busy || inventory?.active ? "Working…" : create ? "Create backup" : "Extract to folder")}
      </Button>
      {!create && !preview && <Button variant="secondary" disabled={busy || inventory?.active || password.length < 12} onClick={() => run("preview")}>{tr("Preview restore")}</Button>}
    </div>
  </details>;
}
