import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const packageName = "@earendil-works/pi-coding-agent";
const npmVersion = "11.16.0";
const npmIntegrity = "A74XL8OxmcegZDMWPkWb5bEQppg8HdYwW3rBD2sPoS4UQHVajfaxBkqyzLeJ3wR0kZ+5xoTjItxXaF7eIXUsyw==";

export async function piInstallation(
  lockFile = new URL("../../pi-lock.json", import.meta.url),
  localData = process.env.LOCALAPPDATA,
) {
  if (!localData || !path.isAbsolute(localData)) throw Error("Windows couldn’t locate Local AppData.");
  const lock = await fs.readFile(lockFile, "utf8");
  const manifest = JSON.parse(lock).packages[""];
  const version: string = manifest.dependencies[packageName];
  const key = createHash("sha256").update(lock).digest("hex").slice(0, 20);
  const directory = path.join(localData, "io.github.quaii.omp", "pi", key);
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
async function installPackages(stage: string) {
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
    await run(process.execPath, [path.join(tools, "package/bin/npm-cli.js"), "ci",
      "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline", "--no-bin-links",
      "--fetch-retries=1", "--registry=https://registry.npmjs.org/"],
      { cwd: stage, windowsHide: true, timeout: 300000 });
  } catch {
    throw Error("Couldn’t install Pi from npm. Check your connection and free space, then retry.");
  } finally {
    await fs.rm(tools, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function verify(directory: string, version: string) {
  try {
    const { stdout } = await run(process.execPath, ["--input-type=module", "-e",
      'import { VERSION } from "@earendil-works/pi-coding-agent"; console.log(VERSION);'],
      { cwd: directory, windowsHide: true, timeout: 30000 });
    if (stdout.trim() === version) return true;
  } catch {}
  return false;
}

export async function installPi(
  plan: Installation,
  report: (message: string) => void,
  install = installPackages,
) {
  const { directory, lock, manifest, version } = plan;
  if (await piReady(plan) && await verify(directory, version)) return version;
  report(`Installing Pi ${version} and its tools…`);
  const parent = path.dirname(directory);
  await fs.mkdir(parent, { recursive: true });
  const stage = await fs.mkdtemp(path.join(parent, "install-"));
  try {
    await fs.writeFile(path.join(stage, "package.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(stage, "package-lock.json"), lock);
    await install(stage);
    report(`Verifying Pi ${version}…`);
    if (!await piReady({ ...plan, directory: stage }) || !await verify(stage, version))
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
