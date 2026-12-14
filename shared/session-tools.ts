export type JobKind = "bash" | "powershell" | "model";
export type BackgroundJob = {
  id: string;
  kind: JobKind;
  title: string;
  started: number;
  ended?: number;
  status: "running" | "stopping" | "cancelled" | "failed" | "completed";
  output: string;
  exitCode?: number;
  interactive?: boolean;
  agent?: boolean;
  model?: string;
  cost?: number;
};

export type TurnPreview = {
  turn: string; started: number; untracked: number;
  files: { file: string; remove: boolean; reason: string; ids: string[] }[];
};

export type SessionControls = {
  jobs: BackgroundJob[];
  kinds: JobKind[];
  features: string[];
  changes: { turn?: string; id: string; file: string; added: number; created: number }[];
  checks: { file: string; messages: string[] }[];
  notice: string;
  context: { reduced: number; removed: number };
  model: string | null;
  directory: string;
  persistent: boolean;
};
