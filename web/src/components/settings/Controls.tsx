import { localMessage, tr } from "@/lib/language";
import { settingLiterals } from "../../../../shared/setting-literals";
import { useEffect, useRef, useState } from "react";
import type { Setting } from "../../lib/settings";
import { descriptionOf, labelOf } from "../../lib/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronDown, RotateCcw } from "lucide-react";

export function Toggle({
  value,
  onChange,
  disabled,
  label,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <Switch
      checked={value}
      onCheckedChange={onChange}
      disabled={disabled}
      aria-label={label ?? (value ? tr("enabled") : tr("disabled"))}
    />
  );
}

export function Segmented({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v)}
      variant="outline"
      size="sm"
      className="flex-wrap justify-end"
    >
      {options.map((o) => (
        <ToggleGroupItem key={o.value} value={o.value} className="px-2 text-xs">
          {tr(o.label)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function enumOptions(s: Setting) {
  const choices = settingLiterals.get(s.key);
  if (choices) return choices.map(choice => ({
    value: String(choice), label: choice === false ? "Off" : choice === true ? "On" : String(choice),
  }));
  if (s.ui?.options?.length) return s.ui.options;
  const values = s.ui?.values ?? [];
  return values.map((v) => ({ value: v, label: v }));
}

/** One config key rendered with the right control for its type. */
export function SettingRow({
  setting,
  onSave,
  onReset,
}: {
  setting: Setting;
  onSave: (value: unknown) => unknown;
  onReset: () => void;
  compact?: boolean;
}) {
  const valueText = toText(setting.value);
  const [text, setText] = useState(valueText);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const source = useRef({ key: setting.key, value: valueText });
  const pending = useRef<string | null>(null);

  useEffect(() => {
    const old = source.current;
    if (old.key === setting.key && old.value === valueText) return;
    source.current = { key: setting.key, value: valueText };
    if (old.key !== setting.key || text === old.value || text === valueText || pending.current === valueText) {
      setText(valueText);
      setErr(null);
      setConflict(false);
    } else {
      setConflict(true);
    }
  }, [setting.key, valueText, text]);

  const useCurrentValue = () => {
    setText(valueText);
    setConflict(false);
    setErr(null);
  };

  const commitText = async () => {
    if (pending.current !== null || conflict || text === valueText) return;
    const raw = setting.key === "markdown.codeBlockIndent" ? text : text.trim();
    let value: unknown;
    try {
      if (setting.type === "number" || setting.ui?.numberOk && !setting.ui.values?.includes(raw)) {
        if (raw === "") return setErr(null);
        value = Number(raw);
        if (!Number.isFinite(value)) throw new Error("not a number");
      } else if (setting.type === "array" || setting.type === "record" || setting.type === "object") {
        value = raw === "" ? (setting.type === "array" ? [] : {}) : JSON.parse(raw);
      } else value = raw;
      const next = toText(value);
      if (next === valueText) {
        useCurrentValue();
        setOpen(false);
        return;
      }
      pending.current = next;
      setSaving(true);
      try {
        if (await onSave(value) === false) return;
        setText(next);
        setErr(null);
        setOpen(false);
      } finally {
        pending.current = null;
        setSaving(false);
      }
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
  };

  const saveOption = (value: string) => {
    const choices = settingLiterals.get(setting.key);
    onSave(choices?.find(choice => String(choice) === value) ?? value);
  };
  const label = tr(labelOf(setting));
  const desc = tr(descriptionOf(setting)??"");
  const complex =
    setting.type === "array" || setting.type === "record" || setting.type === "object";

  return (
    <div className="setting-row">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Label className="setting-label text-foreground" title={setting.key}>{localMessage(label)}</Label>
          {setting.explicit && (
            <span className="size-1.5 rounded-full bg-primary" title={tr("set explicitly in settings.json")} />
          )}
        </div>
        {desc && <p className="setting-description">{localMessage(desc)}</p>}
        {setting.ui?.rpcDefault && <p className="setting-description">{tr("When unset, Pi uses its built-in default. Launch and session overrides take priority.")}</p>}
      </div>

      <div className="setting-control flex min-w-0 flex-wrap items-center gap-2">
        {setting.type === "boolean" ? (
          <Toggle value={!!setting.value} onChange={onSave} label={localMessage(label)} />
        ) : setting.ui?.numberOk ? (
          <>
            <Input aria-label={localMessage(label)} list={`choices-${setting.key}`} value={text} readOnly={saving}
              onChange={event => setText(event.target.value)} onBlur={commitText}
              onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
              className="h-9 w-40 text-[13px]" />
            <datalist id={`choices-${setting.key}`}>
              {enumOptions(setting).map(option => <option key={option.value} value={option.value} />)}
            </datalist>
          </>
        ) : enumOptions(setting).length > 0 ? (
          enumOptions(setting).length <= 3 ? (
            <Segmented value={String(setting.value ?? "")} options={enumOptions(setting)} onChange={saveOption} />
          ) : (
            <Select value={String(setting.value ?? "")} onValueChange={saveOption}>
              <SelectTrigger size="sm" className="min-w-[130px] text-[12px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {enumOptions(setting).map((o) => (
                  <SelectItem key={o.value} value={o.value} className="text-[12px]">
                    {tr(o.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        ) : complex ? (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1 text-xs font-normal">
                {summaryOf(setting.value)}
                <ChevronDown className="size-3 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-2">
              <Textarea
                value={text}
                readOnly={saving}
                aria-label={localMessage(label)}
                onChange={(e) => setText(e.target.value)}
                rows={Math.min(12, Math.max(3, text.split("\n").length + 1))}
                spellCheck={false}
                className="resize-y font-mono text-xs leading-relaxed"
              />
              <div className="mt-1.5 flex items-center gap-2">
                <Button size="sm" onClick={commitText} disabled={conflict || saving} className="h-7 text-xs">
                  {tr("apply")}
                </Button>
                {err && <span className="truncate text-xs text-destructive">{localMessage(err)}</span>}
                {conflict && <Button size="sm" variant="ghost" onClick={useCurrentValue}>{tr("Use current value")}</Button>}
              </div>
            </PopoverContent>
          </Popover>
        ) : setting.type === "number" ? (
          <Input
            type="number"
            aria-label={localMessage(label)}
            value={text}
            readOnly={saving}
            onChange={(e) => setText(e.target.value)}
            onBlur={commitText}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            className="h-9 w-24 max-w-full text-[13px]"
          />
        ) : (
          <Input
            aria-label={localMessage(label)}
            value={text}
            readOnly={saving}
            onChange={(e) => setText(e.target.value)}
            onBlur={commitText}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            className="h-9 w-56 max-w-full text-[13px]"
          />
        )}
        {conflict && <span role="alert" className="text-xs text-destructive">
          {tr("This setting changed while you were editing. Your draft is still here.")}
          {!complex && <Button size="sm" variant="ghost" onClick={useCurrentValue}>{tr("Use current value")}</Button>}
        </span>}
        {!complex && err && <span role="alert" className="text-xs text-destructive">{localMessage(err)}</span>}
        {setting.explicit && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onReset}
            title={tr("reset to default")}
            aria-label={`Reset ${label} to default`}
            className="setting-reset size-6 text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="size-3" />
          </Button>
        )}
      </div>
    </div>
  );
}

function toText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}

function summaryOf(value: unknown): string {
  if (Array.isArray(value)) return `${value.length} item${value.length === 1 ? "" : "s"}`;
  if (value && typeof value === "object")
    return `${Object.keys(value).length} key${Object.keys(value).length === 1 ? "" : "s"}`;
  return "edit";
}

export function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="settings-group">
      <header className="flex items-baseline gap-2">
        <h3 className="settings-heading-title">{localMessage(title)}</h3>
        {hint && <span className="font-mono text-xs text-muted-foreground">{localMessage(hint)}</span>}
      </header>
      <div className="settings-group-body settings-card settings-card-list">{children}</div>
    </section>
  );
}

export { Empty } from "../ui/feedback";

export function Btn({
  children,
  onClick,
  tone = "default",
  disabled,
  title,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  tone?: "default" | "primary" | "danger";
  disabled?: boolean;
  title?: string;
}) {
  return (
    <Button
      variant={tone === "primary" ? "default" : tone === "danger" ? "destructive" : "outline"}
      size="sm"
      onClick={onClick}
      disabled={disabled}
      title={localMessage(title)}
      className="h-8 gap-1.5 text-[12px] font-normal"
    >
      {children}
    </Button>
  );
}
