import {tr} from "@/lib/language";
import {toast} from "sonner";
import {SettingsFilter} from "./SettingsHeading";
import { PanelSkeleton } from "@/components/ui/loading-shapes";
import { NativeSettingsSkeleton } from "@/components/ui/native-settings-skeleton";
import { Select,SelectContent,SelectItem,SelectTrigger,SelectValue } from "@/components/ui/select";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api, post } from "../../lib/api";
import { Btn, Empty } from "./Controls";
import { ConfigList } from "./ConfigList";
import { getPalettePrefs, setPalettePrefs, subscribePalette, type Setting } from "../../lib/settings";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { FolderOpen } from "../NavigationIcons";
import { Notice } from "./ManagementShared";
import { Plus, Search, RefreshCw, Trash2 } from "lucide-react";

interface SkillInfo {
  name: string;
  description?: string;
  filePath?: string;
  source?: string;
  removal?: "local" | "package";
}

export function SkillsPanel({
  settings,
  cwd,
  settingsLoading=false,
  onSave,
  onReset,
}: {
  settings: Setting[];
  cwd: string;
  settingsLoading?:boolean;
  onSave: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
}) {
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [palette, setPalette] = useState(getPalettePrefs);
  useEffect(() => subscribePalette(() => setPalette(getPalettePrefs())), []);
  const ignored = useMemo(() => skills.filter(skill =>
    palette.overrides[`skill:${skill.name}`] === false
  ).map(skill => skill.name), [skills, palette]);
  const [q, setQ] = useState("");
  const [source,setSource]=useState("all");
  const [visibility,setVisibility]=useState("all");
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [folderError, setFolderError] = useState("");
  const [dialog, setDialog] = useState<{ kind: "remove"; skill: SkillInfo } | null>(null);
  const [mutating, setMutating] = useState(false);
  const [actionError, setActionError] = useState("");
  const [status, setStatus] = useState("");
  const request = useRef<AbortController | null>(null);
  const query = new URLSearchParams({ cwd }).toString();

  const load = useCallback(async (refresh = false, report = true) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const r = await api<{ skills: SkillInfo[] }>(`/api/skills?${query}${refresh ? "&refresh=1&scan="+Date.now() : ""}`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
      });
      if (controller.signal.aborted) return;
      setSkills(r.skills);
      if(refresh&&report)toast.success(`Scan complete · ${r.skills.length} skills found`,{position:"top-center",duration:2600});
      setErr(null);
    } catch (e: any) {
      if (!controller.signal.aborted) setErr(e?.name === "TimeoutError" ? "The scan took longer than 45 seconds. Check that the skill folders are accessible, then rescan." : String(e?.message ?? e));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? skills.filter((s) => `${s.name} ${s.description ?? ""} ${s.source ?? ""}`.toLowerCase().includes(needle))
      : skills;
    return [...list].filter(s=>(source==="all" || (s.source || "unknown")===source) && (visibility==="all" || (visibility==="hidden")===ignored.includes(s.name))).sort((a, b) => a.name.localeCompare(b.name));
  }, [skills, q, source, visibility, ignored]);

  const disabled = new Set(ignored);

  function toggle(skill: SkillInfo) {
    const overrides = { ...getPalettePrefs().overrides };
    const key = `skill:${skill.name}`;
    if (disabled.has(skill.name)) delete overrides[key];
    else overrides[key] = false;
    setPalettePrefs({ overrides });
  }

  async function openFolder({ name, filePath }: SkillInfo) {
    if (!filePath) return;
    setFolderError("");
    try {
      await post(`/api/skills/open-folder?${query}`, { name, filePath });
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : "Could not open the skill folder.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || mutating) return;
    setMutating(true);
    setActionError("");
    setStatus("");
    try {
      const { name, filePath } = dialog.skill;
      const result = await post(`/api/skills/remove?${query}`, { name, filePath });
      setStatus(result.archivedPath ? `Moved ${name} to ${result.archivedPath}.` : `Uninstalled ${name}.`);
      setDialog(null);
      await load(true,false);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not complete the skill change.");
    } finally {
      setMutating(false);
    }
  }

  const discoveryKeys = settings.filter((s) => s.key === "skills" || s.key === "enableSkillCommands");

  return (
    <div className="settings-stack">
      <div className="flex flex-col gap-2">
        <p className="setting-description">{tr("Switches show or hide skills in the command menu. Pi can still use hidden skills.")}</p>
        <div className="settings-toolbar">
          <SettingsFilter value={q} onChange={event=>setQ(event.target.value)} placeholder={tr("Search skills")} aria-label={tr("Search skills")}/>
          {(source!=="all" || new Set(skills.map(s=>s.source)).size>1) && <Select value={source} onValueChange={setSource}>
            <SelectTrigger aria-label={tr("Skill source")} className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tr("All sources")}</SelectItem>
              {[...new Set(skills.map(skill => skill.source || "unknown"))].map(value => <SelectItem value={value} key={value}>{value}</SelectItem>)}
            </SelectContent>
          </Select>}
          <Select value={visibility} onValueChange={setVisibility}>
            <SelectTrigger aria-label={tr("Skill visibility")} className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tr("All skills")}</SelectItem>
              <SelectItem value="visible">{tr("Visible")}</SelectItem>
              <SelectItem value="hidden">{tr("Hidden")}</SelectItem>
            </SelectContent>
          </Select>
          <span className="settings-status">{skills.length} {tr("skills ·")} {disabled.size} {tr("hidden")}</span>
          <Button size="icon" title={tr("Rescan skills")} aria-label={tr("Rescan skills")} onClick={()=>load(true)} disabled={busy}><RefreshCw className={busy?"animate-spin":""}/></Button>
        </div>
      </div>
      <Notice title={tr("Couldn’t scan for skills")} error={err} retry={() => load(true)}/>
      <Notice error={folderError} text={status} />

      <SkeletonReveal loading={busy && !skills.length} skeleton={<PanelSkeleton panel="skills"/>} label={tr("Discovering installed skills")}>
      {filtered.length === 0 ? (
        !err && (q.trim() || source !== "all" || visibility !== "all"
          ? <Empty title={tr("No matching skills")} search action={{ label:"Clear filters", onClick:()=>{setQ("");setSource("all");setVisibility("all");} }}>{tr("Try another name or include more sources.")}</Empty>
          : <Empty title={tr("No skills found")} action={{label:"Rescan",onClick:()=>load(true)}}>{tr("Add a SKILL.md file to a skill folder, then rescan.")}</Empty>)
      ) : (
        <div className="settings-card-stack">
          {filtered.map((s) => (
            <div key={s.name + (s.filePath ?? "")} className="skill-row settings-card settings-card-row">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className={`setting-label min-w-0 wrap-anywhere ${disabled.has(s.name) ? "text-muted-foreground" : "text-foreground"}`}>{s.name}</span>
                  <div className="flex min-w-0 items-center gap-1">
                    {s.source && !/(^|:)user$/i.test(s.source) && <Badge variant="secondary" className="min-w-0 text-xs font-normal"><span className="truncate">{s.source}</span></Badge>}
                    {s.filePath && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="skill-folder-button shrink-0 text-muted-foreground"
                            aria-label={`Open folder for ${s.name}`}
                            onClick={() => void openFolder(s)}
                          >
                            <FolderOpen className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{tr("Open folder")}</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </div>
                {s.description && <div className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">{s.description}</div>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {s.removal && <Tooltip>
                  <TooltipTrigger asChild>
                    <Button type="button" variant="ghost" size="icon-sm" className="skill-folder-button text-muted-foreground"
                      aria-label={`Remove ${s.name}`} onClick={() => { setActionError(""); setDialog({ kind: "remove", skill: s }); }}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{tr("Remove skill")}</TooltipContent>
                </Tooltip>}
                <Switch checked={!disabled.has(s.name)} onCheckedChange={() => toggle(s)} aria-label={`Show ${s.name} in the command menu`} />
              </div>
            </div>
          ))}
        </div>
      )}
      </SkeletonReveal>

      <Dialog open={dialog !== null} onOpenChange={open => { if (!open && !mutating) setDialog(null); }}>
        <DialogContent className="max-w-md">
          {dialog && <form className="grid gap-4" onSubmit={submit}>
            <DialogHeader>
              <DialogTitle>{`Remove ${dialog.skill.name}?`}</DialogTitle>
              <DialogDescription>{dialog.skill.removal === "local" ? tr("The skill folder and its files will move to removed-skills beside the skills folder.")
                : tr("Pi will uninstall this package from the scope where it was discovered.")}</DialogDescription>
            </DialogHeader>
            <Notice error={actionError} />
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={mutating} onClick={() => setDialog(null)}>{tr("Cancel")}</Button>
              <Button type="submit" variant="destructive"
                disabled={mutating}>
                {mutating ? tr("Removing…") : tr("Remove skill")}
              </Button>
            </DialogFooter>
          </form>}
        </DialogContent>
      </Dialog>

      <details className="settings-card">
        <summary className="cursor-pointer text-sm font-medium">{tr("Advanced skill discovery")}</summary>
        <SkeletonReveal loading={settingsLoading} skeleton={<NativeSettingsSkeleton prefix="skills."/>} label={tr("Loading skill discovery settings")}><ConfigList settings={discoveryKeys} onSave={onSave} onReset={onReset} /></SkeletonReveal>
      </details>
    </div>
  );
}
