import { useState, useEffect } from "react";
import { get, put } from "@/lib/api";
import { responseLanguages, type WebControlConfig } from "../../../shared/control";
import { languages, setLanguage, tr, useLanguage } from "../lib/language";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

export function LanguagePicker({compact=false}:{compact?:boolean}) {
  const language=useLanguage();
  return <Select value={language} onValueChange={setLanguage}>
    <SelectTrigger id="interface-language" aria-label={tr("Interface language")}
      size={compact?"sm":"default"} className={compact?"language-choice compact":"language-choice"}>
      <SelectValue/>
    </SelectTrigger>
    <SelectContent align="end" className="min-w-40">
      {Object.entries(languages).map(([id,label])=>
        <SelectItem key={id} value={id}><span lang={id}>{label}</span></SelectItem>)}
    </SelectContent>
  </Select>;
}

export function ResponseLanguagePicker() {
  const [language, set] = useState<WebControlConfig["responseLanguage"]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void get<WebControlConfig>("/api/control").then(config => {
      if (current) set(config.responseLanguage ?? "Automatic");
    }, () => { if (current) setError(tr("Could not load the response language.")); });
    return () => { current = false; };
  }, []);
  async function change(responseLanguage: string) {
    setBusy(true);
    setError("");
    try {
      const config = await put<WebControlConfig>("/api/control", {responseLanguage});
      set(config.responseLanguage ?? "Automatic");
    } catch { setError(tr("Could not save the response language.")); }
    finally { setBusy(false); }
  }
  return <section data-settings-target="agent-response-language" data-settings-target-state={!language && error ? "unavailable" : undefined} className="settings-card settings-card-row">
    <div>
      <label className="settings-heading-title" htmlFor="response-language">{tr("Agent response language")}</label>
      <p className="text-xs text-muted-foreground">{tr("Applies to new turns with workspace extensions enabled. You can request a different language in chat.")}</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
    <Select disabled={busy || !language} value={language ?? ""} onValueChange={change}>
      <SelectTrigger id="response-language" className="language-choice"><SelectValue/></SelectTrigger>
      <SelectContent align="end">{responseLanguages.map(name => <SelectItem key={name} value={name}>{tr(name)}</SelectItem>)}</SelectContent>
    </Select>
  </section>;
}
