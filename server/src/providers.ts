import { promises as fs } from "node:fs";
import path from "node:path";
import { ModelRuntime, ModelRegistry } from "@earendil-works/pi-coding-agent";
import { AGENT_DIR } from "./sessions.ts";
import { KEYLESS_PLACEHOLDER, legacyLocalProviders, modelsPath } from "./model-config.ts";

const authPath = () => path.join(AGENT_DIR, "auth.json");
const PROVIDER_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export interface ProviderStatus {
  id: string;
  name: string;
  authenticated: boolean;
  source?: string;
  label?: string;
}

let pendingWrite = Promise.resolve();

export async function createModelRuntime(agentDir = AGENT_DIR) {
  const file = modelsPath(agentDir);
  const runtime = await ModelRuntime.create({
    authPath: path.join(agentDir, "auth.json"),
    modelsPath: file,
    signal: AbortSignal.timeout(15_000),
  });
  for (const id of await legacyLocalProviders(file)) {
    if (runtime.getProvider(id) && !runtime.hasConfiguredAuth(id)) {
      runtime.registerProvider(id, { apiKey: KEYLESS_PLACEHOLDER });
    }
  }
  return runtime;
}

/** Authoritative provider list and credential status from the Pi model registry. */
export async function listProviders(): Promise<ProviderStatus[]> {
  const runtime = await createModelRuntime();
  const registry = new ModelRegistry(runtime);
  const ids = [...new Set(registry.getAll().map(model => model.provider))].sort();
  return ids.map(id => {
    const status = registry.getProviderAuthStatus(id);
    return {
      id,
      name: registry.getProvider(id)?.name ?? id,
      authenticated: !!status?.configured,
      source: status?.source,
      label: status?.label,
    };
  });
}

async function readAuth(): Promise<Record<string, any>> {
  const text = await fs.readFile(authPath(), "utf8").catch(error => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (!text.trim()) return {};
  let data: any;
  try {
    data = JSON.parse(text);
  } catch (error: any) {
    throw new Error(`auth.json is not valid JSON; repair it before editing credentials (${error.message})`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("auth.json must contain a JSON object");
  return data;
}

async function writeAuth(data: Record<string, any>) {
  await fs.mkdir(path.dirname(authPath()), { recursive: true });
  await fs.copyFile(authPath(), authPath() + ".bak").catch(() => {});
  const tmp = authPath() + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, authPath());
}

/** Store an API key (literal, $ENV interpolation or !command, as Pi supports). */
export function setProviderKey(provider: string, key: string) {
  if (!PROVIDER_ID.test(provider)) throw new Error("Choose a valid provider");
  if (typeof key !== "string" || !key.trim() || key.length > 4000) throw new Error("Enter an API key, $ENV name or !command");
  const result = pendingWrite.then(async () => {
    const data = await readAuth();
    const previous = data[provider];
    // Preserve unrelated credential fields (e.g. env) and other providers.
    data[provider] = { ...(previous && typeof previous === "object" ? previous : {}), type: "api_key", key: key.trim() };
    await writeAuth(data);
    return { ok: true };
  });
  pendingWrite = result.then(() => {}, () => {});
  return result;
}

export function removeProviderKey(provider: string) {
  if (!PROVIDER_ID.test(provider)) throw new Error("Choose a valid provider");
  const result = pendingWrite.then(async () => {
    const data = await readAuth();
    if (!(provider in data)) return { ok: true };
    delete data[provider];
    await writeAuth(data);
    return { ok: true };
  });
  pendingWrite = result.then(() => {}, () => {});
  return result;
}
