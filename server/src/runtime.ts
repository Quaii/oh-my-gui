import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { PI_BINARY, piArgs, piDisplay } from "./pi.ts";
import { AGENT_DIR, CONFIG_PATH } from "./sessions.ts";
import { readSettings } from "./settings.ts";
import { readUsageDetails } from "./usage-details.ts";

let version: Promise<string> | undefined;
export function runtimeVersion() {
  return version ??= new Promise<string>(resolve => execFile(PI_BINARY, piArgs(["--version"]), { timeout: 10_000, windowsHide: true }, (error, stdout) => resolve(error ? "Unavailable" : String(stdout).trim())));
}
let usageCache: { at: number; tz: string; value: any } | null = null;
export async function runtimeUsage(timeZone = "UTC") {
  try { new Intl.DateTimeFormat("en", { timeZone }); } catch { timeZone = "UTC"; }
  if (!usageCache || usageCache.tz !== timeZone || Date.now() - usageCache.at >= 20_000) {
    usageCache = { at: Date.now(), tz: timeZone, value: await readUsageDetails(AGENT_DIR, timeZone) };
  }
  return usageCache.value;
}
export async function runtimeInfo(bridges: { key: string; cwd: string; alive: boolean; startedAt: number }[]) {
  const [v, settings] = await Promise.all([runtimeVersion(), readSettings()]);
  return { version: v, executable: piDisplay(), agentDir: AGENT_DIR, configPath: CONFIG_PATH, platform: `${os.platform()} ${os.arch()}`, nodeVersion: process.version, bridges, settingCount: settings.settings.length, runtimeKind: "pi-sdk-in-process" };
}
export async function rpcCatalog() {
  return JSON.parse(await fs.readFile(fileURLToPath(new URL("../data/rpc-commands.json", import.meta.url)), "utf8"));
}
