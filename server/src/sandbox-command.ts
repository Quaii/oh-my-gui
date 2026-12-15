import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// Never bind the checkout itself. Skip links, dot entries, common credentials,
// build products and package directories. This is a size filter, not a guarantee
// that project source code contains no secrets.
async function snapshot(cwd: string, dest: string, signal?: AbortSignal) {
  const root = await fs.realpath(cwd);
  if (root === path.parse(root).root || root === await fs.realpath(os.homedir()) || !path.relative(root, dest).startsWith(".."+path.sep) && !path.isAbsolute(path.relative(root, dest)))
    throw Error("Choose a project directory separate from the home and temporary directories.");
  const omit = /^(?:\.|node_modules$|target$|dist$|build$|vendor$|__pycache__$|id_rsa|id_ed25519|credentials|secrets)|\.(?:key|pem|pfx|p12|env|kdbx|sqlite|db)$/i;
  let bytes = 0, entries = 0;
  async function copy(source: string, out: string, depth: number) {
    for await (const item of await fs.opendir(source)) {
      signal?.throwIfAborted();
      if (++entries > 15000 || depth > 32) throw Error("Too many files for the shell sandbox. Choose a smaller project.");
      if (omit.test(item.name) || item.isSymbolicLink()) continue;
      const from = path.join(source, item.name);
      const to = path.join(out, item.name);
      const stat = await fs.lstat(from);
      if (stat.isSymbolicLink()) continue;
      const rel = path.relative(root, await fs.realpath(from));
      if (rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) throw Error("Invalid sandbox source path.");
      if (stat.isDirectory()) {
        await fs.mkdir(to, { mode: 0o755 });
        await copy(from, to, depth + 1);
      } else if (stat.isFile() && stat.nlink === 1) {
        if ((bytes += stat.size) > 128 * 1024 ** 2) throw Error("Shell sandbox snapshot exceeds 128 MiB.");
        await fs.copyFile(from, to);
        await fs.chmod(to, stat.mode & 0o111 ? 0o555 : 0o444);
      }
    }
  }
  await copy(root, dest, 0);
}

export async function sandboxCommand(cwd: string, command: string, signal?: AbortSignal) {
  if (!command.trim() || command.length > 16000 || command.includes("\0")) throw Error("Enter a shell command of up to 16,000 characters.");
  signal?.throwIfAborted();
  const windows = process.platform === "win32";
  const docker = windows ? path.join(process.env.ProgramFiles || "C:\\Program Files", "Docker", "Docker", "resources", "bin", "docker.exe")
    : process.platform === "darwin" ? "/Applications/Docker.app/Contents/Resources/bin/docker" : "/usr/bin/docker";
  const endpoint = windows ? "npipe:////./pipe/docker_engine" : process.platform === "darwin"
    ? "unix://" + path.join(os.homedir(), ".docker/run/docker.sock") : "unix:///var/run/docker.sock";
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), "omg-shell-"));
  const files = path.join(stage, "project");
  const name = "omg-" + randomUUID();
  const flags = ["--config", stage, "--host", endpoint];
  const options = { cwd: stage, windowsHide: true, env: windows ? { SystemRoot: process.env.SystemRoot } : { PATH: "/usr/bin:/bin" } };
  try {
    if (/[,"\r\n]/.test(files)) throw Error("Unsupported temporary path for Docker.");
    await fs.mkdir(files, { mode: 0o755 });
    await snapshot(cwd, files, signal);
    signal?.throwIfAborted();
    const args = [...flags, "run", "--rm", "--pull=never", "--name", name,
      "--network=none", "--cap-drop=ALL", "--security-opt=no-new-privileges",
      "--read-only", "--user=65534:65534", "--pids-limit=64", "--memory=512m", "--cpus=1",
      "--tmpfs=/tmp:rw,nosuid,nodev,size=64m", "--mount", "type=bind,source=" + files + ",target=/workspace,readonly",
      // Also bound the command inside the container if the desktop runtime dies.
      "--workdir=/workspace", "--entrypoint=/bin/busybox", "-i", "alpine:3.21",
      "timeout", "-s", "KILL", "85", "/bin/sh", "-s"];
    return await new Promise<string>((resolve, reject) => {
      const proc = execFile(docker, args, { ...options, signal, timeout: 90000, maxBuffer: 128 * 1024 },
        (error, stdout, stderr) => {
          if (error && (error.killed || signal?.aborted || typeof error.code !== "number")) {
            execFile(docker, [...flags, "rm", "-f", name], { ...options, timeout: 5000 }, () => {
              reject(Error(signal?.aborted ? "Sandbox command cancelled." :
                "Sandbox unavailable or execution limit reached. Check the local Docker engine and alpine:3.21 image. No host fallback."));
            });
            return;
          }
          const output = (stdout + (stderr ? "\n" + stderr : "")).slice(0, 64000);
          if (error?.code === 125) reject(Error("Docker could not start the shell. Check the local Linux engine and alpine:3.21 image. " + output));
          else if (error) reject(Error("Sandbox exit " + error.code + ": " + output));
          else resolve(output || "(no output)");
        });
      proc.stdin?.on("error", () => {});
      proc.stdin?.end(command + "\n");
    });
  } finally { await fs.rm(stage, { recursive: true, force: true, maxRetries: 3 }); }
}
