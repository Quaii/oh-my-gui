import { spawn } from "node:child_process";

import { PI_BINARY, piArgs } from "./pi.ts";

/**
 * Run one slash command in a throwaway RPC session and collect its output.
 * Pi has no ready handshake: stdin is buffered until startup finishes, so the
 * prompt is written immediately. Extension commands answer through notify UI
 * records or assistant messages; built-in TUI commands do not run over RPC.
 */
export function runSlash(cwd: string, command: string, opts: { waitMs?: number; args?: string[] } = {}): Promise<{ lines: string[]; stderr: string; timedOut: boolean }> {
  const waitMs = Math.min(Math.max(opts.waitMs ?? 9000, 1500), 60000);
  return new Promise((resolve) => {
    const child = spawn(PI_BINARY, piArgs(["--mode", "rpc", "--no-approve", ...(opts.args ?? [])]), {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const lines: string[] = [];
    let stderr = "";
    let buf = "";
    let settled = false;
    let timedOut = false;

    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      try {
        child.kill();
      } catch {}
      resolve({ lines, stderr: stderr.slice(-4000), timedOut });
    };

    const deadline = setTimeout(() => {
      timedOut = true;
      done();
    }, waitMs + 6000);

    child.stderr?.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (e: any) => {
      stderr += String(e?.message ?? e);
      done();
    });
    child.on("exit", () => done());

    child.stdin?.on("error", () => {});
    child.stdin?.write(JSON.stringify({ id: "slash", type: "prompt", message: command }) + "\n");
    setTimeout(done, waitMs);

    child.stdout?.on("data", (d) => {
      buf += d.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let rec: any;
        try {
          rec = JSON.parse(line);
        } catch {
          continue;
        }
        if (rec.type === "command_output" && typeof rec.text === "string") lines.push(rec.text);
        if (rec.type === "extension_ui_request" && rec.method === "notify" && typeof rec.message === "string") lines.push(rec.message);
        if (rec.type === "response" && rec.id === "slash" && rec.success === false) {
          lines.push("error: " + JSON.stringify(rec.error));
          done();
        }
      }
    });
  });
}
