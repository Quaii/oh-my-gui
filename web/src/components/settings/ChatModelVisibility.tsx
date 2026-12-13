import {tr} from "@/lib/language";
import {SettingsFilter} from "./SettingsHeading";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { chatModelKey, visibleChatModels, type ChatPickerModel } from "@/lib/model-visibility";
import { ProviderIcon } from "../ProviderIcon";
import { Empty, Toggle } from "./Controls";
import { Notice } from "./ManagementShared";
import { SettingsHeading } from "./SettingsHeading";

export function ChatModelVisibility({ models, hidden, onChange, providers, connect }: {
  providers: import("../../../../shared/provider-login").ProviderStatus[];
  connect: () => void;
  models: ChatPickerModel[];
  hidden: string[];
  onChange: (hidden: string[]) => void;
}) {
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const query = filter.trim().toLowerCase();
  const excluded = new Set(hidden);
  const filtered = models.filter(model => `${model.name ?? ""} ${model.provider}/${model.id}`.toLowerCase().includes(query));

  function save(next: string[]) {
    try {
      onChange(next);
      setError("");
    } catch {
      setError("Could not save model visibility on this device.");
    }
  }

  return (
    <section className="settings-card-stack">
      <SettingsHeading title={tr("Chat models")} description={tr("Show or hide models in the chat picker.")} />
      <div className="settings-toolbar">
        <SettingsFilter value={filter} onChange={event => setFilter(event.target.value)} placeholder={tr("Filter models")} aria-label={tr("Filter chat models")} />
        <Button variant="ghost" size="sm" disabled={!hidden.length} onClick={() => save([])}>{tr("Show all models")}</Button>
        {models.length > 0 && <span className="settings-status">{visibleChatModels(models, hidden).length} {tr("of")} {models.length} {tr("shown")}</span>}
      </div>
      <Notice error={error}/>
      {providers.filter(p => p.extension && !p.authenticated && (p.oauth || p.apiKey)
        && !models.some(model => model.provider === p.id)
        && (p.name + " " + p.id).toLowerCase().includes(query)).map(p =>
        <div key={p.id} className="settings-card flex items-center gap-3">
          <ProviderIcon provider={p.id}/>
          <div className="min-w-0 flex-1">
            <div className="setting-label">{p.name}</div>
            <p className="text-xs text-muted-foreground">{tr("Connect to use")} {p.modelCount || tr("this extension’s")} {p.modelCount === 1 ? tr("model") : tr("models")}.</p>
          </div>
          <Button size="sm" variant="outline" onClick={connect}>{tr("Open Providers")}</Button>
        </div>)}
      {filtered.length === 0 ? (
        models.length ? <Empty search title={tr("No matching models")} action={{label:"Clear search", onClick: () => setFilter("")}}>{tr("Try a provider name or model ID.")}</Empty> :
        <Empty title={tr("No models available")} action={{label:"Open Providers", onClick:connect}}>{tr("Sign in or add an API key to choose a chat model.")}</Empty>
      ) : (
        <div className="settings-card settings-card-list">
          <div className="model-visibility-grid">
            {filtered.map(model => {
              const key = chatModelKey(model);
              const name = model.name || model.id;
              return (
                <div key={key} className="flex min-w-0 items-center gap-3 rounded-xl p-3 hover:bg-secondary">
                  <ProviderIcon provider={model.provider}/>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{name}</div>
                    <div className="truncate text-xs text-muted-foreground">{model.provider} · {model.id}</div>
                  </div>
                  <Toggle label={`Show ${name} (${model.provider}) in chat`} value={!excluded.has(key)}
                    onChange={shown => save(shown ? hidden.filter(id => id !== key) : [...hidden, key])}/>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
