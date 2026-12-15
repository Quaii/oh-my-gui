import { promises as fs } from "node:fs";
import path from "node:path";
import { AGENT_DIR } from "./sessions.ts";
import { responseLanguages, DEFAULT_CONTROL_CONFIG, type WebControlConfig } from "../../shared/control.ts";
import { presets, validateFeatures } from "../../shared/presets.ts";

export const CONTROL_PATH = process.env.OMP_WEB_CONTROL_PATH || path.join(AGENT_DIR, "web-control.json");
export async function readControl(): Promise<WebControlConfig> {
  try { return {features: [...presets.Recommended], ...validateControl(JSON.parse(await fs.readFile(CONTROL_PATH, "utf8")))}; }
  catch (error: any) { if (error.code === "ENOENT") return {...structuredClone(DEFAULT_CONTROL_CONFIG),features:[...presets.Recommended]}; throw error; }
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
export async function writeControl(value: unknown) {
  const config = validateControl(value);
  await fs.mkdir(path.dirname(CONTROL_PATH), { recursive: true });
  const previous = await fs.readFile(CONTROL_PATH, "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  const stored = { ...(previous === null ? {} : JSON.parse(previous)), ...config };
  if (previous !== null) await fs.writeFile(CONTROL_PATH + ".bak", previous, "utf8");
  await fs.writeFile(CONTROL_PATH + ".tmp", JSON.stringify(stored, null, 2), "utf8");
  await fs.rename(CONTROL_PATH + ".tmp", CONTROL_PATH);
  return config;
}
