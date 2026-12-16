import { promises as fs } from "node:fs";
import path from "node:path";
import { AGENT_DIR } from "./sessions.ts";
import { ConfigConflict, observedBytes, opaqueVersion, replaceObservedFile } from "./versioned-file.ts";

export const modelsPath = (agentDir = AGENT_DIR) =>
  process.env.PI_MODELS_PATH || process.env.OMP_MODELS_PATH || path.join(agentDir, "models.json");

// Pi requires a nonempty key even for endpoints that ignore authentication.
export const KEYLESS_PLACEHOLDER = "oh-my-gui-keyless-local";
// Pi's known APIs; extension-registered custom APIs are accepted as lowercase ids.
const APIS = ["openai-completions", "mistral-conversations", "openai-responses", "azure-openai-responses", "openai-codex-responses", "anthropic-messages", "bedrock-converse-stream", "google-generative-ai", "google-vertex", "google-interactions", "pi-messages"];
const PROVIDER_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
let pendingWrite = Promise.resolve();

async function document(file = modelsPath()) {
  const bytes = await observedBytes(file);
  const text = (bytes?.toString("utf8") ?? "").replace(/^\uFEFF/, "");
  let data: any;
  try {
    data = text.trim() ? JSON.parse(text) : {};
  } catch (error: any) {
    throw new Error(`models.json has a JSON error; repair it before editing providers (${error.message})`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("models.json must contain a JSON object");
  data.providers ??= {};
  return { file, data, bytes };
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

const providerVersion = (id: string, value: any) => opaqueVersion("provider:" + id, JSON.stringify(value));

export async function readModelConfig() {
  const { file, data } = await document();
  const providers = data.providers ?? {};
  return {
    path: file, apis: APIS,
    providers: Object.entries<any>(providers).map(([id, p]) => {
      const apiKeyConfigured = !!p.apiKey && p.apiKey !== KEYLESS_PLACEHOLDER;
      return {
        id, version: providerVersion(id, p), baseUrl: p.baseUrl ?? "", api: p.api ?? "openai-completions",
        auth: apiKeyConfigured ? "apiKey" : "none", discovery: "", apiKeyConfigured,
        models: (p.models ?? []).map((m: any) => ({
          id: m.id, name: m.name ?? m.id, cost: m.cost, contextWindow: m.contextWindow,
          maxTokens: m.maxTokens, reasoning: !!m.reasoning, input: m.input ?? ["text"],
        })),
      };
    }),
  };
}

export function validateProvider(value: any) {
  if (typeof value?.id !== "string" || !PROVIDER_ID.test(value.id)) throw new Error("Use a provider name made of letters, numbers, dashes, dots, or underscores");
  let url: URL;
  try { url = new URL(value.baseUrl); } catch { throw new Error("Enter a valid provider base URL"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Provider URL must use HTTP or HTTPS without embedded credentials");
  if (typeof value.api !== "string" || (!APIS.includes(value.api) && !/^[a-z][a-z0-9-]{0,63}$/.test(value.api))) throw new Error("Choose a supported provider API");
  if (!["none", "apiKey"].includes(value.auth)) throw new Error("Choose API key or no authentication");
  if (value.discovery) throw new Error("Model discovery is not a Pi feature; list models explicitly or use a local-model extension.");
  if (!Array.isArray(value.models) || !value.models.length) throw new Error("Add at least one model");
  if (Buffer.byteLength(JSON.stringify(value.models)) > 8 * 1024 * 1024) throw Error("The selected models exceed 8 MB. Select a smaller set.");
  const ids=new Set<string>();
  for (const m of value.models) {
    if (typeof m.id !== "string" || !m.id.trim()) throw new Error("Each model needs an ID");
    if(ids.has(m.id.trim())) throw Error("Each model ID must be unique");
    ids.add(m.id.trim());
    if (m.cost != null && ["input", "output", "cacheRead", "cacheWrite"].some(key =>
      !Number.isFinite(m.cost[key]) || m.cost[key] < 0))
      throw Error("Enter non-negative rates for all four price fields, or turn off custom pricing.");
    for (const key of ["contextWindow", "maxTokens"]) if (m[key] !== undefined && (!Number.isInteger(m[key]) || m[key] <= 0)) throw new Error(`${key} must be a positive integer`);
  }
  return value;
}

function updateConfig(update: (data: Record<string, any>) => boolean) {
  const result = pendingWrite.then(async () => {
    const { file, data, bytes } = await document();
    if (update(data)) await replaceObservedFile(file, bytes, JSON.stringify(data, null, 2) + "\n", { privateFile: true });
    return readModelConfig();
  });
  pendingWrite = result.then(() => {}, () => {});
  return result;
}

export async function saveProvider(input: unknown) {
  const value = validateProvider(input);
  return updateConfig(data => {
    const exists = Object.hasOwn(data.providers ?? {}, value.id);
    const previous: any = exists ? data.providers[value.id] : {};
    if ((exists && value.version !== providerVersion(value.id, previous)) || (!exists && value.version !== undefined))
      throw new ConfigConflict("This provider changed. Copy your draft before reopening it.");
    const byId = new Map<string, object>((previous.models ?? []).map((model: any) => [model.id, model]));
    const models = value.models.map((m: any) => {
      const model = { ...byId.get(m.id), ...m };
      if (m.cost === null) delete model.cost;
      return model;
    });
    if(previous.baseUrl && previous.baseUrl!==value.baseUrl && value.auth==="apiKey" && !value.apiKey?.trim())throw Error("Enter the key for the new endpoint.");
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

export async function removeProvider(id: string, version?: string) {
  if (!PROVIDER_ID.test(id)) throw new Error("Choose a valid custom provider");
  return updateConfig(data => {
    if (!Object.hasOwn(data.providers ?? {}, id)) return false;
    if (version !== providerVersion(id, data.providers[id]))
      throw new ConfigConflict("This provider changed. Reopen its settings before removing it.");
    delete data.providers[id];
    return true;
  });
}

// Import a snapshot into the editor. Pi still receives explicit models.json entries.
export async function discoverProviderModels(input:any) {
  const url = new URL(input.baseUrl);
  const local=["localhost","127.0.0.1","[::1]"].includes(url.hostname);
  if((url.protocol!=="https:" && !(local && url.protocol==="http:")) || url.username || url.password || url.search || url.hash)
    throw Error("Use an HTTPS API base URL or a local server address without query parameters.");
  const google=input.api==="google-generative-ai";
  const anthropic=input.api==="anthropic-messages";
  if(!google && !anthropic && !["openai-completions","openai-responses","mistral-conversations"].includes(input.api))
    throw Error("This protocol requires manual model entry.");
  const headers:Record<string,string>={accept:"application/json"};
  if(anthropic)headers["anthropic-version"]="2023-06-01";
  if(input.auth==="apiKey"){
    let key=String(input.apiKey??"").trim();
    if(!key && input.originalId && input.originalId===input.id){
      const saved=(await document()).data.providers[input.originalId];
      if(saved?.baseUrl===input.baseUrl && saved.api===input.api && saved.apiKey!==KEYLESS_PLACEHOLDER)key=saved.apiKey||"";
    }
    if(!key || key.startsWith("!") || /^[A-Z][A-Z0-9_]*$/.test(key))
      throw Error("Enter a literal key for discovery or add models manually with your environment variable.");
    if(google)headers["x-goog-api-key"]=key;
    else if(anthropic)headers["x-api-key"]=key;
    else headers.authorization="Bearer "+key;
  }
  if(anthropic && url.pathname.replace(/\/+$/,"")==="")url.pathname="/v1";
  url.pathname=url.pathname.replace(/\/+$/,"").replace(/\/models$/,"")+"/models";
  const response=await fetch(url,{headers,redirect:"error",signal:AbortSignal.timeout(12000)}).catch(()=>{
    throw Error("Could not reach the model catalog. Check the URL and provider availability.");
  });
  if(!response.ok)throw Error([401,403].includes(response.status)?"The provider rejected the API key.":"Model catalog returned HTTP "+response.status+". Check the API base URL.");
  const reader=response.body?.getReader();
  if(!reader)throw Error("Empty model catalog.");
  let size=0,text="";
  const decoder=new TextDecoder();
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>8*1024*1024){await reader.cancel();throw Error("Model catalog is too large.");}
    text+=decoder.decode(value,{stream:true});
  }
  let body;
  try {body=JSON.parse(text+decoder.decode());}catch{throw Error("Expected a JSON model catalog. Check the API base URL.");}
  const rows=body?.data??body?.models??body;
  if(!Array.isArray(rows))throw Error("Unsupported catalog format. Add models manually.");
  const seen=new Set<string>();
  const positive=(n:unknown)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0?n:undefined;
  const models=[];
  for(const row of rows){
    if(google && Array.isArray(row?.supportedGenerationMethods) && !row.supportedGenerationMethods.includes("generateContent"))continue;
    const raw=google?row?.name:row?.id??row?.model;
    if(typeof raw!=="string")continue;
    const id=raw.trim().replace(google?/^models\//:/^$/,"");
    if(!id || id.length>512 || seen.has(id))continue;
    seen.add(id);
    const label=row.displayName??row.display_name??row.name;
    // OpenRouter-compatible prices are USD per token. Pi stores USD per million.
    const perMillion=(value:unknown)=>{
      if(typeof value!=="number" && (typeof value!=="string"||!value.trim()))return undefined;
      const rate=Number(value)*1e6;
      return Number.isFinite(rate)&&rate>=0?rate:undefined;
    };
    const inputRate=perMillion(row.pricing?.prompt),outputRate=perMillion(row.pricing?.completion);
    const cost=inputRate!==undefined && outputRate!==undefined ? {
      input:inputRate,output:outputRate,
      cacheRead:perMillion(row.pricing.input_cache_read)??inputRate,
      cacheWrite:perMillion(row.pricing.input_cache_write)??inputRate
    }:undefined;
    models.push({id,...(cost?{cost}:{}),name:typeof label==="string"?label:id,
      contextWindow:positive(row.context_length??row.contextWindow??row.inputTokenLimit??row.max_model_len),
      maxTokens:positive(row.max_output_tokens??row.maxTokens??row.outputTokenLimit??row.top_provider?.max_completion_tokens),
      reasoning:row.reasoning===true||row.supported_parameters?.includes?.("reasoning")===true,
      input:row.architecture?.input_modalities?.includes?.("image")?["text","image"]:["text"]});
  }
  if(!models.length)throw Error("No models found. Check the provider or add a model manually.");
  return { models, more: !!(body?.nextPageToken || body?.has_more || body?.hasMore) };
}
