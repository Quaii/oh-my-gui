import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { compareStable, latestPiRelease, piAI, piPackage as packageName, type PiRelease } from "./pi-release.ts";

const run = promisify(execFile);

const npmVersion = "11.16.0";
const npmIntegrity = "A74XL8OxmcegZDMWPkWb5bEQppg8HdYwW3rBD2sPoS4UQHVajfaxBkqyzLeJ3wR0kZ+5xoTjItxXaF7eIXUsyw==";

export async function piInstallation(
  lockFile = new URL("../../pi-lock.json", import.meta.url),
  localData = process.env.LOCALAPPDATA,
) {
  if (!localData || !path.isAbsolute(localData)) throw Error("Windows couldn’t locate Local AppData.");
  const lock = await fs.readFile(lockFile, "utf8");
  return planFromLock(path.join(localData, "io.github.quaii.omp", "pi"), lock);
}

function planFromLock(parent: string, lock: string) {
  const manifest = JSON.parse(lock).packages[""] as { name: string; dependencies: Record<string, string> };
  const version: string = manifest.dependencies[packageName];
  const key = createHash("sha256").update(lock).digest("hex").slice(0, 20);
  const directory = path.join(parent, key);
  return { directory, lock, manifest, version };
}

type Installation = Awaited<ReturnType<typeof piInstallation>>;
export function piCli(directory: string) {
  return path.join(directory, "node_modules", packageName, "dist/bundle/cli.js");
}

export async function piReady({ directory, lock, manifest }: Installation) {
  try {
    if (await fs.readFile(path.join(directory, "package-lock.json"), "utf8") !== lock) return false;
    await fs.access(piCli(directory));
    for (const [name, version] of Object.entries(manifest.dependencies)) {
      const file = path.join(directory, "node_modules", name, "package.json");
      if (JSON.parse(await fs.readFile(file, "utf8")).version !== version) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Use the packaged Node executable. A system Node/npm installation is optional.
async function installPackages(stage: string, release?: PiRelease) {
  const tools = await fs.mkdtemp(path.join(stage, "tools-"));
  try {
    const response = await fetch(`https://registry.npmjs.org/npm/-/npm-${npmVersion}.tgz`, {
      signal: AbortSignal.timeout(60000), redirect: "error",
    });
    if (!response.ok) throw Error("Package manager download failed.");
    const archive = Buffer.from(await response.arrayBuffer());
    if (createHash("sha512").update(archive).digest("base64") !== npmIntegrity)
      throw Error("Package manager checksum failed.");
    await fs.writeFile(path.join(tools, "npm.tgz"), archive);
    await run(path.join(process.env.SystemRoot!, "System32", "tar.exe"), ["-xf", "npm.tgz"],
      { cwd: tools, windowsHide: true, timeout: 60000 });
    const npm = (...args: string[]) => run(process.execPath, [
      path.join(tools, "package/bin/npm-cli.js"), ...args,
      "--ignore-scripts", "--no-audit", "--no-fund", "--no-bin-links", "--engine-strict",
      "--fetch-retries=1", "--registry=https://registry.npmjs.org/",
    ], { cwd: stage, windowsHide: true, timeout: 300000 });
    if (release) {
      // Only the two Pi pins change. Resolve a lock before installing any files.
      await npm("install", "--package-lock-only", "--prefer-online");
      const lock = JSON.parse(await fs.readFile(path.join(stage, "package-lock.json"), "utf8"));
      const agent = lock.packages["node_modules/" + packageName];
      if (agent?.version !== release.version || agent.integrity !== release.integrity ||
          lock.packages["node_modules/" + piAI]?.version !== release.aiVersion)
        throw Error("The resolved Pi packages do not match the release.");
      for (const [key, pkg] of Object.entries<any>(lock.packages)) {
        if (!key) continue;
        if (!pkg.resolved?.startsWith("https://registry.npmjs.org/") || !pkg.integrity?.startsWith("sha512-"))
          throw Error("Unverified dependency in the Pi update.");
      }
    }
    await npm("ci", "--prefer-offline");
  } catch (error: any) {
    if (error?.code === "ENOSPC" || error?.stderr?.includes("ENOSPC")) throw Error("Free disk space and retry the Pi installation.");
    if (error?.stderr?.includes("EBADENGINE")) throw Error("This Pi release needs a newer Node.js runtime. Update Oh My GUI first.");
    if (!error?.code && !error?.stderr && error instanceof Error) throw error;
    throw Error("Couldn’t install Pi from npm. Check your connection and free space, then retry.");
  } finally {
    await fs.rm(tools, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function verify(directory: string, version: string, checkImports = false) {
  try {
    const imports = checkImports ? await fs.readFile(new URL("../../pi-imports.mjs", import.meta.url), "utf8") : "";
    const { stdout } = await run(process.execPath, ["--input-type=module", "-e",
      imports + '\nimport { VERSION as __piVersion } from "@earendil-works/pi-coding-agent"; console.log(__piVersion);'],
      { cwd: directory, windowsHide: true, timeout: 30000 });
    if (stdout.trim() === version) return true;
  } catch {}
  return false;
}

export async function installPi(
  plan: Installation,
  report: (message: string) => void,
  install: (stage: string) => Promise<void> = installPackages,
  checkImports = install === installPackages,
) {
  const { directory, lock, manifest, version } = plan;
  if (await piReady(plan) && await verify(directory, version, checkImports)) return version;
  report(`Installing Pi ${version} and its tools…`);
  const parent = path.dirname(directory);
  await fs.mkdir(parent, { recursive: true });
  const stage = await fs.mkdtemp(path.join(parent, "install-"));
  try {
    await fs.writeFile(path.join(stage, "package.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(stage, "package-lock.json"), lock);
    await install(stage);
    report(`Verifying Pi ${version}…`);
    if (!await piReady({ ...plan, directory: stage }) || !await verify(stage, version, checkImports))
      throw Error("Pi verification failed. Retry installation.");
    // Keep an incomplete previous copy recoverable until the replacement is ready.
    const backup = directory + ".old-" + randomUUID();
    const moved = await fs.rename(directory, backup).then(() => true, error => {
      if (error.code !== "ENOENT") throw error;
      return false;
    });
    try {
      await fs.rename(stage, directory);
    } catch (error) {
      if (moved) await fs.rename(backup, directory);
      throw error;
    }
    if (moved) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    return version;
  } finally {
    await fs.rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}

// The shipped lock identifies the compatible tool set. Switch versions by
// replacing a small pointer, never by editing a running session's node_modules.
function selectionFile(base: Installation) {
  return path.join(path.dirname(base.directory), "active-" + path.basename(base.directory) + ".json");
}

function pins(base: Installation, version: string) {
  return { ...base.manifest.dependencies, [packageName]: version, [piAI]: version };
}

async function readSelection(base: Installation) {
  try {
    const data = JSON.parse(await fs.readFile(selectionFile(base), "utf8"));
    return [data.current, data.previous].filter(key => typeof key === "string" && /^[a-f0-9]{20}$/.test(key));
  } catch { return []; }
}

async function readPlan(base: Installation, key: string) {
  const parent = path.dirname(base.directory);
  const lock = await fs.readFile(path.join(parent, key, "package-lock.json"), "utf8");
  const plan = planFromLock(parent, lock);
  const expected: Record<string, string> = pins(base, plan.version);
  const deps = Object.entries(plan.manifest.dependencies);
  if (path.basename(plan.directory) !== key || compareStable(base.version, plan.version) !== "available" ||
      deps.length !== Object.keys(expected).length || deps.some(([name, value]) => expected[name] !== value) ||
      !await piReady(plan)) return;
  return plan;
}

export async function selectedPi(base: Installation) {
  for (const key of await readSelection(base)) {
    if (key === path.basename(base.directory)) return base;
    const plan = await readPlan(base, key).catch(() => undefined);
    if (plan) return plan;
  }
  return base;
}

async function activate(base: Installation, next: Installation, previous?: Installation) {
  const file = selectionFile(base);
  const temp = file + "." + randomUUID();
  try {
    await fs.writeFile(temp, JSON.stringify({
      current: path.basename(next.directory),
      previous: previous && path.basename(previous.directory),
    }), { flag: "wx" });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
}

export async function revertPi(base: Installation, failed: Installation) {
  if (failed.directory === base.directory) return false;
  const [active, prior] = await readSelection(base);
  if (active !== path.basename(failed.directory)) return false;
  const fallback = prior && await readPlan(base, prior).catch(() => undefined);
  await activate(base, fallback || base);
  return !!fallback || await piReady(base);
}

async function stageRelease(base: Installation, release: PiRelease, report: (detail: string) => void) {
  const { version, integrity, aiVersion } = release;
  if (!integrity?.startsWith("sha512-") || aiVersion !== version)
    throw Error("This Pi release needs a different SDK. Update Oh My GUI first.");
  const parent = path.dirname(base.directory);
  await fs.mkdir(parent, { recursive: true });
  const stage = await fs.mkdtemp(path.join(parent, "install-"));
  try {
    report("Installing Pi " + version + " and its tools…");
    const manifest = { ...base.manifest, private: true, dependencies: pins(base, version) };
    await fs.writeFile(path.join(stage, "package.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(stage, "package-lock.json"), base.lock);
    await installPackages(stage, release);
    report("Verifying Pi " + version + "…");
    const candidate = planFromLock(parent, await fs.readFile(path.join(stage, "package-lock.json"), "utf8"));
    if (candidate.version !== version || !await piReady({ ...candidate, directory: stage }) ||
        !await verify(stage, version, true)) throw Error("This Pi release failed compatibility checks. Update Oh My GUI first.");
    try {
      await fs.rename(stage, candidate.directory);
    } catch (error) {
      // Another installer may have already published the same immutable lock.
      if (!await piReady(candidate) || !await verify(candidate.directory, version, true)) throw error;
    }
    const current = await selectedPi(base);
    if (compareStable(current.version, version) !== "available") return current.version;
    await activate(base, candidate, current);
    return version;
  } finally { await fs.rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
}

export async function updatePi(report: (message: string) => void, options: { setup?: boolean; expected?: string }) {
  const base = await piInstallation();
  const current = await selectedPi(base);
  let warning: string | undefined;
  try {
    report("Checking npm for the latest stable Pi…");
    const latest = await latestPiRelease().catch(() => {
      throw Error("Couldn’t reach the Pi registry. Check your connection and try again.");
    });
    if (options.expected && options.expected !== latest.version)
      throw Error("The latest Pi release changed. Check for updates again.");
    if (compareStable(current.version, latest.version) === "available")
      return { version: await stageRelease(base, latest, report), warning };
  } catch (error) {
    if (!options.setup) throw error;
    warning = "Latest Pi unavailable. Retry in Settings → Updates.";
  }
  if (current.directory !== base.directory) {
    if (await verify(current.directory, current.version, true)) return { version: current.version, warning };
    if (!options.setup) throw Error("Pi needs repair. Run the Oh My GUI installer again.");
    await revertPi(base, current);
    warning = "Pi compatibility check failed. Using the previous version.";
    const fallback = await selectedPi(base);
    if (fallback.directory !== base.directory && await verify(fallback.directory, fallback.version, true))
      return { version: fallback.version, warning };
    await activate(base, base);
  }
  return { version: await installPi(base, report), warning };
}
