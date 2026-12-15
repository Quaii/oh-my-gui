import { randomBytes, randomUUID } from "node:crypto";
import { launch, attach, type LiveShell } from "./terminal-link.ts";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { getPowerShellConfig, getShellConfig, type AgentSession } from "@earendil-works/pi-coding-agent";
import { TerminalProfiles } from "./terminal-profiles.ts";
import type { ToolPolicy } from "../../shared/permissions.ts";
import type { TerminalInfo, TerminalRequest, TerminalShell, TerminalSnapshot } from "../../shared/terminal.ts";

const MAX_TABS = 4;
const MAX_PROCESSES = 12;
const MAX_OUTPUT = 256 * 1024;
let processes = 0;

type Policy = ToolPolicy | null | undefined;
type Tab = { info: TerminalInfo; process?: LiveShell; output: Scrollback };

// Keep contiguous chunks so noisy programs don't copy the entire history on each write.
class Scrollback {
  private chunks: string[] = [];
  private start = 0;
  private end = 0;

  append(data: string) {
    if (!data) return;
    this.end += data.length;
    const last = this.chunks.length - 1;
    if (last >= 0 && this.chunks[last].length + data.length <= 8192) this.chunks[last] += data;
    else this.chunks.push(data);
    while (this.end - this.start > MAX_OUTPUT && this.chunks.length > 1) {
      this.start += this.chunks.shift()!.length;
    }
    if (this.end - this.start > MAX_OUTPUT) {
      this.chunks[0] = data.slice(-MAX_OUTPUT).replace(/^[\uDC00-\uDFFF]/, "");
      this.start = this.end - this.chunks[0].length;
    }
  }

  read(offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error("Invalid terminal offset.");
    const reset = offset < this.start || offset > this.end;
    let remaining = this.end - (reset ? this.start : offset);
    let output = "";
    for (let i = this.chunks.length - 1; i >= 0 && remaining > 0; i--) {
      const chunk = this.chunks[i];
      output = chunk.slice(-remaining) + output;
      remaining -= chunk.length;
    }
    return { output, offset: this.end, reset };
  }
}

// Use a system client directly, without a shell or a project-controlled PATH.
// The destination is one OpenSSH host alias or [user@]host, never an option,
// command, URI, password or additional arguments. Custom ports belong in SSH config.
function sshLaunch(destination: string, piDirectory?: string) {
  if (typeof destination !== "string" || destination.length > 255 ||
    !/^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(destination)) {
    throw Error("Enter an SSH host alias or user@host. Configure ports in your SSH config.");
  }
  const file = process.platform === "win32"
    ? join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh.exe") : "/usr/bin/ssh";
  if (!existsSync(file)) throw Error("Install the system OpenSSH client before connecting.");
  const args = ["-t", "-a", "-x", "-o", "ClearAllForwardings=yes", "-o", "PermitLocalCommand=no",
    "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=20", "-o", "ControlMaster=no",
    "-o", "ControlPath=none", "-o", "RemoteCommand=none", destination];
  if (piDirectory !== undefined) {
    // Only a fixed program in a reviewed absolute POSIX directory. No user command fragments.
    if (typeof piDirectory !== "string" || piDirectory.length > 512 || !piDirectory.startsWith("/") ||
        !piDirectory.slice(1).split("/").every(part => /^[a-zA-Z0-9._ -]+$/.test(part) &&
          part.trim() === part && part !== "." && part !== ".."))
      throw Error("Enter an absolute remote project path with letters, digits, spaces, dots, underscores or hyphens.");
    args.push("cd '" + piDirectory + "' && exec pi");
  }
  return { shell: file, args };
}

function available(session: AgentSession, policy: Policy): TerminalShell[] {
  if (!policy || policy.project?.sandboxShell || policy.mode === "readOnly" || policy.planning || !session.settingsManager.isProjectTrusted()) return [];
  const active = session.getActiveToolNames();
  const tools = session.getAllTools();
  return (["bash", "powershell"] as const).filter(name =>
    (name !== "powershell" || process.platform === "win32") && !policy.project?.blockedTools?.includes(name) && active.includes(name) &&
    tools.some(tool => tool.name === name && tool.sourceInfo.path === "builtin:" + name));
}

// Do not inherit the desktop session token, provider keys, agent flags or Node options.
function environment(shell: TerminalShell, file: string) {
  const env: Record<string, string> = { TERM: "xterm-256color", COLORTERM: "truecolor" };
  for (const key of [
    "PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
    "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "DISPLAY", "WAYLAND_DISPLAY",
    "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "USERNAME", "USERPROFILE", "APPDATA",
    "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "PUBLIC",
    "HOMEDRIVE", "HOMEPATH", "COMPUTERNAME", "OS", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS",
  ]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  if (shell === "bash") {
    env.SHELL = file;
    if (process.platform === "win32") env.CHERE_INVOKING = "1"; // Git Bash login preserves the project cwd.
  }
  return env;
}

function dimensions({ cols = 90, rows = 24 }: TerminalRequest) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) throw Error("Invalid terminal size.");
  return { cols: Math.min(cols, 500), rows: Math.min(rows, 250) };
}

function stop(tab: Tab) {
  tab.process?.kill();
}

/** Per-chat, user-operated shells. No agent tool or transcript sees this stream. */
export class TerminalManager {
  private tabs = new Map<string, Tab>();
  private owner?: AgentSession;
  private sessionId?: string;
  private revision = 0;
  private profiles?: TerminalProfiles;
  private restoring = new Set<string>();
  private shells: TerminalShell[] = [];

  get running() {
    let count = 0;
    for (const tab of this.tabs.values()) if (tab.process) count++;
    return count;
  }

  dispose(preserve = false, hostLost = false) {
    this.revision++;
    this.owner = undefined;
    this.sessionId = undefined;
    this.shells = [];
    for (const [id, tab] of this.tabs) {
      // Detach first. A synchronous exit callback must not remove a shutdown profile.
      this.tabs.delete(id);
      if (!preserve && tab.process) this.profiles?.remove(id);
      try {
        if (hostLost && !tab.info.remote && this.profiles?.available) tab.process?.detach();
        else stop(tab);
      } catch { /* The shell may already have exited. */ }
    }
    this.profiles = undefined;
    this.restoring.clear();
  }

  reconcile(session: AgentSession, policy: Policy) {
    if (this.owner !== session || this.sessionId !== session.sessionId) {
      this.dispose();
      this.owner = session;
      this.sessionId = session.sessionId;
      this.profiles = TerminalProfiles.forChat(session);
    }
    const shells = available(session, policy);
    const blockSsh = policy?.project?.blockedTools.includes("ssh");
    if (this.shells.some(shell => !shells.includes(shell)) ||
        (blockSsh && [...this.tabs.values()].some(tab => tab.info.remote))) {
      this.revision++;
      for (const [id, tab] of this.tabs) {
        if (shells.includes(tab.info.shell) && !(blockSsh && tab.info.remote)) continue;
        try { stop(tab); } catch { /* Already closed. */ }
        this.profiles?.remove(id);
        this.tabs.delete(id);
      }
    }
    this.shells = shells;
    return shells;
  }

  private async open(session: AgentSession, policy: () => Policy, body: TerminalRequest) {
    const shell = body.shell ?? this.shells[0];
    if (!shell || !this.shells.includes(shell)) throw Error("This shell is unavailable for the current chat.");
    const remote = body.remote;
    if (remote !== undefined && body.action !== "open") throw Error("Start a new SSH connection explicitly.");
    const piDirectory = body.piDirectory;
    if (piDirectory !== undefined && !remote) throw Error("Choose a remote host to start Pi.");
    const ssh = remote !== undefined ? sshLaunch(remote, piDirectory) : undefined;
    const size = dimensions(body);
    const revision = this.revision;
    const allowed = () => revision === this.revision && session.sessionId === body.sessionId &&
      (!ssh || (!!policy()?.project && !policy()?.project?.blockedTools.includes("ssh"))) && available(session, policy()).includes(shell);
    if (!allowed()) throw Error("Terminal permissions changed. Reopen this chat.");
    if (this.tabs.size >= MAX_TABS) throw Error("Close a terminal tab before opening another.");
    if (body.action !== "restore" && this.tabs.size + (this.profiles?.pending.length ?? 0) >= MAX_TABS)
      throw Error("Restore or forget a saved tab before adding a new shell.");
    if (processes >= MAX_PROCESSES) throw Error("Close a terminal in another chat before opening more.");
    const cwd = ssh ? homedir() : session.sessionManager.getCwd();
    const { shell: file } = ssh ?? (shell === "powershell" ? getPowerShellConfig() : getShellConfig(session.settingsManager.getShellPath()));
    if (!isAbsolute(file) || !isAbsolute(cwd)) throw Error("The terminal needs an absolute shell and working directory.");
    const args = ssh?.args ?? (shell === "powershell" ? ["-NoLogo"] : process.platform === "linux" ? ["-i"] : ["--login", "-i"]);
    // No unattended reconnection or saved destination for remote tabs.
    const profiles = ssh ? undefined : this.profiles;
    const replaced = body.action === "restore" ? body.id : undefined;
    const oldToken = replaced && profiles?.token(replaced);
    let secret = oldToken || randomBytes(32).toString("hex");
    let token = profiles?.endpointKey(secret, shell) ?? secret;
    const id = randomUUID();
    const tab: Tab = { info: { id, shell, cwd, remote, piDirectory, ...size, started: Date.now() }, output: new Scrollback() };
    // Reserve capacity while the native host starts and authenticates.
    processes++;
    this.tabs.set(id, tab);
    let exited = false;
    const onExit = (code?: number) => {
      if (exited) return;
      exited = true;
      processes--;
      tab.process = undefined;
      tab.info.ended = Date.now();
      tab.info.exitCode = code;
      if (this.tabs.get(id) !== tab) return;
      if (code === undefined) {
        tab.info.disconnected = true;
        tab.output.append("\r\nTerminal disconnected. Check the last input before reconnecting.\r\n");
        if (profiles?.available) {
          profiles.pending.push({ id, shell, ...size, started: tab.info.started });
        }
      } else profiles?.remove(id);
    };
    const valid = () => allowed() && this.tabs.get(id) === tab;
    const connect = () => attach(token, data => tab.output.append(data), onExit, valid);
    try {
      let child = oldToken ? await connect() : undefined;
      const reattached = !!child;
      if (!child) {
        if (body.liveOnly) throw Error("The shell is no longer running. Reopen the tab manually to start a new shell.");
        if (!valid()) throw Error("Terminal permissions changed. Reopen this chat.");
        if (oldToken) {
          secret = randomBytes(32).toString("hex");
          token = profiles!.endpointKey(secret, shell);
        }
        const recoveryMinutes = [5, 15, 30, 60].find(value => value === body.recoveryMinutes) ?? 5;
        const env = environment(shell, file);
        if (ssh) {
          delete env.SHELL;
          if (process.env.SSH_AUTH_SOCK) env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK;
        }
        await launch({ token, file, args, cwd, env, ...size, recover: !!profiles, recoveryMinutes });
        child = await connect();
      }
      if (!child) throw Error("The terminal host could not start.");
      if (!valid()) {
        child.kill();
        throw Error("Terminal permissions changed. Reopen this chat.");
      }
      if (!exited) {
        tab.process = child;
        if (reattached) {
          tab.info.started = profiles?.pending.find(item => item.id === replaced)?.started ?? tab.info.started;
          child.resize(size.cols, size.rows);
        }
        profiles?.save(tab.info, secret, replaced);
      }
      return { id, reattached };
    } catch (error) {
      this.tabs.delete(id);
      onExit();
      throw error;
    }
  }

  async handle(session: AgentSession, source: Policy | (() => Policy), body: TerminalRequest): Promise<TerminalSnapshot> {
    if (body.sessionId !== session.sessionId) throw Error("Reopen the active conversation.");
    // The bridge returns policy snapshots. Re-read immediately before launching
    // so a revoked permission during the initial native import takes effect.
    const policy = typeof source === "function" ? source : () => source;
    this.reconcile(session, policy());
    const snapshot = (): TerminalSnapshot => ({
      recoverable: this.profiles?.pending, recoveryUnavailable: this.profiles?.available === false,
      shells: this.shells, terminals: Array.from(this.tabs.values(), tab => ({ ...tab.info })),
    });
    if (body.action === "list") return snapshot();
    if (body.action === "restore" || body.action === "forget") {
      const profile = this.profiles?.pending.find(item => item.id === body.id);
      if (!profile || this.restoring.has(profile.id)) throw Error("This terminal recovery entry is unavailable.");
      if (body.action === "forget") {
        const token = this.profiles?.token(profile.id);
        if (token) await attach(this.profiles!.endpointKey(token, profile.shell), () => {}, () => {}, () => true, true);
        this.profiles?.remove(profile.id);
        return snapshot();
      }
      this.restoring.add(profile.id);
      try {
        const result = await this.open(session, policy, { ...body, ...profile });
        return { ...snapshot(), ...result };
      } finally { this.restoring.delete(profile.id); }
    }
    if (body.action === "open") {
      const result = await this.open(session, policy, body);
      return { ...snapshot(), ...result };
    }
    const id = body.id;
    const tab = id && this.tabs.get(id);
    if (!tab) throw Error("This terminal is no longer available.");
    switch (body.action) {
      case "read":
        return { ...snapshot(), id, ...tab.output.read(body.offset) };
      case "input":
        if (!tab.process) throw Error("The shell exited.");
        if (typeof body.data !== "string" || body.data.length > 65536) throw Error("Send up to 65,536 characters at once.");
        tab.process.write(body.data);
        break;
      case "resize": {
        if (!tab.process) throw Error("The shell exited.");
        const { cols, rows } = dimensions(body);
        if (cols !== tab.info.cols || rows !== tab.info.rows) {
          tab.process.resize(cols, rows);
          Object.assign(tab.info, { cols, rows });
        }
        break;
      }
      case "close":
        stop(tab);
        if (!tab.info.disconnected) this.profiles?.remove(tab.info.id);
        this.tabs.delete(tab.info.id);
        break;
      default:
        throw Error("Unknown terminal action.");
    }
    return snapshot();
  }
}
