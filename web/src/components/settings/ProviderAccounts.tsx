import { useState } from "react";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { ProviderIcon } from "../ProviderIcon";
import { post, del } from "../../lib/api";

export type LoginProvider = { id: string; name: string; authenticated: boolean; source?: string; label?: string };

/**
 * Pi credentials are API keys stored in auth.json (literal, $ENV interpolation
 * or !command). OAuth/Radius flows are intentionally not offered.
 */
export function ProviderAccounts({
  provider,
  onCredentialsChanged,
}: {
  provider: LoginProvider;
  onCredentialsChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function save() {
    if (busy || !key.trim()) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await post("/api/providers", { provider: provider.id, key });
      setKey("");
      setSaved(true);
      onCredentialsChanged();
    } catch (error: any) {
      setError(error?.message ?? "Could not save the API key.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await del(`/api/providers?provider=${encodeURIComponent(provider.id)}`);
      setConfirmRemove(false);
      setSaved(false);
      onCredentialsChanged();
    } catch (error: any) {
      setError(error?.message ?? "Could not remove the stored key.");
    } finally {
      setBusy(false);
    }
  }

  const sourceLabel = provider.source === "environment" ? "Environment"
    : provider.source === "models_json_key" || provider.source === "models_json_command" ? "models.json"
    : provider.source === "stored" ? "Stored key"
    : provider.authenticated ? "Configured" : "No credential";

  return (
    <Collapsible className="provider-account-card settings-card" open={open} onOpenChange={next => { setOpen(next); setConfirmRemove(false); setError(""); }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ProviderIcon provider={provider.id} className="size-6" />
        <div className="min-w-0 flex-1">
          <div className="setting-label truncate">{provider.name}</div>
          <div className="font-mono text-[11px] text-muted-foreground">{provider.id}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <CollapsibleTrigger asChild>
            <Button size="xs" variant="ghost" className="provider-manage-trigger">
              {open ? "Hide API key" : "API key"}
            </Button>
          </CollapsibleTrigger>
          <div className="flex min-w-17 justify-end">
            {provider.authenticated
              ? <Badge className="rounded-md" title={provider.label}>{sourceLabel}</Badge>
              : <span className="text-xs text-muted-foreground">Not configured</span>}
          </div>
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-destructive" role="alert">{error}</p>}
      {saved && <p className="mt-2 text-xs text-muted-foreground" role="status">API key saved to auth.json. New sessions use it immediately.</p>}
      <CollapsibleContent className="space-y-3 pt-3">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Stored privately in <code>~/.pi/agent/auth.json</code>. A literal key, <code>$ENV_NAME</code> interpolation or <code>!command</code> output are all supported. Environment credentials are managed outside the GUI.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="password"
            value={key}
            onChange={e => setKey(e.target.value)}
            placeholder={provider.authenticated ? "Replace stored key…" : "API key, $ENV name or !command"}
            aria-label={`API key for ${provider.name}`}
            autoComplete="off"
            className="h-8 min-w-52 flex-1 font-mono text-[12.5px]"
            onKeyDown={e => { if (e.key === "Enter") void save(); }}
          />
          <Button size="sm" disabled={busy || !key.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save key"}</Button>
          {provider.authenticated && provider.source === "stored" && (confirmRemove ? (
            <>
              <span className="text-xs">Remove the stored key?</span>
              <Button size="xs" variant="destructive" disabled={busy} onClick={() => void remove()}>Remove</Button>
              <Button size="xs" variant="ghost" onClick={() => setConfirmRemove(false)}>Cancel</Button>
            </>
          ) : (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => setConfirmRemove(true)}>Remove key</Button>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
