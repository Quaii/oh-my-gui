export type TerminalShell = "bash" | "powershell";

export type TerminalInfo = {
  id: string;
  shell: TerminalShell;
  cwd: string;
  remote?: string;
  piDirectory?: string;
  cols: number;
  rows: number;
  started: number;
  ended?: number;
  exitCode?: number;
  disconnected?: boolean;
};

export type TerminalRequest = {
  key: string;
  sessionId: string;
  action: "list" | "restore" | "forget" | "open" | "read" | "input" | "resize" | "close";
  remote?: string;
  piDirectory?: string;
  recoveryMinutes?: number;
  liveOnly?: boolean;
  id?: string;
  shell?: TerminalShell;
  cols?: number;
  rows?: number;
  data?: string;
  offset?: number;
};

export type TerminalProfile = Pick<TerminalInfo, "id" | "shell" | "started" | "cols" | "rows">;

export type TerminalSnapshot = {
  recoverable?: TerminalProfile[];
  recoveryUnavailable?: boolean;
  reattached?: boolean;
  shells: TerminalShell[];
  terminals: TerminalInfo[];
  id?: string;
  output?: string;
  /** Absolute UTF-16 position to send on the next read of this terminal. */
  offset?: number;
  /** The previous offset expired. Reset the emulator before writing output. */
  reset?: boolean;
};

/** Metadata only. The command palette never reads another chat's output. */
export type TerminalOwner = {
  key: string;
  sessionId: string;
  name?: string;
  cwd: string;
  count: number;
};
