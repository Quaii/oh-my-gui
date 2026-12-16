import { localMessage, tr } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, PlugZap } from "lucide-react";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "../ui/dialog";
import { ProviderIcon } from "../ProviderIcon";
import { api, post } from "../../lib/api";
import type { LoginMethod, LoginState, ProviderAccount, ProviderCheck, ProviderStatus } from "../../../../shared/provider-login";

export type LoginProvider = ProviderStatus;
const endpoint = "/api/providers/login";
const cancel = (id: string) => void post(endpoint, { action: "cancel", id }).catch(() => {});

export function ProviderAccounts({ provider, chatKey, onCredentialsChanged }: {
  provider: LoginProvider;
  chatKey?: string;
  onCredentialsChanged: () => void;
}) {
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<ProviderCheck>();
  const [checkError, setCheckError] = useState("");
  const [method, setMethod] = useState<LoginMethod>();
  const [selection, setSelection] = useState<{ account: ProviderAccount; action: "activate" | "rename" | "forget" }>();
  const [name, setName] = useState("");
  const [replace, setReplace] = useState(false);
  const accounts = provider.accounts ?? [];
  const activeAccount = accounts.find(account => account.active);
  const expected = activeAccount?.id ?? "";
  const [logoutTarget, setLogoutTarget] = useState<ProviderAccount>();
  const [state, setState] = useState<LoginState>();
  const [busy, setBusy] = useState(false);
  const [misses, setMisses] = useState(0);
  const [error, setError] = useState("");
  const [value, setValue] = useState("");
  const request = useRef(0);
  const checkVersion = useRef(0);
  const active = useRef("");
  const startingLogout = useRef(false);
  const prompt = state?.prompt;
  const stored = provider.source === "stored";
  const signedIn = stored && provider.usingOAuth;
  const source = signedIn ? "Signed in" : stored ? "Saved key" : provider.source === "environment" ? "Environment"
    : provider.source?.startsWith("models_json") ? "models.json" : "Configured";
  const disconnect = signedIn ? "Sign out" : "Remove key";
  const logoutLabel = logoutTarget?.type === "oauth" ? "Sign out" : "Remove key";
  const logoutTargetChanged = method === "logout" && (!logoutTarget || !stored || logoutTarget.id !== expected);

  function stop() {
    request.current++;
    if (active.current) cancel(active.current);
    active.current = "";
  }
  useEffect(() => stop, []);
  function close() {
    stop();
    setState(undefined);
    setMethod(undefined);
    setLogoutTarget(undefined);
    setSelection(undefined);
    setName("");
    setReplace(false);
    setValue("");
    setError("");
    setBusy(false);
    setMisses(0);
  }
  async function send(action: "start" | "answer" | "poll", selected?: LoginMethod, answer?: string) {
    const logoutStart = action === "start" && selected === "logout";
    if (logoutStart) {
      if (logoutTargetChanged || startingLogout.current || active.current) return;
      startingLogout.current = true;
    }
    const version = ++request.current;
    if (action !== "poll") setBusy(true);
    setError("");
    try {
      const body = action === "start"
        ? { action, provider: provider.id, method: selected, key: chatKey, expected: selected === "logout" ? logoutTarget?.id : expected,
          accountName: selected === "logout" || replace ? undefined : name.trim() }
        : { action, id: active.current, promptId: prompt?.id, value: answer };
      const result = action === "poll" ? await api<LoginState>(endpoint, {
        method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(8000)
      }) : await post<LoginState>(endpoint, body);
      if (version !== request.current) {
        if (action === "start" && result.status === "pending") cancel(result.id);
        return;
      }
      setMisses(0);
      active.current = result.status === "pending" ? result.id : "";
      if (result.status === "done") {
        close();
        onCredentialsChanged();
        return;
      }
      if (result.prompt?.id !== prompt?.id) setValue("");
      setState(result);
      if (result.status === "error") setError(result.message || "Connection failed.");
    } catch (e) {
      if (version === request.current) {
        // Polling is read-only. Retrying a status check must never restart
        // sign-in or re-submit a response to an authentication prompt.
        if (action === "poll" && misses < 4) setMisses(misses + 1);
        else setError(e instanceof Error ? e.message : "Could not reach Pi.");
      }
    } finally {
      if (logoutStart) startingLogout.current = false;
      if (version === request.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (state?.status !== "pending" || busy || error) return;
    const timer = setTimeout(() => void send("poll"), 750 * 2 ** Math.min(misses, 3));
    return () => clearTimeout(timer);
  }, [state, busy, error, misses]);

  useEffect(() => {
    setChecked(undefined);
    setCheckError("");
    setChecking(false);
    return () => { checkVersion.current++; };
  }, [provider.id, chatKey, provider.authenticated, provider.usingOAuth, expected]);

  async function checkConnection() {
    const version = ++checkVersion.current;
    setChecking(true);
    setChecked(undefined);
    setCheckError("");
    try {
      const result = await post<ProviderCheck>("/api/providers/check", { key: chatKey, provider: provider.id });
      if (checkVersion.current === version) setChecked(result);
    } catch (e) {
      if (checkVersion.current === version) setCheckError((e as Error).message);
    } finally {
      if (checkVersion.current === version) setChecking(false);
    }
  }

  async function editAccount() {
    if (!selection || busy) return;
    const version = ++request.current;
    setBusy(true);
    setError("");
    try {
      await post("/api/providers/accounts", { key: chatKey, provider: provider.id, expected,
        id: selection.account.id, action: selection.action, name });
      if (version === request.current) {
        close();
        onCredentialsChanged();
      }
    } catch (e) {
      if (version === request.current) setError((e as Error).message);
    } finally {
      if (version === request.current) setBusy(false);
    }
  }
  function open(next: LoginMethod, replacing = false) {
    checkVersion.current++;
    setChecked(undefined);
    setCheckError("");
    setChecking(false);
    setMethod(next);
    setLogoutTarget(next === "logout" ? activeAccount : undefined);
    setReplace(replacing);
    setName(accounts.length ? "" : "Default");
  }
  return <div className="provider-account-card settings-card">
    <div className="flex flex-wrap items-center gap-3">
      <ProviderIcon provider={provider.id} className="size-6" />
      <div className="min-w-32 flex-1">
        <div className="setting-label wrap-anywhere">{provider.name}</div>
        <div className="text-xs text-muted-foreground wrap-anywhere">{provider.id}{provider.extension && tr(" · Extension")}</div>
        {provider.authenticated && <div className="mt-1 text-xs text-muted-foreground">
          {stored && localMessage(source) + " · "}
          {provider.modelCount > 0 ? provider.modelCount + " " + tr("registered models") : tr("No registered models. Reload the session or check the provider.")}
        </div>}
      </div>
      {provider.authenticated && !stored && <Badge variant="secondary">{localMessage(source)}</Badge>}
      <div className="provider-actions flex flex-wrap items-center gap-2">
        {provider.authenticated && <Button size="sm" variant="ghost" disabled={checking || !!method} onClick={() => void checkConnection()}
          title={tr("Check credentials and refresh supported catalogs without sending a prompt")}
          aria-label={tr("Check connection") + " · " + provider.name}>
          {checking ? <Loader2 className="animate-spin"/> : <PlugZap/>}{tr("Check")}
        </Button>}
        {signedIn && provider.oauth && <Button size="sm" variant="outline" onClick={() => open("oauth")}>{tr("Add account")}</Button>}
        {provider.oauth && !signedIn && <Button size="sm" variant="outline" title={tr(provider.loginLabel || "Sign in")} aria-label={tr(provider.loginLabel || "Sign in")+" · "+provider.name} onClick={() => open("oauth")}>{tr("Sign in")}</Button>}
        {provider.apiKey && <Button size="sm" variant={provider.oauth && !signedIn ? "ghost" : "outline"} onClick={() => open("api_key")}>
          {tr(stored && !signedIn ? "Add key" : "API key")}
        </Button>}
        {stored && (signedIn ? provider.oauth : provider.apiKey) && <Button size="sm" variant="ghost"
          onClick={() => open(signedIn ? "oauth" : "api_key", true)}>{tr(signedIn ? "Sign in again" : "Replace key")}</Button>}
        {stored && <Button size="sm" variant="ghost" disabled={!activeAccount} onClick={() => open("logout")}>{tr(disconnect)}</Button>}
        {!provider.authenticated && !provider.oauth && !provider.apiKey && <span className="text-xs text-muted-foreground">{tr("Managed by Pi")}</span>}
      </div>
      {accounts.length > 0 && <div className="col-span-full grid w-full min-w-0 gap-1">
        {accounts.some(account => !account.active) && <span className="text-xs text-muted-foreground">
          {provider.protectedArchive ? tr("Inactive accounts are encrypted for this Windows user.") : tr("Inactive accounts are stored in a local file without encryption.")}
        </span>}
        {accounts.map(account => <div key={account.id} className="flex flex-wrap items-center gap-1 border-t pt-2">
          <div className="min-w-20 flex-1 text-xs wrap-anywhere">
            <div className="font-medium">{account.name}</div>
            <span className="text-muted-foreground">{account.type === "oauth" ? "OAuth" : tr("API key")}
              {account.active && " · " + tr("Active")}</span>
          </div>
          {!account.active && <Button size="sm" variant="outline" onClick={() => setSelection({ account, action: "activate" })}>{tr("Switch")}</Button>}
          <Button size="sm" variant="ghost" onClick={() => { setName(account.name); setSelection({ account, action: "rename" }); }}>{tr("Rename")}</Button>
          {!account.active && <Button size="sm" variant="ghost" onClick={() => setSelection({ account, action: "forget" })}>{tr("Remove")}</Button>}
        </div>)}
      </div>}
    </div>
    {checkError && <p role="alert" className="mt-2 text-xs text-destructive">{localMessage(checkError)}</p>}
    {checked && <p role="status" className="mt-2 text-xs text-muted-foreground">
      {checked.type === "oauth" ? tr("OAuth configured") : tr("API credentials configured")} · {checked.models} {tr("available models")}.{" "}
      {checked.dynamic ? tr("Pi refreshed the catalog.") : tr("This provider lists models locally. Network access was not verified.")}
      {" "}{tr("No generation was requested.")} {checked.elapsedMs} ms.
      {!checked.models && <span className="block">{tr("No models available. Review model access and reload the provider catalog.")}</span>}
      {checked.missingRates > 0 && <span className="block">{tr("Models with zero or missing token rates")} · {checked.missingRates}</span>}
    </p>}
    <Dialog open={!!selection} onOpenChange={next => { if (!next && !busy) close(); }}>
      {selection && <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{selection.account.name} · {provider.name}</DialogTitle>
          <DialogDescription>{tr(selection.action === "activate" ? "Use this account for all chats and the Pi CLI on this device? Your current saved connection will remain available."
            : selection.action === "forget" ? "Remove this inactive account and its saved credentials from this device?"
            : "Choose a name to identify this account on this device.")}</DialogDescription>
        </DialogHeader>
        {selection.action === "rename" && <Input autoFocus maxLength={64} value={name} onChange={event => setName(event.target.value)} aria-label={tr("Account name")} />}
        {error && <p role="alert" className="text-sm text-destructive">{localMessage(error)}</p>}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={close}>{tr("Cancel")}</Button>
          <Button variant={selection.action === "forget" ? "destructive" : "default"} disabled={busy || (selection.action === "rename" && !name.trim())}
            onClick={() => void editAccount()}>{tr(selection.action === "activate" ? "Switch account" : selection.action === "forget" ? "Remove" : "Rename")}</Button>
        </DialogFooter>
      </DialogContent>}
    </Dialog>
    <Dialog open={!!method} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{method === "logout" ? localMessage(logoutLabel) : method === "oauth" ? tr(replace ? "Sign in again" : "Add account") : tr("API key")} · {provider.name}{logoutTarget && " · " + logoutTarget.name}</DialogTitle>
          <DialogDescription>{method === "logout" ? tr("Remove this saved connection from Pi on this device?")
            : replace ? tr("Connecting replaces this provider’s saved login for all chats and the Pi CLI on this device. Choose the new account when signing in.")
            : tr("The new account becomes active for all chats and the Pi CLI on this device. Previous saved accounts stay available.")}</DialogDescription>
        </DialogHeader>
        {logoutTargetChanged && !state && !busy && <p role="status" className="text-sm text-muted-foreground">{tr("The active account changed. Close this dialog and review the current account.")}</p>}
        {!state && !replace && method !== "logout" && <label className="grid gap-2 text-sm">{tr("Account name")}
          <Input autoFocus autoComplete="off" maxLength={64} value={name} onChange={event => setName(event.target.value)} disabled={busy} />
        </label>}
        {error ? <p role="alert" className="text-sm text-destructive">{localMessage(error)}</p> : <>
          {state?.message && <p className="text-sm whitespace-pre-wrap break-words">{state.message}</p>}
          {state?.code && <code className="select-all rounded-lg bg-secondary px-4 py-3 text-center text-lg tracking-widest">{state.code}</code>}
          {state?.links?.filter(link => /^https:\/\//i.test(link.url)).map(link =>
            <Button asChild key={link.url}><a href={link.url} target="_blank" rel="noopener noreferrer">
              {link.label || tr("Open provider")} <ExternalLink className="size-4"/>
            </a></Button>)}
          {misses > 0 && <p role="status" className="text-sm text-muted-foreground">{tr("Connection interrupted. Checking sign-in status again…")}</p>}
          {state?.progress && <p role="status" className="text-sm text-muted-foreground">{state.progress}</p>}
          {prompt && <div key={prompt.id} className="grid gap-2">
            <label className="text-sm font-medium" htmlFor={prompt.id}>{prompt.message}</label>
            {prompt.options ? prompt.options.map(option => <Button key={option.id} variant="outline" disabled={busy}
              className="h-auto flex-col items-start whitespace-normal py-3 text-left" onClick={() => void send("answer", method, option.id)}>
              {localMessage(option.label)}{option.description && <span className="text-xs text-muted-foreground">{option.description}</span>}
            </Button>) : <form className="flex gap-2" onSubmit={event => {
              event.preventDefault();
              if (value.trim() && !busy) void send("answer", method, value);
            }}>
              <Input id={prompt.id} autoFocus autoComplete="off" spellCheck={false}
                type={prompt.type === "text" ? "text" : "password"} placeholder={prompt.placeholder}
                value={value} onChange={event => setValue(event.target.value)} />
              <Button disabled={busy || !value.trim()} type="submit">{method === "api_key" ? tr("Save key") : tr("Continue")}</Button>
            </form>}
          </div>}
          {method === "logout" && (busy || state?.status === "pending") && <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin"/>{tr("Removing…")}
          </span>}
          {(state || busy) && !prompt && method !== "logout" && !state?.progress && <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin"/>{state?.links ? tr("Waiting for sign-in…") : tr("Connecting…")}</span>}
        </>}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{error ? tr("Close") : tr("Cancel")}</Button>
          {method && method !== "logout" && !state && !error && <Button disabled={busy || (!replace && !name.trim())} onClick={() => void send("start", method)}>
            {tr(method === "oauth" ? "Continue to sign-in" : "Continue")}
          </Button>}
          {method === "logout" && !state && !error && <Button variant="destructive" disabled={busy || logoutTargetChanged} onClick={() => void send("start", method)}>{localMessage(logoutLabel)}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
