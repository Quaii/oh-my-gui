import { randomBytes } from "node:crypto";
import { createServer, type Socket } from "node:net";
import type { IPty } from "node-pty";
import { endpoint, proof, frames, writeFrame, type Launch } from "./terminal-wire.ts";

if (!process.send) throw Error("Terminal host needs a parent connection.");
const { spawn } = await import(process.argv[2]) as typeof import("node-pty");
let count = 0;
let release: NodeJS.Timeout | undefined;

// One process owns the PTYs. Only the parent's private IPC channel can create
// a terminal. Each saved tab gets its own authenticated local reconnect socket.
function serve(options: Launch) {
  clearTimeout(release);
  count++;
  const { token, file, args, cwd, env, cols, rows } = options;
  let active: Socket | undefined;
  let pty: IPty | undefined;
  let closed = false;
  let wasAttached = false;
  const output: string[] = [];
  let length = 0;
  let expiry = setTimeout(stop, 12_000);
  const server = createServer(client);
  server.maxConnections = 3;
  server.on("error", () => {
    if (process.connected) process.send?.({ token, failed: true }, () => {});
    stop();
  });
  server.listen(endpoint(token), () => {
    if (process.connected) process.send?.({ token }, () => {});
  });

  function stop() {
    if (closed) return;
    closed = true;
    clearTimeout(expiry);
    server.close();
    active?.end();
    if (--count === 0) {
      // Reclaim the native helper after the last tab closes. No background
      // process should pin an installer or keep an unused PTY worker resident.
      release = setTimeout(() => {
        if (!count && process.connected) process.disconnect?.();
      }, 15_000);
      release.unref();
    }
    try {
      if (process.platform === "win32") pty?.kill();
      else pty?.kill("SIGKILL");
    } catch { /* Already exited. */ }
  }

  function start() {
    const child = spawn(file, args, {
      cols, rows, cwd, env, name: "xterm-256color", conptyInheritCursor: false,
    });
    pty = child;
    if (process.platform === "win32") {
      // node-pty can leave the ConPTY worker alive on a normal shell exit.
      const { _agent } = child as IPty & {
        _agent?: { inSocket?: Socket; _conoutSocketWorker?: { dispose(): void } };
      };
      const input = _agent?.inSocket;
      input?.on("error", () => input.destroy());
      child.onExit(() => {
        input?.destroy();
        _agent?._conoutSocketWorker?.dispose();
      });
    }
    child.onData(data => {
      if (!data || closed) return;
      const last = output.length - 1;
      if (last >= 0 && output[last].length + data.length <= 8192) output[last] += data;
      else output.push(data);
      length += data.length;
      while (length > 256 * 1024 && output.length > 1) length -= output.shift()!.length;
      if (length > 256 * 1024) {
        output[0] = output[0].slice(-256 * 1024);
        length = output[0].length;
      }
      if (active && !writeFrame(active, { data })) child.pause();
    });
    child.onExit(({ exitCode, signal }) => {
      pty = undefined;
      if (closed) return;
      if (active) writeFrame(active, { exit: signal ? 128 + signal : exitCode });
      stop();
    });
    if ("on" in child && typeof child.on === "function") {
      child.on("error", (e: NodeJS.ErrnoException) => {
        if (e.code !== "EIO" && e.code !== "EAGAIN" && active)
          writeFrame(active, { data: "\r\nTerminal connection interrupted.\r\n" });
      });
    }
  }

  function client(socket: Socket) {
    const challenge = randomBytes(32).toString("hex");
    socket.setTimeout(3000, () => socket.destroy());
    writeFrame(socket, { challenge });
    socket.on("drain", () => { if (socket === active) pty?.resume(); });
    socket.on("close", () => {
      if (socket !== active || closed) return;
      active = undefined;
      if (!options.recover) return stop();
      pty?.resume();
      // Backend vanished unexpectedly. Quit, close tab and access revocation
      // send an explicit stop frame instead and never enter this grace period.
      expiry = setTimeout(stop, (options.recoveryMinutes ?? 5) * 60_000);
    });
    frames(socket, msg => {
      if (socket !== active) {
        if (closed || msg.auth !== proof(token, "client:" + challenge) ||
            typeof msg.nonce !== "string" || msg.nonce.length !== 64) return socket.destroy();
        if (active) return socket.end(JSON.stringify({ busy: true }) + "\n");
        if (msg.stop) { stop(); socket.end(); return; }
        active = socket;
        socket.setTimeout(0);
        clearTimeout(expiry);
        try {
          if (!pty) start();
        } catch {
          writeFrame(socket, { failed: true });
          stop();
          return;
        }
        writeFrame(socket, { ready: proof(token, "server:" + msg.nonce), replay: wasAttached ? output.join("") : "" });
        wasAttached = true;
        return;
      }
      if (msg.stop) stop();
      else if (typeof msg.data === "string" && msg.data.length <= 65536) pty?.write(msg.data);
      else if (Number.isInteger(msg.cols) && Number.isInteger(msg.rows) &&
          msg.cols > 0 && msg.cols <= 500 && msg.rows > 0 && msg.rows <= 250) pty?.resize(msg.cols, msg.rows);
      else socket.destroy();
    });
  }
}

process.on("message", serve);
