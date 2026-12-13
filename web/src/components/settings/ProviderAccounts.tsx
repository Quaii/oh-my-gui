import { localMessage, tr } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "../ui/dialog";
import { ProviderIcon } from "../ProviderIcon";
import { post } from "../../lib/api";
import type { LoginMethod, LoginState, ProviderStatus } from "../../../../shared/provider-login";

export type LoginProvider = ProviderStatus;
const endpoint = "/api/providers/login";
const cancel = (id: string) => void post(endpoint, { action: "cancel", id }).catch(() => {});

export function ProviderAccounts({ provider, chatKey, onCredentialsChanged }: {
  provider: LoginProvider;
  chatKey?: string;
  onCredentialsChanged: () => void;
}) {
  const [method, setMethod] = useState<LoginMethod>();
  const [state, setState] = useState<LoginState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [value, setValue] = useState("");
  const request = useRef(0);
  const active = useRef("");
  const prompt = state?.prompt;
  const stored = provider.source === "stored";
  const signedIn = stored && provider.usingOAuth;
  const source = signedIn ? "Signed in" : stored ? "Saved key" : provider.source === "environment" ? "Environment"
    : provider.source?.startsWith("models_json") ? "models.json" : "Configured";
  const disconnect = signedIn ? "Sign out" : "Remove key";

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
    setValue("");
    setError("");
    setBusy(false);
  }
  async function send(action: "start" | "answer" | "poll", selected?: LoginMethod, answer?: string) {
    const version = ++request.current;
    if (action !== "poll") setBusy(true);
    setError("");
    try {
      const result = await post<LoginState>(endpoint, action === "start"
        ? { action, provider: provider.id, method: selected, key: chatKey }
        : { action, id: active.current, promptId: prompt?.id, value: answer });
      if (version !== request.current) {
        if (action === "start" && result.status === "pending") cancel(result.id);
        return;
      }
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
      if (version === request.current) setError(e instanceof Error ? e.message : "Could not reach Pi.");
    } finally {
      if (version === request.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (state?.status !== "pending" || busy || error) return;
    const timer = setTimeout(() => void send("poll"), 750);
    return () => clearTimeout(timer);
  }, [state, busy, error]);

  function open(next: LoginMethod) {
    setMethod(next);
    if (next !== "logout") void send("start", next);
  }
  return <div className="provider-account-card settings-card">
    <div className="flex flex-wrap items-center gap-3">
      <ProviderIcon provider={provider.id} className="size-6" />
      <div className="min-w-32 flex-1">
        <div className="setting-label wrap-anywhere">{provider.name}</div>
        <div className="text-xs text-muted-foreground wrap-anywhere">{provider.id}{provider.extension && tr(" · Extension")}</div>
      </div>
      {provider.authenticated && !stored && <Badge variant="secondary">{localMessage(source)}</Badge>}
      <div className="provider-actions flex flex-wrap items-center gap-2">
        {provider.oauth && !signedIn && <Button size="sm" variant="outline" title={tr(provider.loginLabel || "Sign in")} aria-label={tr(provider.loginLabel || "Sign in")+" · "+provider.name} onClick={() => open("oauth")}>{tr("Sign in")}</Button>}
        {provider.apiKey && <Button size="sm" variant={provider.oauth && !signedIn ? "ghost" : "outline"} onClick={() => open("api_key")}>
          {tr(stored && !signedIn ? "Replace key" : "API key")}
        </Button>}
        {stored && <Button size="sm" variant="ghost" onClick={() => open("logout")}>{tr(disconnect)}</Button>}
        {!provider.authenticated && !provider.oauth && !provider.apiKey && <span className="text-xs text-muted-foreground">{tr("Managed by Pi")}</span>}
      </div>
    </div>
    <Dialog open={!!method} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{method === "logout" ? localMessage(disconnect) : method === "oauth" ? tr("Sign in") : tr("API key")} · {provider.name}</DialogTitle>
          <DialogDescription>{method === "logout" ? tr("Remove this saved connection from Pi on this device?")
            : stored ? tr("Connecting replaces the saved connection for this provider.")
            : method === "oauth" ? tr("Complete sign-in with your provider. Pi saves the connection on this device.")
            : tr("Pi saves your key on this device.")}</DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-sm text-destructive">{localMessage(error)}</p> : <>
          {state?.message && <p className="text-sm whitespace-pre-wrap break-words">{state.message}</p>}
          {state?.code && <code className="select-all rounded-lg bg-secondary px-4 py-3 text-center text-lg tracking-widest">{state.code}</code>}
          {state?.links?.filter(link => /^https:\/\//i.test(link.url)).map(link =>
            <Button asChild key={link.url}><a href={link.url} target="_blank" rel="noopener noreferrer">
              {link.label || tr("Open provider")} <ExternalLink className="size-4"/>
            </a></Button>)}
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
          {!prompt && method !== "logout" && !state?.progress && <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin"/>{state?.links ? tr("Waiting for sign-in…") : tr("Connecting…")}</span>}
        </>}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{error ? tr("Close") : tr("Cancel")}</Button>
          {method === "logout" && !error && <Button variant="destructive" disabled={busy} onClick={() => void send("start", method)}>{localMessage(disconnect)}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
