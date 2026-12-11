#!/usr/bin/env node
// Regenerate server/data/settings-ui.json from the Pi settings schema.
// The schema ships with the installed SDK (schemas/settings.schema.json);
// pass an explicit path to regenerate against another version:
//   node scripts/gen-settings-ui.mjs [path-to-settings.schema.json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dest = path.join(root, "server", "data", "settings-ui.json");

function loadSchema() {
  if (process.argv[2]) return JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const entry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
  const pkgRoot = path.dirname(path.dirname(entry));
  return JSON.parse(fs.readFileSync(path.join(pkgRoot, "schemas", "settings.schema.json"), "utf8"));
}

const schema = loadSchema();
const defs = schema.$defs ?? {};

// The schema often omits prose; the installed settings reference documents every key.
function docDescriptions() {
  try {
    const entry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
    const doc = fs.readFileSync(path.join(path.dirname(path.dirname(entry)), "docs", "settings.md"), "utf8");
    const map = new Map();
    for (const line of doc.split("\n")) {
      if (!line.startsWith("|")) continue;
      const cells = line.split(/(?<!\\)\|/).slice(1, -1).map(cell => cell.trim());
      if (cells.length < 4) continue;
      const key = cells[0].match(/^`([^`]+)`$/);
      if (!key) continue;
      map.set(key[1], {
        description: cells[3].replace(/\\\|/g, "|"),
        default: cells[2].replace(/^`|`$/g, ""),
      });
    }
    return map;
  } catch {
    return new Map();
  }
}
const DOC_DESCRIPTIONS = docDescriptions();

// Internal bookkeeping and legacy aliases are not user controls.
const EXCLUDE = new Set([
  "$schema", "lastChangelogVersion", "radiusIntroShown", "extensionChangelogVersions",
  "trackingId", "deviceId", "queueMode", "websockets", "showCacheMissNotices",
]);

const TOP = {
  defaultProvider: ["model", "Model"], defaultModel: ["model", "Model"], defaultThinkingLevel: ["model", "Model"],
  modelThinkingLevels: ["model", "Model"], thinkingBudgets: ["model", "Model"], enabledModels: ["model", "Model"],
  hideThinkingBlock: ["model", "Transcript"], cacheWarming: ["model", "Cache"], notices: ["model", "Notices"],
  images: ["model", "Images"],
  steeringMode: ["interaction", "Queue"], followUpMode: ["interaction", "Queue"], externalEditor: ["interaction", "Editor"],
  doubleEscapeAction: ["interaction", "Terminal"], treeFilterMode: ["interaction", "Terminal"],
  defaultProjectTrust: ["interaction", "Trust"],
  defaultTools: ["tools", "Tools"], codemode: ["tools", "Codemode"],
  compaction: ["context", "Compaction"], branchSummary: ["context", "Branch summaries"],
  sessionDir: ["context", "Sessions"], sessionShareDestination: ["context", "Sessions"],
  transport: ["network", "Transport"], httpProxy: ["network", "Proxy"],
  httpIdleTimeoutMs: ["network", "Timeouts"], websocketConnectTimeoutMs: ["network", "Timeouts"], retry: ["network", "Retry"],
  shellPath: ["shell", "Shell"], shellCommandPrefix: ["shell", "Shell"], npmCommand: ["shell", "Shell"],
  selfUpdateCommand: ["shell", "Updates"],
  packages: ["resources", "Packages"], extensions: ["resources", "Extensions"], skills: ["resources", "Skills"],
  prompts: ["resources", "Prompts"], themes: ["resources", "Themes"], enableSkillCommands: ["resources", "Skills"],
  theme: ["appearance", "Pi terminal"], quietStartup: ["appearance", "Pi terminal"], tuiMode: ["appearance", "Pi terminal"],
  fullscreenExitOutput: ["appearance", "Pi terminal"], fullscreenScrollbar: ["appearance", "Pi terminal"],
  fullscreenCopyOnSelect: ["appearance", "Pi terminal"], fullscreenWheelScrollLines: ["appearance", "Pi terminal"],
  editorPaddingX: ["appearance", "Pi terminal"], outputPad: ["appearance", "Pi terminal"],
  autocompleteMaxVisible: ["appearance", "Pi terminal"], showHardwareCursor: ["appearance", "Pi terminal"],
  terminal: ["appearance", "Pi terminal"], markdown: ["appearance", "Pi terminal"],
  collapseChangelog: ["updates", "Updates"], enableAnalytics: ["updates", "Privacy"], warnings: ["updates", "Warnings"],
};

const TERMINAL_NOTE = "Affects pi's terminal UI; the GUI keeps its own appearance settings.";

function humanize(key) {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function resolve(spec) {
  let current = spec;
  const seen = new Set();
  while (current?.$ref) {
    const name = current.$ref.split("/").pop();
    if (seen.has(name)) break;
    seen.add(name);
    current = defs[name];
  }
  return current ?? {};
}

function enumOf(spec) {
  const resolved = resolve(spec);
  if (Array.isArray(resolved.enum)) return { values: resolved.enum.map(String), numberOk: false };
  if (Array.isArray(resolved.anyOf)) {
    const values = [];
    let numberOk = false;
    let allString = true;
    for (const branch of resolved.anyOf) {
      const inner = resolve(branch);
      if (inner.const !== undefined) values.push(String(inner.const));
      else if (Array.isArray(inner.enum)) values.push(...inner.enum.map(String));
      else if (inner.type === "number" || inner.type === "integer") numberOk = true;
      else if (inner.type === "string" && !inner.enum && inner.const === undefined) allString = false;
      else if (inner.type !== "string") allString = false;
    }
    if (values.length) return { values: [...new Set(values)], numberOk };
    if (numberOk && !allString) return { values: [], numberOk: true };
  }
  return null;
}

function typeOf(spec) {
  const resolved = resolve(spec);
  const enumeration = enumOf(spec);
  if (enumeration?.values.length && !enumeration.numberOk) return "string";
  if (resolved.type === "integer") return "number";
  if (resolved.type) return resolved.type;
  if (resolved.anyOf) {
    const types = resolved.anyOf.map(branch => resolve(branch).type).filter(Boolean);
    if (types.includes("boolean")) return "boolean";
    if (types.includes("array")) return "array";
    if (types.includes("object")) return "object";
    if (types.every(t => t === "number" || t === "integer")) return "number";
    return "string";
  }
  return "string";
}

const out = {};
function emit(id, spec, tab, group, terminalOnly) {
  const resolved = resolve(spec);
  const enumeration = enumOf(spec);
  const entry = {
    id,
    type: typeOf(spec),
    label: humanize(id.split(".").pop()),
    tab,
    group,
    description: resolved.description ?? DOC_DESCRIPTIONS.get(id)?.description ?? "",
  };
  if (resolved.default === undefined) {
    const documented = DOC_DESCRIPTIONS.get(id)?.default;
    if (documented) {
      try { entry.default = JSON.parse(documented); } catch { /* prose defaults like "Automatic" stay unset */ }
    }
  }
  if (enumeration?.values.length) entry.values = enumeration.values;
  if (enumeration?.numberOk) entry.numberOk = true;
  if (resolved.default !== undefined) entry.default = resolved.default;
  if (terminalOnly) entry.description = (entry.description ? entry.description + " " : "") + TERMINAL_NOTE;
  out[id] = entry;
}

function walk(properties, prefix, tab, group, terminalOnly) {
  for (const [key, spec] of Object.entries(properties)) {
    const id = prefix ? `${prefix}.${key}` : key;
    const resolved = resolve(spec);
    const childTerminal = terminalOnly || group === "Pi terminal" || group === "Terminal";
    if (resolved.type === "object" && resolved.properties && !resolved.patternProperties) {
      emit(id, spec, tab, group, childTerminal);
      walk(resolved.properties, id, tab, humanize(key), childTerminal);
    } else {
      emit(id, spec, tab, group, childTerminal);
    }
  }
}

for (const [key, spec] of Object.entries(schema.properties)) {
  if (EXCLUDE.has(key)) continue;
  const [tab, group] = TOP[key] ?? ["other", "General"];
  const resolved = resolve(spec);
  const terminalOnly = tab === "appearance" || group === "Terminal";
  if (resolved.type === "object" && resolved.properties && !resolved.patternProperties) {
    emit(key, spec, tab, group, terminalOnly);
    walk(resolved.properties, key, tab, group === "Pi terminal" ? "Pi terminal" : humanize(key), terminalOnly);
  } else {
    emit(key, spec, tab, group, terminalOnly);
  }
}

fs.writeFileSync(dest, JSON.stringify(out, null, 2) + "\n");
console.log(`Wrote ${Object.keys(out).length} settings controls to ${path.relative(root, dest)} (schema ${schema.$id ?? "pi settings"})`);
