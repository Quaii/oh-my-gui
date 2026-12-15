import { promises as fs } from "node:fs";
import path from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AGENT_DIR } from "./sessions.ts";
import { editProviderAuth } from "./provider-accounts.ts";
import { KEYLESS_PLACEHOLDER, legacyLocalProviders, modelsPath } from "./model-config.ts";

import type { ProviderCheck, ProviderStatus } from "../../shared/provider-login.ts";
export type { ProviderStatus } from "../../shared/provider-login.ts";

const localProviders = new WeakMap<ModelRuntime, Set<string>>();

export async function createModelRuntime(agentDir = AGENT_DIR) {
  const file = modelsPath(agentDir);
  const runtime = await ModelRuntime.create({
    authPath: path.join(agentDir, "auth.json"),
    modelsPath: file,
    signal: AbortSignal.timeout(15_000),
  });
  const local = new Set<string>();
  localProviders.set(runtime, local);
  for (const id of await legacyLocalProviders(file)) {
    if (runtime.getProvider(id) && !runtime.hasConfiguredAuth(id)) {
      runtime.registerProvider(id, { apiKey: KEYLESS_PLACEHOLDER });
      local.add(id);
    }
  }
  return runtime;
}

// Pi keeps the model runtime across session.reload(). Drop old extension registrations
// so removed packages disappear and updated packages don't merge with obsolete fields.
export function clearExtensionProviders(runtime: ModelRuntime) {
  for (const id of runtime.getRegisteredProviderIds()) {
    if (!localProviders.get(runtime)?.has(id)) runtime.unregisterProvider(id);
  }
}

export function providerStatuses(runtime: ModelRuntime): ProviderStatus[] {
  const registered = new Set(runtime.getRegisteredProviderIds());
  return runtime.getProviders().map(provider => {
    const { id, name, auth } = provider;
    const status = runtime.getProviderAuthStatus(id);
    return {
      id, name: name || id, authenticated: !!status.configured,
      source: status.source, label: status.label,
      oauth: !!auth.oauth?.login, apiKey: !!auth.apiKey?.login,
      loginLabel: auth.oauth?.loginLabel || (id === "openai-codex" ? "Sign in with ChatGPT" : "Sign in"),
      usingOAuth: runtime.isUsingOAuth(id),
      extension: registered.has(id) && !localProviders.get(runtime)?.has(id), modelCount: registered.has(id) ? runtime.getModels(id).length : 0,
    };
  }).sort((a, b) => Number(b.authenticated) - Number(a.authenticated)
    || Number(b.oauth) - Number(a.oauth) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// Run Pi's own provider-specific credential and catalog checks on explicit request.
// Credential values, SDK error bodies and auth source details stay in the local process.
export async function checkProvider(runtime: ModelRuntime, provider: string, offline: boolean): Promise<ProviderCheck> {
  if (offline) throw Error("Provider checks are unavailable in offline mode.");
  const item = runtime.getProvider(provider);
  if (!item) throw Error("Reload the provider list and try again.");
  const started = Date.now();
  const signal = AbortSignal.timeout(15000);
  const dynamic = !!item.refreshModels;
  const result = await runtime.refresh({ providers: [provider], force: dynamic, allowNetwork: dynamic, signal })
    .catch(() => undefined);
  if (signal.aborted) throw Error("Provider catalog timed out after 15 seconds. Check connectivity and proxy settings.");
  if (!result || result.aborted || result.errors.has(provider))
    throw Error("Pi could not refresh this provider. Check the connection and credentials.");
  const checked = await runtime.checkAuth(provider, { signal }).catch(() => undefined);
  if (signal.aborted) throw Error("Authentication check timed out. Check connectivity and try again.");
  if (!checked) throw Error("Pi could not resolve the credentials for this provider.");
  const available = runtime.getAvailableSnapshot().filter(model => model.provider === provider);
  const missingRates = available.filter(model => !model.cost?.input && !model.cost?.output).length;
  return { type: checked.type, dynamic, models: available.length, missingRates, elapsedMs: Date.now() - started };
}

export async function listProviders(): Promise<ProviderStatus[]> {
  return providerStatuses(await createModelRuntime());
}

async function writeAuth(file: string, data: object) {
  await fs.copyFile(file, file + ".bak").catch(() => {});
  const tmp = file + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, file);
}

/** Store an API key (literal, $ENV interpolation or !command, as Pi supports). */
export function setProviderKey(provider: string, key: string) {
  if (typeof key !== "string" || !key.trim() || key.length > 4000) throw new Error("Enter an API key, $ENV name or !command");
  return editProviderAuth(provider, async (data, file) => {
    const previous = data[provider];
    // Preserve unrelated credential fields (e.g. env) and other providers.
    data[provider] = { ...(previous?.type === "api_key" ? previous : {}), type: "api_key", key: key.trim() };
    await writeAuth(file, data);
  }).then(() => ({ ok: true }));
}

export function removeProviderKey(provider: string) {
  return editProviderAuth(provider, async (data, file) => {
    if (!(provider in data)) return;
    delete data[provider];
    await writeAuth(file, data);
  }).then(() => ({ ok: true }));
}
