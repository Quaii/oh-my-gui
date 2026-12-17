import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { requiresRawNumbers } from "../../shared/json-number-precision.ts";
import { CONFIG_PATH, AGENT_DIR } from "./sessions.ts";
import { readSettingsText, replaceSettingsText, writeSetting } from "./settings.ts";

function revision(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export async function readConfig() {
  const text = await readSettingsText();
  let data: any = {};
  let parseError: string | null = null;
  try {
    data = text.trim() ? JSON.parse(text) : {};
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Expected an object");
  } catch (err: any) {
    parseError = String(err?.message ?? err);
  }
  return { path: CONFIG_PATH, text, data, parseError, revision: revision(text) };
}

export function writeConfig(next: { text?: string; data?: any; revision?: string }) {
  return writeSetting(async () => {
    const previous = await readSettingsText();
    if (revision(previous) !== next.revision)
      throw Error("Settings changed on disk. Copy your edits before reloading the file.");
    if (next.text == null && requiresRawNumbers(previous))
      throw Error("This settings file contains numbers the structured editor cannot preserve. Use the raw JSON editor to save without changing them.");
    const text = next.text ?? JSON.stringify(next.data, null, 2) + "\n";
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error("settings.json must contain a JSON object");
    await replaceSettingsText(text, previous);
    return readConfig();
  });
}

export async function listAgentDir() {
  try {
    const entries = await fs.readdir(AGENT_DIR, { withFileTypes: true });
    return entries.map((e) => ({ name: e.name, dir: e.isDirectory() }));
  } catch {
    return [];
  }
}
