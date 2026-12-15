import type { AgentSession } from "@earendil-works/pi-coding-agent";

const active = new WeakMap<AgentSession, { name: string; cancel: AbortController }>();

// Pi owns discovery, browser launch, callback, token storage and refresh. Do not
// turn /mcp into a model prompt or send authorization URLs to the transcript.
export async function mcpAction(session: AgentSession, action: unknown, name: unknown) {
  if (typeof name !== "string" || !/^[A-Za-z0-9_-]+$/.test(name)) throw Error("Invalid MCP name.");
  const pending = active.get(session);
  if (action === "cancel") {
    if (pending?.name !== name) throw Error("No sign-in in progress.");
    pending.cancel.abort();
    return { message: "Cancellation requested." };
  }
  if (action !== "login" && action !== "logout" && action !== "reconnect") throw Error("Invalid MCP action.");
  if (pending || !session.isIdle || session.isRetrying || session.isCompacting)
    throw Error("Wait for the current task to finish.");
  const runner = session.extensionRunner;
  const command = runner.getCommand("mcp");
  if (command?.sourceInfo.path !== "builtin:mcp") throw Error("Built-in MCP unavailable.");
  const ctx = runner.createCommandContext();
  const cancel = new AbortController();
  active.set(session, { name, cancel });
  const timer = setTimeout(() => cancel.abort(), 180_000);
  let message = "";
  let failed = false;
  try {
    await command.handler(action + " " + name, {
      ...ctx, mode: "rpc",
      ui: {
        ...ctx.ui,
        notify(text, kind) {
          if (text.startsWith("Sign in to MCP server")) return;
          failed = kind === "error" || kind === "warning";
          // Do not surface remote errors containing callback URLs or tokens.
          if (failed) {
            message = text.includes("does not use OAuth") ? "This server does not use OAuth."
              : text.startsWith("Signed in, but") ? "Signed in. Reconnect the server to load its tools."
              : "Pi couldn’t complete the MCP action. Check the server configuration and refresh live status.";
          } else if (text.startsWith("Signed in to MCP server")) message = "Signed in.";
          else if (text.startsWith("Signed out of MCP server")) message = "Signed out.";
          else if (text.startsWith("No stored credentials")) message = "No saved credentials for this server.";
          else if (text.startsWith("Reconnected to MCP server")) message = "Reconnected.";
          else if (text.startsWith("Sign-in cancelled")) message = "Sign-in cancelled.";
        },
        // Pi closes the pending prompt once its loopback callback succeeds.
        // Never save a redirect URL in drafts, logs or ordinary chat requests.
        input(_title, _placeholder, opts) {
          const signal = opts?.signal ? AbortSignal.any([opts.signal, cancel.signal]) : cancel.signal;
          return new Promise<string | undefined>(resolve => {
            if (signal.aborted) resolve(undefined);
            else signal.addEventListener("abort", () => resolve(undefined), { once: true });
          });
        },
      },
    });
  } catch {
    throw Error("Pi couldn’t complete the MCP action. Refresh live status.");
  } finally {
    clearTimeout(timer);
    active.delete(session);
  }
  if (failed || !message) throw Error(message || "Pi did not confirm the action. Refresh live status.");
  return { message };
}
