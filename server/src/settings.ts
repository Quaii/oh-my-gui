import { settingLiterals } from "../../shared/setting-literals.ts";
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CONFIG_PATH } from "./sessions.ts";
const UI_META_PATH = fileURLToPath(new URL("../data/settings-ui.json", import.meta.url));

export interface SettingUi {
  label?: string;
  tab?: string;
  group?: string;
  description?: string;
  env?: string;
  rpcDefault?: boolean;
  values?: string[];
  options?: { value: string; label: string }[];
  /** Mixed number/enum settings (e.g. httpIdleTimeoutMs) accept numbers too. */
  numberOk?: boolean;
  default?: unknown;
}

export interface Setting {
  key: string;
  type: string;
  value: unknown;
  description: string;
  ui?: SettingUi;
  /** True when the global settings.json layer sets this key explicitly. */
  explicit?: boolean;
}

export interface SettingsPayload {
  settings: Setting[];
  tabs: string[];
  groups: Record<string, string[]>;
  path: string;
}

function loadUiMeta(): Record<string, SettingUi & { type?: string }> {
  try {
    return JSON.parse(readFileSync(UI_META_PATH, "utf8"));
  } catch {
    return {};
  }
}

/** Flatten nested settings JSON into dotted leaf keys. Arrays stay leaves. */
export function flattenSettings(value: unknown, prefix = ""): Record<string, unknown> {
  if (prefix === "modelThinkingLevels" || prefix === "compaction.modelOverrides") return { [prefix]: value };
  const out: Record<string, unknown> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length && prefix) out[prefix] = value;
    for (const [key, child] of entries) {
      Object.assign(out, flattenSettings(child, prefix ? `${prefix}.${key}` : key));
    }
  } else if (prefix) {
    out[prefix] = value;
  }
  return out;
}

function setNested(target: Record<string, any>, key: string, value: unknown) {
  const parts = key.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    if (Object.hasOwn(node, part) && (!node[part] || typeof node[part] !== "object" || Array.isArray(node[part]))) {
      throw new Error(`Cannot save ${key} inside an existing non-object setting.`);
    }
    if (!Object.hasOwn(node, part)) node[part] = {};
    node = node[part];
  }
  node[parts[parts.length - 1]] = value;
}

function removeNested(target: Record<string, any>, key: string): boolean {
  const parts = key.split(".");
  const chain: Record<string, any>[] = [target];
  for (const part of parts.slice(0, -1)) {
    const next = chain[chain.length - 1]?.[part];
    if (!next || typeof next !== "object" || Array.isArray(next)) return false;
    chain.push(next);
  }
  const leaf = parts[parts.length - 1];
  if (!(leaf in chain[chain.length - 1])) return false;
  delete chain[chain.length - 1][leaf];
  // Prune parents left empty by the removal, never touching unrelated keys.
  for (let i = chain.length - 1; i > 0; i--) {
    if (Object.keys(chain[i]).length) break;
    delete chain[i - 1][parts[i - 1]];
  }
  return true;
}

async function readGlobalFile(): Promise<Record<string, any>> {
  const text = await fs.readFile(CONFIG_PATH, "utf8").catch(error => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (!text.trim()) return {};
  let data: any;
  try {
    data = JSON.parse(text);
  } catch (error: any) {
    throw new Error(`settings.json is not valid JSON; repair it before editing settings (${error.message})`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("settings.json must contain a JSON object");
  return data;
}

async function writeGlobalFile(data: Record<string, any>) {
  await fs.mkdir(path.dirname(CONFIG_PATH), { recursive: true });
  await fs.copyFile(CONFIG_PATH, CONFIG_PATH + ".bak").catch(() => {});
  const tmp = CONFIG_PATH + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  await fs.rename(tmp, CONFIG_PATH);
  invalidateSettings();
}

const TAB_ORDER = ["model", "interaction", "tools", "context", "network", "resources", "shell", "appearance", "updates"];

let cache: { at: number; payload: SettingsPayload } | null = null;

export function invalidateSettings(): void {
  cache = null;
}

export async function readSettings(force = false): Promise<SettingsPayload> {
  if (!force && cache && Date.now() - cache.at < 20000) return cache.payload;
  const stored = await readGlobalFile();
  const flat = flattenSettings(stored);
  const ui = loadUiMeta();

  const settings: Setting[] = [];
  // Composite sections are represented by their children. A second JSON editor
  // would otherwise overwrite edits made through those children.
  const sections = new Set(Object.keys(ui).filter(k => k.includes(".")).map(k => k.slice(0, k.lastIndexOf("."))));
  for (const [key, meta] of Object.entries(ui)) {
    if (sections.has(key)) continue;
    const group = key.split(".").reduce<any>((node, part) => node?.[part], stored);
    const grouped = meta.type === "object" && group && typeof group === "object" && !Array.isArray(group);
    const explicit = !!grouped || key in flat;
    settings.push({
      key,
      type: meta.type ?? (explicit ? typeof flat[key] : "string"),
      value: grouped ? group : explicit ? flat[key] : meta.default,
      description: meta.description ?? "",
      ui: meta,
      explicit,
    });
  }
  // Extension and unknown keys stay visible and editable; writes never drop them.
  // Pi's own bookkeeping keys are preserved on write but not offered as controls.
  const internal = new Set(["$schema", "lastChangelogVersion", "radiusIntroShown", "extensionChangelogVersions", "trackingId", "deviceId"]);
  for (const [key, value] of Object.entries(flat)) {
    if (key in ui || internal.has(key) || internal.has(key.split(".")[0])) continue;
    settings.push({
      key,
      type: Array.isArray(value) ? "array" : value === null ? "object" : typeof value,
      value,
      description: "Stored in settings.json; not part of the Pi settings schema. Kept as-is on writes.",
      ui: { label: key.split(".").pop(), tab: "other", group: "Extensions & unknown" },
      explicit: true,
    });
  }
  settings.sort((a, b) => a.key.localeCompare(b.key));

  const groups: Record<string, string[]> = {};
  for (const s of settings) {
    const tab = s.ui?.tab ?? "other";
    const group = s.ui?.group ?? "General";
    (groups[tab] ??= []).includes(group) || groups[tab].push(group);
  }
  const tabs = Object.keys(groups).sort((a, b) => {
    const ia = TAB_ORDER.indexOf(a);
    const ib = TAB_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  for (const t of tabs) groups[t].sort((a, b) => a.localeCompare(b));

  const payload: SettingsPayload = { settings, tabs, groups, path: CONFIG_PATH };
  cache = { at: Date.now(), payload };
  return payload;
}

function validateValue(key: string, value: unknown, meta: (SettingUi & { type?: string }) | undefined) {
  const literals = settingLiterals.get(key);
  if (literals) {
    if (!literals.some(option => option === value)) throw Error(`Invalid value for ${key}`);
    return;
  }
  if (["compaction.reserveTokens","compaction.keepRecentTokens"].includes(key) &&
      (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0))
    throw Error("Enter a nonnegative whole number of tokens.");
  if (key === "compaction.modelOverrides" && value && typeof value === "object") {
    for (const limits of Object.values(value)) {
      if (!limits || typeof limits !== "object" || Array.isArray(limits)) throw Error("Each model needs a token budget object.");
      for (const field of ["reserveTokens", "keepRecentTokens"]) {
        if (field in limits) validateValue("compaction." + field, limits[field], { type: "number" });
      }
    }
  }
  if (["codemode.inlineBudget","httpIdleTimeoutMs","websocketConnectTimeoutMs"].includes(key) &&
      typeof value === "number" && value < 0) throw Error("Enter a nonnegative number.");
  const type = meta?.type ?? (value === null ? "object" : Array.isArray(value) ? "array" : typeof value);
  if (meta?.values?.length) {
    if (typeof value === "string" && meta.values.includes(value)) return;
    if (meta.numberOk && typeof value === "number" && Number.isFinite(value)) return;
    throw new Error(`${key} must be one of: ${meta.values.join(", ")}${meta.numberOk ? " (or a number)" : ""}`);
  }
  if (type === "boolean" && typeof value !== "boolean") throw new Error(`${key} must be true or false`);
  if (type === "number" && (typeof value !== "number" || !Number.isFinite(value))) throw new Error(`${key} must be a number`);
  if (type === "array" && !Array.isArray(value)) throw new Error(`${key} must be an array`);
  if (type === "object" && (!value || typeof value !== "object" || Array.isArray(value))) throw new Error(`${key} must be an object`);
  if (type === "string" && typeof value !== "string") throw new Error(`${key} must be text`);
}

// Serialize read-modify-write operations, including resets, across windows.
let pendingWrite = Promise.resolve();
function writeSetting<T>(operation: () => Promise<T>): Promise<T> {
  const result = pendingWrite.then(operation);
  pendingWrite = result.then(() => undefined, () => undefined);
  return result;
}

export function setSetting(key: string, value: unknown) {
  return writeSetting(() => saveValue(key, value));
}

async function saveValue(key: string, value: unknown): Promise<{ ok: boolean; message: string }> {
  if (!key || key.includes("\0") || key.split(".").some(part => !part || part === "__proto__" || part === "constructor" || part === "prototype")) {
    throw new Error("Invalid setting key");
  }
  if (key.startsWith("skills.")) throw new Error("Pi stores skill directories as a list. Reload Settings to continue.");
  const meta = loadUiMeta()[key];
  validateValue(key, value, meta);
  const data = await readGlobalFile();
  setNested(data, key, value);
  await writeGlobalFile(data);
  return { ok: true, message: `Saved ${key}. Running pi sessions pick up most changes on their next turn or reload.` };
}

export function resetSetting(key: string) {
  return writeSetting(() => clearValue(key));
}

async function clearValue(key: string): Promise<{ ok: boolean; message: string }> {
  const data = await readGlobalFile();
  if (!removeNested(data, key)) return { ok: true, message: `${key} already uses its default.` };
  await writeGlobalFile(data);
  return { ok: true, message: `Reset ${key} to its default.` };
}

export async function getSetting(key: string): Promise<unknown> {
  const flat = flattenSettings(await readGlobalFile());
  if (key in flat) return flat[key];
  return loadUiMeta()[key]?.default;
}
