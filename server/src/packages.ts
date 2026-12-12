import { promises as fs } from "node:fs";
import path from "node:path";
import { DefaultPackageManager, SettingsManager, ProjectTrustStore, type ProgressEvent } from "@earendil-works/pi-coding-agent";
import { AGENT_DIR } from "./sessions.ts";
import { invalidateSettings } from "./settings.ts";
import { verifyInstall } from "./marketplace.ts";
import { invalidateSkills } from "./skills.ts";

const trustStore = new ProjectTrustStore(AGENT_DIR);

function managerFor(cwd: string, scope: "user" | "project") {
  const trusted = scope === "project" && canManageProjectPackages(cwd);
  if (scope === "project" && !trusted) throw new Error("This project is not trusted. Grant trust in the session before managing project packages.");
  const settingsManager = SettingsManager.create(cwd, AGENT_DIR, { projectTrusted: trusted });
  return new DefaultPackageManager({ cwd, agentDir: AGENT_DIR, settingsManager, commandOutput: "capture" });
}

export interface PackageInfo {
  source: string;
  scope: "user" | "project";
  filtered: boolean;
  installedPath?: string;
  name?: string;
  version?: string;
  description?: string;
  homepage?: string;
  repository?: string;
}

async function packageMeta(installedPath?: string) {
  if (!installedPath) return {};
  const manifest = await fs.readFile(path.join(installedPath, "package.json"), "utf8").catch(() => null);
  if (!manifest) return {};
  try {
    const data = JSON.parse(manifest);
    const repository = typeof data.repository === "string" ? data.repository : data.repository?.url;
    return {
      name: typeof data.name === "string" ? data.name : undefined,
      version: typeof data.version === "string" ? data.version : undefined,
      description: typeof data.description === "string" ? data.description : undefined,
      homepage: typeof data.homepage === "string" ? data.homepage : undefined,
      repository: typeof repository === "string" ? repository.replace(/^git\+/, "").replace(/\.git$/, "") : undefined,
    };
  } catch {
    return {};
  }
}

export function canManageProjectPackages(cwd: string) {
  return trustStore.get(cwd) === true;
}

export async function listPackages(cwd: string): Promise<PackageInfo[]> {
  const manager = managerFor(cwd, canManageProjectPackages(cwd) ? "project" : "user");
  const configured = manager.listConfiguredPackages();
  return Promise.all(configured.map(async entry => ({
    source: entry.source,
    scope: entry.scope,
    filtered: entry.filtered,
    installedPath: entry.installedPath,
    ...(await packageMeta(entry.installedPath)),
  })));
}

const SOURCE = /^(npm:[@a-zA-Z0-9][\w.@/-]*|git:[^\s]+|https?:\/\/[^\s]+|ssh:\/\/[^\s]+|\.{1,2}[\\/][^\s]+|[a-zA-Z]:[\\/][^\s]+|\/[^\s]+)$/;

function validateSource(source: string) {
  if (typeof source !== "string" || !source.trim() || source.length > 2000 || source.startsWith("-") || /[\0\r\n]/.test(source))
    throw new Error("Enter a package source: npm:<name>, git:<url>, https://… or a local path");
  if (!SOURCE.test(source.trim())) throw new Error("Unsupported package source. Use npm:<name>, git:<url>, an https/ssh URL or a local path.");
  return source.trim();
}

let pending = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const result = pending.then(task, task);
  pending = result.then(() => {}, () => {});
  return result;
}

export interface PackageActionResult {
  ok: true;
  output: string;
  events: ProgressEvent[];
  restartRequired: boolean;
  updates?: { source: string; displayName: string; type: string; scope: string }[];
  packages?: PackageInfo[];
}

/** install/remove/update/check-updates/list through the SDK package manager. */
export function packageAction(body: any, cwd: string): Promise<PackageActionResult> {
  const action = String(body?.action ?? "");
  const scope: "user" | "project" = body?.scope === "project" ? "project" : "user";
  if (!["install", "remove", "uninstall", "update", "check-updates", "list"].includes(action))
    throw new Error("Unsupported package action");
  return serialized(async () => {
    const manager = managerFor(cwd, scope);
    const events: ProgressEvent[] = [];
    manager.setProgressCallback(event => events.push(event));
    const output = () => events.map(event => event.message ?? `${event.action} ${event.source}: ${event.type}`).join("\n");
    try {
      if (action === "list") return { ok: true, output: "", events, restartRequired: false, packages: await listPackages(cwd) };
      if (action === "check-updates") {
        const updates = await manager.checkForAvailableUpdates();
        return { ok: true, output: updates.map(update => `${update.displayName} (${update.scope})`).join("\n") || "All packages are up to date.", events, restartRequired: false, updates };
      }
      if (action === "update") {
        const target = body.target ? validateSource(String(body.target)) : undefined;
        await manager.update(target);
        invalidateSettings(); invalidateSkills();
        return { ok: true, output: output() || "Packages updated.", events, restartRequired: true };
      }
      const source = validateSource(String(body.target ?? ""));
      if (action === "install") {
        const pick = await verifyInstall(source);
        const existing = (await listPackages(cwd)).some(pkg => pkg.scope === scope && (
          pkg.name === pick.name || pkg.source === "npm:" + pick.name || pkg.source.startsWith("npm:" + pick.name + "@")
        ));
        if (existing) throw new Error("This package is already configured. Check Installed packages first.");
        await manager.installAndPersist(source, { local: scope === "project" });
      } else {
        const removed = await manager.removeAndPersist(source, { local: scope === "project" });
        if (!removed) throw new Error("No configured package matches that source.");
      }
      invalidateSettings(); invalidateSkills();
      return { ok: true, output: output() || `${action === "install" ? "Installed" : "Removed"} ${source}`, events, restartRequired: true };
    } finally {
      manager.setProgressCallback(undefined);
    }
  });
}

const CONFIG_NAMES = new Set(["config.json", "pi.config.json", "settings.json"]);

/** Guarded read/write of a package's own config file inside its installed root. */
export async function packageConfig(cwd: string, source: string, scope: "user" | "project", text?: string) {
  const manager = managerFor(cwd, scope);
  const installedPath = manager.getInstalledPath(validateSource(source), scope);
  if (!installedPath) throw new Error("This package is not installed in the selected scope.");
  const root = await fs.realpath(installedPath);
  const candidates = [...CONFIG_NAMES].map(name => path.join(root, name));
  let file: string | null = null;
  for (const candidate of candidates) {
    const stat = await fs.lstat(candidate).catch(() => null);
    if (stat?.isFile()) { file = candidate; break; }
  }
  if (!file) {
    if (text === undefined) return { path: null, exists: false, text: "" };
    file = path.join(root, "config.json");
  }
  const real = await fs.realpath(file).catch(() => file);
  const relative = path.relative(root, real);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Config file is outside the package root");
  if (text !== undefined) {
    if (Buffer.byteLength(text) > 512_000) throw new Error("Config file is too large");
    try { JSON.parse(text); } catch (error: any) { throw new Error(`Config is not valid JSON: ${error.message}`); }
    await fs.copyFile(file, file + ".bak").catch(() => {});
    await fs.writeFile(file + ".tmp", text, "utf8");
    await fs.rename(file + ".tmp", file);
    invalidateSettings();
  }
  const content = await fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; });
  return { path: file, exists: true, text: content };
}

export interface MarketplacePackage {
  id: string;
  name: string;
  version: string;
  description: string;
  keywords: string[];
  npmUrl: string;
  repository?: string;
  publishedAt?: string;
  downloadsLastWeek: number | null;
}

/**
 * Live npm registry search restricted to the official `pi-package` keyword.
 * Defensive parsing and a hard timeout; the gallery is uncurated npm content.
 */
export async function searchPackages(query: string, from = 0, size = 30): Promise<{ total: number; from: number; packages: MarketplacePackage[] }> {
  const text = query.trim() ? `${query.trim().slice(0, 200)} keywords:pi-package` : "keywords:pi-package";
  const safeFrom = Number.isSafeInteger(from) && from >= 0 ? from : 0;
  const safeSize = Number.isSafeInteger(size) && size >= 1 && size <= 50 ? size : 30;
  const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(text)}&size=${safeSize}&from=${safeFrom}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`npm registry search failed (${response.status})`);
  const data: any = await response.json().catch(() => null);
  const objects = Array.isArray(data?.objects) ? data.objects : [];
  const packages: MarketplacePackage[] = objects.flatMap((entry: any) => {
    const pkg = entry?.package;
    if (!pkg || typeof pkg.name !== "string" || !/^[@a-zA-Z0-9][\w.@/-]*$/.test(pkg.name)) return [];
    const keywords = Array.isArray(pkg.keywords) ? pkg.keywords.filter((k: any) => typeof k === "string").slice(0, 20) : [];
    if (!keywords.includes("pi-package")) return [];
    const repository = typeof pkg.links?.repository === "string" ? pkg.links.repository : undefined;
    return [{
      id: pkg.name,
      name: pkg.name,
      version: typeof pkg.version === "string" ? pkg.version : "",
      description: typeof pkg.description === "string" ? pkg.description.slice(0, 500) : "",
      keywords,
      npmUrl: `https://www.npmjs.com/package/${encodeURIComponent(pkg.name)}`,
      repository,
      publishedAt: typeof pkg.date === "string" ? pkg.date : undefined,
      downloadsLastWeek: Number.isSafeInteger(entry.downloads?.weekly) && entry.downloads.weekly >= 0 ? entry.downloads.weekly : null,
    }];
  });
  // Fall back to the public downloads API for missing data. Bulk lookups reject scoped
  // packages, so those get individual best-effort requests (capped per page).
  if (packages.length) {
    const apply = (pkg: MarketplacePackage, count: unknown) => {
      if (typeof count === "number" && Number.isFinite(count)) pkg.downloadsLastWeek = count;
    };
    const unscoped = packages.filter(pkg => pkg.downloadsLastWeek === null && !pkg.id.startsWith("@"));
    const scoped = packages.filter(pkg => pkg.downloadsLastWeek === null && pkg.id.startsWith("@")).slice(0, 12);
    await Promise.all([
      (async () => {
        if (!unscoped.length) return;
        try {
          const names = unscoped.map(pkg => encodeURIComponent(pkg.id)).join(",");
          const response = await fetch(`https://api.npmjs.org/downloads/point/last-week/${names}`, { signal: AbortSignal.timeout(10_000) });
          if (!response.ok) return;
          const data: any = await response.json().catch(() => null);
          for (const pkg of unscoped) apply(pkg, data?.[pkg.id]?.downloads ?? (unscoped.length === 1 ? data?.downloads : undefined));
        } catch { /* downloads stay null */ }
      })(),
      ...scoped.map(async pkg => {
        try {
          const response = await fetch(`https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(pkg.id)}`, { signal: AbortSignal.timeout(10_000) });
          if (!response.ok) return;
          const data: any = await response.json().catch(() => null);
          apply(pkg, data?.downloads);
        } catch { /* downloads stay null */ }
      }),
    ]);
  }
  const total = typeof data?.total === "number" ? data.total : packages.length;
  return { total: objects.length < safeSize ? safeFrom + objects.length : total, from: safeFrom, packages };
}
