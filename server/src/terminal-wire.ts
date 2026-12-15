import { createHmac } from "node:crypto";
import type { Socket } from "node:net";

export type Launch = {
  token: string;
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
  recover: boolean;
  recoveryMinutes?: number;
};

export function proof(token: string, value: string) {
  return createHmac("sha256", token).update(value).digest("hex");
}

export function endpoint(token: string) {
  const name = "omg-pty-" + proof(token, "pipe").slice(0, 40);
  return process.platform === "win32" ? "\\\\.\\pipe\\" + name : "/tmp/" + name;
}

export function writeFrame(socket: Socket, value: unknown) {
  if (!socket.writable || socket.writableLength > 2_000_000) {
    socket.destroy();
    return false;
  }
  return socket.write(JSON.stringify(value) + "\n");
}

export function frames(socket: Socket, receive: (value: any) => void) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", chunk => {
    buffer += chunk;
    if (buffer.length > 3_000_000) return socket.destroy();
    let at;
    while ((at = buffer.indexOf("\n")) !== -1 && !socket.destroyed) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      try { receive(JSON.parse(line)); }
      catch { socket.destroy(); }
    }
  });
  socket.on("error", () => socket.destroy());
}
