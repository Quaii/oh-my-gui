import { localMessage, tr } from "@/lib/language";
import { Empty } from "@/components/ui/feedback";
import { useEffect, useRef, useState } from "react";
import { Brain, Check, ChevronDown, History, Image, Search, SlidersHorizontal, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "./ui/select";
import { ComposerMenu } from "./ComposerMenu";
import { Switch } from "@/components/ui/switch";
import { chatModelKey, visibleChatModels, type ChatPickerModel } from "@/lib/model-visibility";
import { ProviderIcon } from "./ProviderIcon";

export type ChatModelOption = ChatPickerModel & {
  contextWindow?: number;
  reasoning?: boolean;
  input?: string[];
};

const favoriteKey = "ompfe.models.favorites";
const recentKey = "ompfe.models.recent";
function readModelKeys(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string") : [];
  } catch { return []; }
}

type Props = {
  className: string;
  model?: ChatPickerModel | null;
  models: ChatModelOption[];
  hidden: string[];
  onVisibilityChange: (hidden: string[]) => void;
  onSelect: (provider: string, id: string) => void;
  onOpenProviders: () => void;
  catalogStatus: "loading" | "ready" | "failed";
  onRetryModels: () => void;
};

function ModelDetails({ model }: { model: ChatModelOption }) {
  return <>
    <ProviderIcon provider={model.provider} />
    <span className="min-w-0 flex-1 truncate text-[13px]">
      {model.name ?? model.id}
      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="truncate">{model.provider}{model.contextWindow ? ` · ${Math.round(model.contextWindow / 1000)}k context` : ""}</span>
        {model.input?.includes("image") && <span title={tr("Accepts images")}><Image aria-label={tr("Accepts images")} className="size-3.5"/></span>}
        {model.reasoning && <span title={tr("Supports thinking")}><Brain aria-label={tr("Supports thinking")} className="size-3.5"/></span>}
      </span>
    </span>
  </>;
}

export function ChatModelPicker({ className, model, models, hidden, onVisibilityChange, onSelect, onOpenProviders, catalogStatus, onRetryModels }: Props) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("omp:pick-model", show);
    return () => window.removeEventListener("omp:pick-model", show);
  }, []);
  const [editing, setEditing] = useState(false);
  const [favorites, setFavorites] = useState(() => readModelKeys(favoriteKey));
  const [recent, setRecent] = useState(() => readModelKeys(recentKey));
  useEffect(() => {
    if (!open) return;
    setFavorites(readModelKeys(favoriteKey));
    setRecent(readModelKeys(recentKey));
  }, [open]);
  function toggleFavorite(key: string) {
    const next = favorites.includes(key) ? favorites.filter(item => item !== key) : [key, ...favorites];
    try {
      localStorage.setItem(favoriteKey, JSON.stringify(next));
      setFavorites(next);
      setError("");
    } catch { setError("Could not save your favorite models on this device."); }
  }
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const focusSearch = useRef(false);
  const visible = visibleChatModels(models, hidden);
  const [provider, setProvider] = useState("");
  const pool = editing ? models : visible;
  const providers = [...new Set(pool.map(item => item.provider))];
  const active = providers.includes(provider) ? provider : "";
  const query = filter.trim().toLowerCase();
  const matches = open ? pool.filter(option => (!active || option.provider === active) &&
    `${option.provider}/${option.id} ${option.name ?? ""} ${option.reasoning ? "thinking reasoning" : ""} ${option.input?.join(" ") ?? ""}`.toLowerCase().includes(query)) : [];
  if (!editing) {
    const order = new Map([...new Set([...favorites, ...recent])].map((key, i) => [key, i]));
    const rank = (option: ChatModelOption) => order.get(chatModelKey(option)) ?? order.size;
    matches.sort((a,b) => rank(a) - rank(b));
  }
  const excluded = new Set(hidden);

  function changeMode(nextEditing: boolean) {
    focusSearch.current = true;
    setEditing(nextEditing);
    setError("");
  }

  function focusSwappedSearch(input: HTMLInputElement | null) {
    if (!input || !focusSearch.current) return;
    focusSearch.current = false;
    input.focus();
  }

  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) return;
    setProvider("");
    setEditing(false);
    setFilter("");
    setError("");
  }

  function save(next: string[]) {
    try {
      onVisibilityChange(next);
      setError("");
    } catch {
      setError("Could not save model visibility on this device.");
    }
  }

  const scope = new Set(matches.map(chatModelKey));
  const title = editing ? tr("Manage model visibility") : tr("Choose a model");
  const filtered = !!active || !!query;
  return <ComposerMenu open={open} onOpenChange={changeOpen} title={title}
    className="model-popover w-[22rem] p-0" trigger={
      <button type="button" className={className} aria-label={`Model: ${model?.name ?? model?.id ?? "none"}`}>
        <ProviderIcon provider={model?.provider ?? ""} />
        <span className="max-w-[170px] truncate">{model?.name ?? model?.id ?? tr("Model")}</span>
        <ChevronDown className="size-3" />
      </button>
    }>
      <div className="composer-menu-heading">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{matches.length}</span>
        {providers.length > 1 && <Select value={active || "__all__"} onValueChange={value => setProvider(value === "__all__" ? "" : value)}>
          <SelectTrigger size="sm" aria-label={tr("Filter by provider")} className="max-w-[54%] px-2 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" className="composer-provider-menu w-fit min-w-44 rounded-xl">
            <SelectItem value="__all__">{tr("All providers")}</SelectItem>
            {providers.map(name => <SelectItem key={name} value={name}>
              <span className="flex items-center gap-2"><ProviderIcon provider={name} className="size-3.5" />{name}</span>
            </SelectItem>)}
          </SelectContent>
        </Select>}
      </div>
      {models.length === 0 && catalogStatus === "loading" ? (
        <p role="status" className="p-3 text-sm text-muted-foreground">{tr("Loading models…")}</p>
      ) : models.length === 0 && catalogStatus === "failed" ? (
        <div className="p-2">
          <Empty compact title={tr("Could not load models")} action={{ label: "Retry", onClick: onRetryModels }} />
        </div>
      ) : models.length === 0 ? (
        <div className="p-2">
          <Empty compact title={tr("No models available")} action={{ label: "Open Providers", onClick: () => {
            changeOpen(false);
            onOpenProviders();
          } }}>{tr("Connect an account in Settings → Providers.")}</Empty>
        </div>
      ) : editing ? <>
        <div className="relative p-1.5">
          <Search aria-hidden="true" className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={focusSwappedSearch} value={filter} onChange={event => setFilter(event.target.value)}
            aria-label={tr("Search models")} placeholder={tr("Search models")} className="bg-transparent ps-9 focus-visible:ring-1" />
        </div>
        <div className="model-popover-list">
          {matches.length === 0 && <Empty compact search title={tr("No matching models")} action={query ? {label:"Clear search",onClick:()=>setFilter("")} : undefined}>{tr("Try a model or provider name.")}</Empty>}
          {matches.map(option => {
            const key = chatModelKey(option);
            return <div key={key} className="model-popover-row flex items-center gap-3 rounded-lg px-3 py-1 focus-within:bg-accent hover:bg-accent">
              <ModelDetails model={option} />
              <Button variant="ghost" size="icon-xs" aria-pressed={favorites.includes(key)}
                aria-label={tr("Favorite") + " · " + (option.name || option.id)} onClick={() => toggleFavorite(key)}>
                <Star className={favorites.includes(key) ? "fill-current text-primary" : "text-muted-foreground"}/>
              </Button>
              <Switch size="sm" aria-label={`Show ${option.name ?? option.id} (${option.provider}) in chat`}
                checked={!excluded.has(key)} onCheckedChange={shown => save(shown ? hidden.filter(id => id !== key) : [...hidden, key])} />
            </div>;
          })}
        </div>
        {error && <p role="alert" className="px-3 py-1 text-xs text-destructive">{localMessage(error)}</p>}
        <div className="flex flex-wrap items-center gap-1 p-1.5">
          <Button variant="ghost" size="sm" disabled={!matches.some(item => excluded.has(chatModelKey(item)))}
            onClick={() => save(hidden.filter(key => !scope.has(key)))}>{tr(filtered ? "Show matches" : "Show all")}</Button>
          <Button variant="ghost" size="sm" disabled={!matches.some(item => !excluded.has(chatModelKey(item)))}
            onClick={() => save([...new Set([...hidden, ...scope])])}>{tr(filtered ? "Hide matches" : "Hide all")}</Button>
          <Button variant="secondary" size="sm" className="ms-auto" onClick={() => changeMode(false)}>{tr("Done")}</Button>
        </div>
      </> : <>
        <Command shouldFilter={false}>
          <CommandInput autoFocus ref={focusSwappedSearch} placeholder={tr("Search models")} value={filter} onValueChange={setFilter} />
          <CommandList className="model-popover-list">
            <CommandEmpty>{!visible.length ? tr("All models are hidden. Edit the list to show a model.") : tr("No matches. Try a model or provider name.")}</CommandEmpty>
            {matches.map(option => <CommandItem key={chatModelKey(option)} value={chatModelKey(option)}
              className="model-popover-row gap-3 rounded-lg px-3 py-1"
              data-current={option.provider === model?.provider && option.id === model.id} onSelect={() => {
                onSelect(option.provider, option.id);
                const key = chatModelKey(option);
                const next = [key, ...recent.filter(item => item !== key)].slice(0, 5);
                setRecent(next);
                try { localStorage.setItem(recentKey, JSON.stringify(next)); } catch {}
                changeOpen(false);
              }}>
              <ModelDetails model={option} />
              {favorites.includes(chatModelKey(option))
                ? <Star className="size-3.5 fill-current text-primary" aria-label={tr("Favorite")} />
                : recent.includes(chatModelKey(option)) && <History className="size-3.5 text-muted-foreground" aria-label={tr("Recently selected")} />}
              {option.provider === model?.provider && option.id === model.id && <Check className="size-3.5" />}
            </CommandItem>)}
          </CommandList>
        </Command>
        <div className="p-1.5">
          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground"
            onClick={() => changeMode(true)}><SlidersHorizontal />{tr("Favorites and visibility")}</Button>
        </div>
      </>}
  </ComposerMenu>;
}
