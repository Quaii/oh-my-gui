import { compareStable, latestPiRelease } from "./pi-release.ts";
import { execFile } from "node:child_process";
import { VERSION as sdkVersion } from "@earendil-works/pi-coding-agent";
import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { PI_BINARY, piArgs, piDisplay } from "./pi.ts";
import { AGENT_DIR, CONFIG_PATH, customSessionDir } from "./sessions.ts";
import { readSettings } from "./settings.ts";
import { readUsageDetails } from "./usage-details.ts";

// Sessions run the imported SDK. The optional CLI can be a different installation
// and may have changed since the last refresh, including after a failed probe.
export function runtimeVersion() {
  return sdkVersion;
}

function cliVersion() {
  return new Promise<string | null>(resolve => execFile(PI_BINARY, piArgs(["--version"]), {
    timeout: 10000, maxBuffer: 65536, windowsHide: true,
  }, (error, stdout) => resolve(error ? null : stdout.trim() || null)));
}

export async function checkPiRelease() {
  const { version: latest } = await latestPiRelease();
  const status = compareStable(sdkVersion, latest);
  // Only identify CLI output we can parse. A missing CLI never blocks SDK status.
  const cli = (await cliVersion())?.match(/^(?:pi\s+)?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/i)?.[1];
  return { installed: sdkVersion, latest, status, cli: cli ? { version: cli, status: compareStable(cli, latest) } : null };
}

let usageCache: { at: number; tz: string; dir?: string; scope: string; value: any } | null = null;
export async function runtimeUsage(timeZone = "UTC", published=false, filters?: URLSearchParams) {
  try { new Intl.DateTimeFormat("en", { timeZone }); } catch { timeZone = "UTC"; }
  const dir = customSessionDir();
  const provider = filters?.get("provider") ?? "";
  const days = Number(filters?.get("days")) || 0;
  const period = [1, 7, 30, 90].includes(days) ? days : 0;
  const scope = JSON.stringify([provider, period]);
  if(published)return readUsageDetails(AGENT_DIR,timeZone,Date.now(),dir,true,period,provider);
  if (!usageCache || usageCache.scope !== scope || usageCache.tz !== timeZone || usageCache.dir !== dir || Date.now() - usageCache.at >= 20_000) {
    usageCache = { at: Date.now(), tz: timeZone, dir, scope, value: await readUsageDetails(AGENT_DIR, timeZone, Date.now(), dir, false, period,provider) };
  }
  return usageCache.value;
}
export async function runtimeInfo(bridges: { key: string; cwd: string; alive: boolean; startedAt: number }[]) {
  const [cli, settings] = await Promise.all([cliVersion(), readSettings()]);
  return { version: runtimeVersion(), cliVersion: cli, executable: piDisplay(), agentDir: AGENT_DIR, configPath: CONFIG_PATH, platform: `${os.platform()} ${os.arch()}`, nodeVersion: process.version, bridges, settingCount: settings.settings.length, runtimeKind: "pi-sdk-in-process" };
}
export async function rpcCatalog() {
  return JSON.parse(await fs.readFile(fileURLToPath(new URL("../data/rpc-commands.json", import.meta.url)), "utf8"));
}
