import { promises as fs } from "node:fs";
import path from "node:path";
import { CONFIG_PATH, AGENT_DIR } from "./sessions.ts";

export async function readConfig() {
  let text = "";
  try {
    text = await fs.readFile(CONFIG_PATH, "utf8");
  } catch {
    text = "";
  }
  let data: any = {};
  let parseError: string | null = null;
  try {
    data = text.trim() ? JSON.parse(text) ?? {} : {};
  } catch (err: any) {
    parseError = String(err?.message ?? err);
  }
  return { path: CONFIG_PATH, text, data, parseError };
}

export async function writeConfig(next: { text?: string; data?: any }) {
  const text = next.text !== undefined ? next.text : JSON.stringify(next.data ?? {}, null, 2) + "\n";
  // validate before writing
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("settings.json must contain a JSON object");
  await fs.mkdir(path.dirname(CONFIG_PATH), { recursive: true });
  await fs.copyFile(CONFIG_PATH, CONFIG_PATH + ".bak").catch(() => {});
  const tmp = CONFIG_PATH + ".tmp";
  await fs.writeFile(tmp, text, "utf8");
  await fs.rename(tmp, CONFIG_PATH);
  return readConfig();
}

export async function listAgentDir() {
  try {
    const entries = await fs.readdir(AGENT_DIR, { withFileTypes: true });
    return entries.map((e) => ({ name: e.name, dir: e.isDirectory() }));
  } catch {
    return [];
  }
}
