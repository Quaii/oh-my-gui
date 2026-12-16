import { randomUUID } from "node:crypto";
import { createModels } from "@earendil-works/pi-ai";
import { AccountConflict, accountName, changeAccount, removeActiveAccount } from "./provider-accounts.ts";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { LoginMethod, LoginState } from "../../shared/provider-login.ts";

type Interaction = Parameters<ModelRuntime["login"]>[2];
type Attempt = {
  state: LoginState;
  controller: AbortController;
  answer?: (value: string) => void;
};
const attempts = new Map<string, Attempt>();
const active = new Set<string>();

export function requireNoLogin(provider: string) {
  if (active.has(provider)) throw Error("A sign-in is already in progress for this provider.");
}

// Only present Pi's interaction events to the window. Pi owns credentials and callback handling.
export function beginLogin(runtime: ModelRuntime, provider: string, method: LoginMethod,
  getDeviceId: () => string, finished: (changed: boolean) => void,
  account?: { name: string; expected: string; checkIdle: () => void },
  logout?: { expected: unknown; checkIdle: () => void }): LoginState {
  const auth = runtime.getProvider(provider)?.auth;
  if (!auth || !(method === "oauth" ? auth.oauth?.login : method === "api_key" ? auth.apiKey?.login :
      method === "logout" && runtime.getProviderAuthStatus(provider).source === "stored")) {
    throw Error("This sign-in option is unavailable. Refresh Providers and try again.");
  }
  requireNoLogin(provider);
  const name = account && accountName(account.name);
  const controller = new AbortController();
  const id = randomUUID();
  const state: LoginState = { id, status: "pending" };
  const attempt: Attempt = { state, controller };
  attempts.set(id, attempt);
  active.add(provider);
  const timeout = setTimeout(() => controller.abort(), 10 * 60_000).unref();
  const interaction: Interaction = {
    signal: controller.signal,
    notify(event) {
      if (controller.signal.aborted || state.status !== "pending") return;
      switch (event.type) {
        case "auth_url":
          state.links = [{ url: event.url, label: "Continue in browser" }];
          state.message = event.instructions;
          state.code = undefined;
          break;
        case "device_code":
          state.links = [{ url: event.verificationUri, label: "Open verification page" }];
          state.message = "Enter this code on the verification page.";
          state.code = event.userCode;
          break;
        case "info":
          state.message = event.message;
          if (event.links?.length) state.links = event.links;
          break;
        case "progress": state.progress = event.message; break;
      }
    },
    prompt(prompt) {
      return new Promise<string>((resolve, reject) => {
        const signal = prompt.signal ? AbortSignal.any([controller.signal, prompt.signal]) : controller.signal;
        signal.throwIfAborted();
        const promptId = randomUUID();
        function clear() {
          signal.removeEventListener("abort", cancel);
          if (state.prompt?.id === promptId) {
            delete state.prompt;
            delete attempt.answer;
          }
        }
        function cancel() { clear(); reject(signal.reason); }
        signal.addEventListener("abort", cancel, { once: true });
        state.prompt = { id: promptId, type: prompt.type, message: prompt.message,
          ...(prompt.type === "select" ? { options: prompt.options } : { placeholder: prompt.placeholder }) };
        attempt.answer = value => { clear(); resolve(value); };
      });
    },
  };
  void (async () => {
    try {
      if (method === "logout") {
        await removeActiveAccount(provider, logout?.expected, controller.signal, logout?.checkIdle);
        await runtime.refresh({ providers: [provider], allowNetwork: false, signal: AbortSignal.timeout(15_000) }).catch(() => {});
      } else if (account && name) {
        // Complete Pi's interaction in memory. Cancellation leaves the existing login intact.
        const models = createModels();
        models.setProvider(runtime.getProvider(provider)!);
        const credential = await models.login(provider, method, interaction, { getDeviceId });
        account.checkIdle();
        await changeAccount(provider, account.expected, { action: "add", name, credential }, controller.signal);
        await runtime.refresh({ providers: [provider], allowNetwork: false, signal: AbortSignal.timeout(15_000) }).catch(() => {});
      } else await runtime.login(provider, method, interaction, { getDeviceId });
      attempt.state = { id, status: "done" };
    } catch (error) {
      attempt.state = { id, status: "error", message: controller.signal.aborted
        ? "Sign-in expired. Start again to get a new link."
        : error instanceof AccountConflict ? error.message
        : method === "logout" ? "Could not remove the saved connection."
        : "Pi couldn’t complete the connection. Check your details and try again." };
    } finally {
      clearTimeout(timeout);
      active.delete(provider);
      controller.abort();
      setTimeout(() => attempts.delete(id), 60_000).unref();
      finished(attempt.state.status === "done");
    }
  })();
  return state;
}

export function continueLogin(body: { id: string; action: string; value?: string; promptId?: string }): LoginState {
  const attempt = attempts.get(body.id);
  if (!attempt) throw Error("This sign-in has expired. Please start again.");
  if (body.action === "cancel") {
    attempt.controller.abort();
    attempts.delete(body.id);
    return { id: body.id, status: "done" };
  }
  if (body.action === "answer" && attempt.answer && attempt.state.prompt && attempt.state.prompt.id === body.promptId) {
    const value = body.value?.trim();
    if (!value || (attempt.state.prompt.options && !attempt.state.prompt.options.some(option => option.id === value))) {
      throw Error("Enter a valid response.");
    }
    attempt.answer(value);
  }
  return attempt.state;
}
