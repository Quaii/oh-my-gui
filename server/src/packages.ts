import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import semver from "semver";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { DefaultPackageManager, SettingsManager, ProjectTrustStore, type ProgressEvent } from "@earendil-works/pi-coding-agent";
import { AGENT_DIR } from "./sessions.ts";
import { invalidateSettings } from "./settings.ts";
import { packageMatches, type GalleryPackage, type GalleryPage } from "../../shared/marketplace.ts";
import { availableVersions, packageDependencies, catalogRelease, verifyInstall } from "./marketplace.ts";
import { invalidateSkills } from "./skills.ts";
import { ConfigConflict, observedBytes, opaqueVersion, replaceObservedFile } from "./versioned-file.ts";

const sdkPeers = new Set(["@earendil-works/pi-coding-agent", "@earendil-works/pi-ai", "@earendil-works/pi-agent-core", "@earendil-works/pi-tui"]);
type Deps = ReturnType<typeof packageDependencies>;

function hostIssues(deps: Deps) {
  return deps.filter(d => d.kind === "peerDependencies" && sdkPeers.has(d.name) &&
    semver.validRange(d.range) && !semver.satisfies(VERSION, d.range))
    .map(d => d.name + " requires " + d.range + " · bundled " + VERSION);
}

// Resolve metadata without importing or executing an extension.
async function dependencyIssues(pkg: PackageInfo) {
  if (!pkg.installedPath || !pkg.dependencies) return [];
  const resolver = createRequire(path.resolve(pkg.installedPath, "package.json"));
  const issues = hostIssues(pkg.dependencies);
  for (const dep of pkg.dependencies) {
    if (dep.optional || (dep.kind === "peerDependencies" && sdkPeers.has(dep.name))) continue;
    if (!semver.validRange(dep.range)) continue;
    let version: string | undefined;
    for (const root of resolver.resolve.paths(dep.name) ?? []) {
      try {
        const manifest = JSON.parse(await fs.readFile(path.join(root,dep.name,"package.json"),"utf8"));
        if (typeof manifest.version === "string") version = manifest.version;
        break;
      } catch { continue; }
    }
    if (!version || !semver.satisfies(version, dep.range))
      issues.push(dep.name + " requires " + dep.range + " · " + (version || "unresolved"));
  }
  return issues;
}

function previousFile(cwd: string, scope: string, name: string) {
  const identity = JSON.stringify([scope, scope === "project" ? path.resolve(cwd) : "", name]);
  return path.join(AGENT_DIR, "gui-package-history", createHash("sha256").update(identity).digest("hex"));
}
async function remember(cwd: string, pkg: PackageInfo) {
  if (!pkg.name || !pkg.version || !pkg.source.startsWith("npm:") || !catalogRelease(pkg.name,pkg.version)) return;
  const file = previousFile(cwd,pkg.scope,pkg.name);
  await fs.mkdir(path.dirname(file), { recursive:true, mode:0o700 });
  const temp = file + "." + randomUUID();
  await fs.writeFile(temp,pkg.version,{flag:"wx",mode:0o600});
  await fs.rename(temp,file);
}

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
  dependencies?: ReturnType<typeof packageDependencies>;
}

async function packageMeta(installedPath?: string) {
  if (!installedPath) return {};
  const manifest = await fs.readFile(path.join(installedPath, "package.json"), "utf8").catch(() => null);
  if (!manifest) return {};
  try {
    const data = JSON.parse(manifest);
    const repository = typeof data.repository === "string" ? data.repository : data.repository?.url;
    return {
      dependencies: packageDependencies(data),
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

const SOURCE = /^(npm:[@a-zA-Z0-9][\w.@+/-]*|git:[^\s]+|https?:\/\/[^\s]+|ssh:\/\/[^\s]+|\.{1,2}[\\/][^\s]+|[a-zA-Z]:[\\/][^\s]+|\/[^\s]+)$/;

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
  versions?: string[];
  previous?: string;
  compatible?: string;
  issues?: string[];
  dependencies?: ReturnType<typeof packageDependencies>;
}

/** install/remove/update/check-updates/list through the SDK package manager. */
export function packageAction(body: any, cwd: string): Promise<PackageActionResult> {
  const action = String(body?.action ?? "");
  const scope: "user" | "project" = body?.scope === "project" ? "project" : "user";
  if (!["install", "remove", "uninstall", "update", "check-updates", "list", "versions", "preview", "pin", "inspect"].includes(action))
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
        const before = await listPackages(cwd);
        await manager.update(target);
        const after = await listPackages(cwd);
        for (const pkg of before) {
          if (after.some(p => p.scope === pkg.scope && p.name === pkg.name && p.version && p.version !== pkg.version))
            await remember(cwd, pkg);
        }
        invalidateSettings(); invalidateSkills();
        return { ok: true, output: output() || "Packages updated.", events, restartRequired: true };
      }
      const source = validateSource(String(body.target ?? ""));
      if (action === "inspect" || action === "versions" || action === "preview" || action === "pin") {
        const find = async () => (await listPackages(cwd)).find(item => item.source === source && item.scope === scope);
        const installed = await find();
        if (action === "inspect" && installed)
          return { ok:true, events, output:"", restartRequired:false, issues: await dependencyIssues(installed) };
        if (!installed?.name || !installed.version || !catalogRelease(installed.name, installed.version) ||
            !(source === "npm:" + installed.name || source.startsWith("npm:" + installed.name + "@"))) {
          throw Error("Select an installed npm package.");
        }
        const { name, version } = installed;
        if (action === "versions") {
          const releases = await availableVersions(name, deps => !hostIssues(deps).length);
          const previous = await fs.readFile(previousFile(cwd,scope,name),"utf8").catch(() => "");
          return { ok: true, events, output: "", restartRequired: false, ...releases,
            previous: previous !== version && releases.versions.includes(previous) ? previous : undefined };
        }
        if (!catalogRelease(name, body.version) || body.currentVersion !== version)
          throw Error("The selected release changed. Refresh Installed packages.");
        const pick = await verifyInstall("npm:" + name + "@" + body.version);
        const issues = hostIssues(pick.dependencies);
        if (action === "preview") return { issues, ok: true, events, output: "", restartRequired: false, dependencies: pick.dependencies };
        if (issues.length) throw Error(issues.join("\n"));
        if ((await find())?.version !== version) throw Error("Package changed during review. Refresh Installed packages.");
        if (body.version !== version) await remember(cwd, installed);
        await manager.installAndPersist(pick.source, { local: scope === "project" });
        invalidateSettings(); invalidateSkills();
        const actual = await packageMeta(manager.getInstalledPath(pick.source, scope));
        if (actual.name !== name || actual.version !== body.version)
          throw Error("Pi could not verify the installed version. Refresh Installed packages.");
        return { ok: true, events, output: name + " " + version + " → " + actual.version, restartRequired: true };
      }
      if (action === "install") {
        const pick = await verifyInstall(source);
        const issues = hostIssues(pick.dependencies);
        if (issues.length) throw Error(issues.join("\n"));
        const existing = (await listPackages(cwd)).some(pkg => pkg.scope === scope && (
          pkg.name === pick.name || pkg.source === "npm:" + pick.name || pkg.source.startsWith("npm:" + pick.name + "@")
        ));
        if (existing) throw new Error("This package is already configured. Check Installed packages first.");
        await manager.installAndPersist(pick.source, { local: scope === "project" });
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
export function packageConfig(cwd: string, source: string, scope: "user" | "project", text?: string, version?: string) {
  const run = async () => {
    const manager = managerFor(cwd, scope);
    const installedPath = manager.getInstalledPath(validateSource(source), scope);
    if (!installedPath) throw new Error("This package is not installed in the selected scope.");
    const root = await fs.realpath(installedPath);
    if (!(await fs.stat(root)).isDirectory()) {
      if (text !== undefined) throw Error("This single-file extension does not have a package config.");
      return { path: null, exists: false, text: "", version: opaqueVersion(root, null) };
    }
    let file: string | null = null;
    for (const name of CONFIG_NAMES) {
      const candidate = path.join(root, name);
      const stat = await fs.lstat(candidate).catch(error => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (stat?.isFile()) { file = candidate; break; }
    }
    const identity = JSON.stringify([root, file]);
    const before = file ? await observedBytes(file) : null;
    const currentVersion = opaqueVersion(identity, before);
    if (text === undefined)
      return { path: file, exists: before !== null, text: before?.toString("utf8") ?? "", version: currentVersion };
    if (version !== currentVersion) throw new ConfigConflict();
    if (Buffer.byteLength(text) > 512_000) throw new Error("Config file is too large");
    try { JSON.parse(text); } catch (error: any) { throw new Error(`Config is not valid JSON: ${error.message}`); }
    const destination = file ?? path.join(root, "config.json");
    await replaceObservedFile(destination, before, text);
    invalidateSettings();
    return { path: destination, exists: true, text, version: opaqueVersion(JSON.stringify([root, destination]), text) };
  };
  return text === undefined ? run() : serialized(run);
}

/**
 * Live npm registry search restricted to the official `pi-package` keyword.
 * Defensive parsing and a hard timeout; the gallery is uncurated npm content.
 */
export async function searchPackages(query: string, from = 0, size = 30): Promise<GalleryPage> {
  const text = query.trim() ? `${query.trim().slice(0, 200)} keywords:pi-package` : "keywords:pi-package";
  const safeFrom = Number.isSafeInteger(from) && from >= 0 ? from : 0;
  const safeSize = Number.isSafeInteger(size) && size >= 1 && size <= 50 ? size : 30;
  const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(text)}&size=${safeSize}&from=${safeFrom}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`npm registry search failed (${response.status})`);
  const data: any = await response.json().catch(() => null);
  const objects = Array.isArray(data?.objects) ? data.objects : [];
  const packages: GalleryPackage[] = objects.flatMap((entry: any) => {
    const pkg = entry?.package;
    if (!catalogRelease(pkg?.name, pkg?.version) || !Array.isArray(pkg.keywords) || !pkg.keywords.includes("pi-package")) return [];
    const description = typeof pkg.description === "string" ? pkg.description.slice(0, 500) : "";
    if (query.trim()) {
      const tags = pkg.keywords.filter((tag: unknown) => typeof tag === "string" && tag !== "pi-package");
      if (!packageMatches(query, pkg.name, description, tags.join(" "))) return [];
    }
    return [{
      id: pkg.name,
      name: pkg.name,
      version: pkg.version,
      description,
      npmUrl: `https://www.npmjs.com/package/${pkg.name}`,
      publishedAt: typeof pkg.date === "string" ? pkg.date : undefined,
      downloadsLastMonth: Number.isSafeInteger(entry.downloads?.monthly) && entry.downloads.monthly >= 0 ? entry.downloads.monthly : null,
    }];
  });
  // Fall back to the public downloads API for missing data. Bulk lookups reject scoped
  // packages, so those get individual best-effort requests (capped per page).
  if (packages.length) {
    const apply = (pkg: GalleryPackage, count: unknown) => {
      if (typeof count === "number" && Number.isFinite(count)) pkg.downloadsLastMonth = count;
    };
    const unscoped = packages.filter(pkg => pkg.downloadsLastMonth === null && !pkg.id.startsWith("@"));
    const scoped = packages.filter(pkg => pkg.downloadsLastMonth === null && pkg.id.startsWith("@")).slice(0, 12);
    await Promise.all([
      (async () => {
        if (!unscoped.length) return;
        try {
          const names = unscoped.map(pkg => encodeURIComponent(pkg.id)).join(",");
          const response = await fetch(`https://api.npmjs.org/downloads/point/last-month/${names}`, { signal: AbortSignal.timeout(10_000) });
          if (!response.ok) return;
          const data: any = await response.json().catch(() => null);
          for (const pkg of unscoped) apply(pkg, data?.[pkg.id]?.downloads ?? (unscoped.length === 1 ? data?.downloads : undefined));
        } catch { /* downloads stay null */ }
      })(),
      ...scoped.map(async pkg => {
        try {
          const response = await fetch(`https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(pkg.id)}`, { signal: AbortSignal.timeout(10_000) });
          if (!response.ok) return;
          const data: any = await response.json().catch(() => null);
          apply(pkg, data?.downloads);
        } catch { /* downloads stay null */ }
      }),
    ]);
  }
  // Page offsets refer to registry entries, including any discarded suggestions.
  const total = typeof data?.total === "number" ? data.total : packages.length;
  const end = objects.length < safeSize ? safeFrom + objects.length : total;
  return { total: !safeFrom && end <= safeSize ? packages.length : end, from: safeFrom, packages };
}
