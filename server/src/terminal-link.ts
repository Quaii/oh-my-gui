import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createConnection } from "node:net";
import { endpoint, proof, frames, writeFrame, type Launch } from "./terminal-wire.ts";

let host: ChildProcess | undefined;
const starts = new Map<string, (failed: boolean) => void>();

export function launch(options: Launch) {
  if (!host?.connected) {
    const source = import.meta.url.endsWith(".ts") ? "./terminal-host.ts" : "./terminal-host.mjs";
    // On Windows desktop the managed runtime lives outside the app folder.
    // Only the backend has its package resolver. Pass the resolved module URL
    // through the parent process, never through user-controlled tab data.
    const child = fork(new URL(source, import.meta.url), [import.meta.resolve("node-pty")], {
      detached: true, windowsHide: true, execArgv: [], env: options.env, stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    host = child;
    child.unref();
    child.channel?.unref();
    child.on("message", (msg: { token: string; failed?: boolean }) => starts.get(msg.token)?.(!!msg.failed));
    const lost = () => {
      if (host !== child) return;
      host = undefined;
      for (const failed of starts.values()) failed(true);
    };
    child.on("error", lost);
    child.once("disconnect", lost);
    child.once("exit", lost);
  }
  const proc = host;
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => done(true), 8000);
    const done = (failed: boolean) => {
      clearTimeout(timer);
      starts.delete(options.token);
      if (failed) reject(Error("The terminal host could not start. Repair the Oh My GUI installation."));
      else resolve();
    };
    starts.set(options.token, done);
    proc.send(options, error => { if (error) done(true); });
  });
}

export type LiveShell = {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  detach(): void;
  kill(): void;
};

export function attach(token: string, receive: (data: string) => void, exit: (code?: number) => void,
    allowed: () => boolean, forget = false) {
  return new Promise<LiveShell | undefined>((resolve, reject) => {
    const socket = createConnection(endpoint(token));
    const nonce = randomBytes(32).toString("hex");
    let ready = false;
    let challenged = false;
    let missing = false;
    let exitCode: number | undefined;
    socket.on("error", (e: NodeJS.ErrnoException) => {
      missing = e.code === "ENOENT" || e.code === "ECONNREFUSED";
    });
    socket.setTimeout(4000, () => socket.destroy());
    socket.once("close", () => {
      if (ready) exit(exitCode);
      else if (missing || forget) resolve(undefined);
      else reject(Error("Terminal host disconnected. Check the original window and try again."));
    });
    frames(socket, msg => {
      if (!ready) {
        const fail = (message: string) => { reject(Error(message)); socket.destroy(); };
        if (!challenged && typeof msg.challenge === "string" && msg.challenge.length === 64) {
          if (!allowed()) return fail("Terminal permissions changed. Reopen this chat.");
          challenged = true;
          writeFrame(socket, { nonce, auth: proof(token, "client:" + msg.challenge), stop: forget });
          return;
        }
        if (msg.busy) return fail("This tab is still connected to another window.");
        if (msg.failed) return fail("The terminal host couldn’t start the requested shell.");
        if (!challenged || msg.ready !== proof(token, "server:" + nonce))
          return fail("Unable to authenticate the terminal host.");
        socket.setTimeout(0);
        ready = true;
        if (msg.replay) receive(msg.replay);
        resolve({
          write(data) {
            if (!socket.writable || socket.writableLength > 1_000_000) throw Error("Terminal busy or disconnected. Check the last input.");
            writeFrame(socket, { data });
          },
          resize(cols, rows) { writeFrame(socket, { cols, rows }); },
          detach() { socket.destroy(); },
          kill() { socket.end(JSON.stringify({ stop: true }) + "\n"); },
        });
        return;
      }
      if (typeof msg.data === "string") receive(msg.data);
      if (typeof msg.exit === "number") exitCode = msg.exit;
    });
  });
}
