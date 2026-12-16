import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { AGENT_DIR } from "./sessions.ts";
import { responseLanguages, DEFAULT_CONTROL_CONFIG, type WebControlConfig } from "../../shared/control.ts";
import { presets, validateFeatures } from "../../shared/presets.ts";

export const CONTROL_PATH = process.env.OMP_WEB_CONTROL_PATH || path.join(AGENT_DIR, "web-control.json");
async function readControlText() {
  return fs.readFile(CONTROL_PATH, "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
}
function controlConfig(raw: string | null): WebControlConfig {
  return { features: [...presets.Recommended],
    ...(raw === null ? structuredClone(DEFAULT_CONTROL_CONFIG) : validateControl(JSON.parse(raw))) };
}
export async function readControl() { return controlConfig(await readControlText()); }
export class ControlConflict extends Error {}
export function routingRevision(routing: WebControlConfig["routing"]) {
  return createHash("sha256").update(JSON.stringify(routing)).digest("hex");
}
export function featuresRevision(features: WebControlConfig["features"]) {
  const values = validateFeatures(features ?? presets.Recommended);
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
export function controlResponse(config: WebControlConfig) {
  return { ...config, routingVersion: routingRevision(config.routing), featuresVersion: featuresRevision(config.features) };
}
export function validateControl(value: any): WebControlConfig {
  // Legacy OMP-era configs may still carry personas/defaultPersona; ignore them.
  if (!value || !value.routing) throw new Error("Invalid web control configuration");
  const r = value.routing;
  if (typeof r.enabled !== "boolean" || typeof r.name !== "string" || !r.classifier || typeof r.classifier.prompt !== "string" || r.classifier.prompt.length > 30_000) throw new Error("Invalid routing configuration");
  if (!Array.isArray(r.branches) || !Array.isArray(r.targets) || r.branches.length < 1 || r.branches.length > 12 || r.targets.length > 12) throw new Error("Use between 1 and 12 routing conditions and targets");
  const ids = new Set(r.targets.map((t: any) => t.id));
  if (ids.size !== r.targets.length || [...ids].some(id => typeof id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(id) || id === "classifier")) throw new Error("Routing model IDs must be unique");
  if (typeof r.classifier.provider !== "string" || typeof r.classifier.modelId !== "string") throw new Error("Invalid classifier model");
  const branches = new Set<string>();
  for (const b of r.branches) {
    if (!/^[a-zA-Z0-9_-]+$/.test(b.id) || b.id === "classifier" || ids.has(b.id) || branches.has(b.id) || !ids.has(b.target) || typeof b.label !== "string" || b.label.length > 200) throw new Error("Every routing condition needs a unique ID and a connected model");
    branches.add(b.id);
  }
  for (const t of r.targets) if (typeof t.provider !== "string" || typeof t.modelId !== "string" || (r.enabled && (!t.provider || !t.modelId))) throw new Error("Choose a model for every routing target before enabling routing");
  for (const t of r.targets) if (t.thinking && !["inherit", "off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(t.thinking)) throw new Error("Choose a supported thinking level");
  if (r.positions && Object.values<any>(r.positions).some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y))) throw new Error("Invalid routing node position");
  if (r.enabled && (!r.classifier.provider || !r.classifier.modelId)) throw new Error("Choose a classifier model before enabling routing");
  if (r.classifyEachMessage !== undefined && typeof r.classifyEachMessage !== "boolean") throw new Error("classifyEachMessage must be a boolean");
  for (const [field, label] of [["fallback", "Fallback"], ["afterEdit", "After-edit"], ["retryOn", "Retry"]] as const) {
    const value = r[field];
    if (value === undefined || value === null) continue;
    if (typeof value.provider !== "string" || typeof value.modelId !== "string" || !value.provider || !value.modelId)
      throw new Error(`${label} target needs a provider and model, or clear it`);
    if (value.thinking && !["inherit", "off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(value.thinking))
      throw new Error(`Choose a supported thinking level for the ${label.toLowerCase()} target`);
  }
  const projects = value.projects ?? [];
  if (!Array.isArray(projects) || projects.some((p: any) => typeof p.id !== "string" || typeof p.name !== "string" || typeof p.path !== "string")) throw new Error("Invalid project list");
  for (const project of projects) {
    if (project.chatModel === undefined) continue;
    const valid = (field: unknown) => typeof field === "string" && field.trim() && field.length <= 512;
    if (!valid(project.chatModel?.provider) || !valid(project.chatModel?.modelId))
      throw new Error("Choose a provider and model for this project.");
  }
  if (value.responseLanguage !== undefined && !responseLanguages.includes(value.responseLanguage))
    throw Error("Choose a supported response language.");
  return { routing: r, projects, ...(value.responseLanguage ? { responseLanguage: value.responseLanguage } : {}), ...(value.features === undefined ? {} : { features: validateFeatures(value.features) }) };
}
let pendingControl = Promise.resolve();
export function updateControl(change: (current: WebControlConfig) => unknown | Promise<unknown>) {
  const operation = pendingControl.then(async () => {
    const previous = await readControlText();
    const current = controlConfig(previous);
    const next = await change(current);
    if (next === undefined) return current;
    const config = validateControl(next);
    const stored = { ...(previous === null ? {} : JSON.parse(previous)), ...config };
    await fs.mkdir(path.dirname(CONTROL_PATH), { recursive: true });
    const staging = CONTROL_PATH + "." + randomUUID() + ".tmp";
    try {
      await fs.writeFile(staging, JSON.stringify(stored, null, 2), { encoding: "utf8", mode: 0o600, flag: "wx" });
      if (await readControlText() !== previous)
        throw new ControlConflict("Settings changed on disk. Reload before saving.");
      if (previous !== null) await fs.writeFile(CONTROL_PATH + ".bak", previous, "utf8");
      await fs.rename(staging, CONTROL_PATH);
    } finally { await fs.rm(staging, { force: true }); }
    return config;
  });
  pendingControl = operation.then(() => undefined, () => undefined);
  return operation;
}
export async function writeControl(value: unknown) {
  return updateControl(() => value);
}
