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
  rewindLeaf?: string;
  turn: string; started: number; untracked: number;
  files: { file: string; remove: boolean; reason: string; ids: string[];
    excerpt?: { current: string; restored: string | null; beforeSize: number; afterSize: number };
  }[];
};

export type JobReceipt = Pick<BackgroundJob, "id" | "kind" | "status" | "started" | "ended" | "exitCode">;

export type SessionControls = {
  jobs: BackgroundJob[];
  recentJobs?: JobReceipt[];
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
