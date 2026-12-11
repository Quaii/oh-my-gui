import { SdkBridge } from "./sdk-bridge.ts";

/**
 * Run one slash command in a throwaway in-process SDK session and collect its
 * output. Extension commands answer through notify UI records; built-in TUI
 * commands do not run headlessly. Prompt templates and skill commands expand
 * into model work, so callers should prefer extension commands here.
 */
export function runSlash(cwd: string, command: string, opts: { waitMs?: number; args?: string[] } = {}): Promise<{ lines: string[]; stderr: string; timedOut: boolean }> {
  const waitMs = Math.min(Math.max(opts.waitMs ?? 9000, 1500), 60000);
  return new Promise((resolve) => {
    const bridge = new SdkBridge("slash:" + Date.now(), cwd);
    const lines: string[] = [];
    let settled = false;
    let timedOut = false;

    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      void bridge.stop().finally(() => {
        resolve({ lines, stderr: bridge.stderrTail.slice(-4000), timedOut });
      });
    };

    const deadline = setTimeout(() => {
      timedOut = true;
      done();
    }, waitMs + 6000);

    bridge.on("ui_request", (rec: any) => {
      if (rec.method === "notify" && typeof rec.message === "string") lines.push(rec.message);
    });
    bridge.on("event", (rec: any) => {
      if (rec.type === "command_output" && typeof rec.text === "string") lines.push(rec.text);
    });
    bridge.once("exit", () => done());

    bridge.start({ cwd, args: ["--no-session", "--no-approve", "--offline", ...(opts.args ?? [])] });
    void (async () => {
      try {
        await bridge.protocolReady;
        if (settled) return;
        await bridge.send({ type: "prompt", message: command }, waitMs);
        setTimeout(done, waitMs);
      } catch (error: any) {
        lines.push("error: " + String(error?.message ?? error));
        done();
      }
    })();
  });
}
