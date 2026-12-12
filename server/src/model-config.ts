import { promises as fs } from "node:fs";
import path from "node:path";
import { AGENT_DIR } from "./sessions.ts";

export const modelsPath = (agentDir = AGENT_DIR) =>
  process.env.PI_MODELS_PATH || process.env.OMP_MODELS_PATH || path.join(agentDir, "models.json");

// Pi requires a nonempty key even for endpoints that ignore authentication.
export const KEYLESS_PLACEHOLDER = "oh-my-gui-keyless-local";
// Pi's known APIs; extension-registered custom APIs are accepted as lowercase ids.
const APIS = ["openai-completions", "mistral-conversations", "openai-responses", "azure-openai-responses", "openai-codex-responses", "anthropic-messages", "bedrock-converse-stream", "google-generative-ai", "google-vertex", "google-interactions", "pi-messages"];
const PROVIDER_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
let pendingWrite = Promise.resolve();

async function document(file = modelsPath()) {
  const text = await fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; });
  let data: any;
  try {
    data = text.trim() ? JSON.parse(text) : {};
  } catch (error: any) {
    throw new Error(`models.json has a JSON error; repair it before editing providers (${error.message})`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("models.json must contain a JSON object");
  data.providers ??= {};
  return { file, data };
}

// Older GUI saves omitted apiKey entirely. Only infer keyless mode for local
// endpoints, without rewriting the user's file or replacing an explicit key.
export async function legacyLocalProviders(file: string): Promise<string[]> {
  const config = await document(file).catch(() => null);
  if (!config) return [];
  return Object.entries<any>(config.data.providers).flatMap(([id, provider]) => {
    if (!provider?.baseUrl || provider.apiKey !== undefined || !provider.models?.length) return [];
    try {
      const { hostname } = new URL(provider.baseUrl);
      return ["127.0.0.1", "localhost", "[::1]"].includes(hostname) ? [id] : [];
    } catch { return []; }
  });
}

export async function readModelConfig() {
  const { file, data } = await document();
  const providers = data.providers ?? {};
  return {
    path: file, apis: APIS,
    providers: Object.entries<any>(providers).map(([id, p]) => {
      const apiKeyConfigured = !!p.apiKey && p.apiKey !== KEYLESS_PLACEHOLDER;
      return {
        id, baseUrl: p.baseUrl ?? "", api: p.api ?? "openai-completions",
        auth: apiKeyConfigured ? "apiKey" : "none", discovery: "", apiKeyConfigured,
        models: (p.models ?? []).map((m: any) => ({
          id: m.id, name: m.name ?? m.id, contextWindow: m.contextWindow,
          maxTokens: m.maxTokens, reasoning: !!m.reasoning, input: m.input ?? ["text"],
        })),
      };
    }),
  };
}

export function validateProvider(value: any) {
  if (typeof value?.id !== "string" || !PROVIDER_ID.test(value.id)) throw new Error("Use a provider ID made of letters, numbers, dashes, dots, or underscores");
  let url: URL;
  try { url = new URL(value.baseUrl); } catch { throw new Error("Enter a valid provider base URL"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Provider URL must use HTTP or HTTPS without embedded credentials");
  if (typeof value.api !== "string" || (!APIS.includes(value.api) && !/^[a-z][a-z0-9-]{0,63}$/.test(value.api))) throw new Error("Choose a supported provider API");
  if (!["none", "apiKey"].includes(value.auth)) throw new Error("Choose API key or no authentication");
  if (value.discovery) throw new Error("Model discovery is not a Pi feature; list models explicitly or use a local-model extension.");
  if (!Array.isArray(value.models) || value.models.length > 100 || !value.models.length) throw new Error("Add at least one model");
  for (const m of value.models) {
    if (typeof m.id !== "string" || !m.id.trim()) throw new Error("Each model needs an ID");
    for (const key of ["contextWindow", "maxTokens"]) if (m[key] !== undefined && (!Number.isInteger(m[key]) || m[key] <= 0)) throw new Error(`${key} must be a positive integer`);
  }
  return value;
}

function updateConfig(update: (data: Record<string, any>) => boolean) {
  const result = pendingWrite.then(async () => {
    const { file, data } = await document();
    if (update(data)) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.copyFile(file, file + ".bak").catch(error => { if (error.code !== "ENOENT") throw error; });
      await fs.writeFile(file + ".tmp", JSON.stringify(data, null, 2) + "\n", "utf8");
      await fs.rename(file + ".tmp", file);
    }
    return readModelConfig();
  });
  pendingWrite = result.then(() => {}, () => {});
  return result;
}

export async function saveProvider(input: unknown) {
  const value = validateProvider(input);
  return updateConfig(data => {
    const previous: any = data.providers?.[value.id] ?? {};
    const models = value.models.map((m: any) => ({ ...(previous.models ?? []).find((existing: any) => existing.id === m.id), ...m }));
    const next = { ...previous, baseUrl: value.baseUrl, api: value.api, models };
    delete next.auth;
    delete next.discovery;
    if (value.apiKey?.trim()) next.apiKey = value.apiKey.trim();
    if (value.auth === "none") next.apiKey = KEYLESS_PLACEHOLDER;
    else if (!next.apiKey || next.apiKey === KEYLESS_PLACEHOLDER) throw new Error("Enter an API key or environment variable name");
    data.providers[value.id] = next;
    return true;
  });
}

export async function removeProvider(id: string) {
  if (!PROVIDER_ID.test(id)) throw new Error("Choose a valid custom provider");
  return updateConfig(data => {
    if (!(id in (data.providers ?? {}))) return false;
    delete data.providers[id];
    return true;
  });
}
