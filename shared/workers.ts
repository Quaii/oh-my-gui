export type WorkerScope = "readOnly" | "project";

export interface WorkerChat {
  id: string;
  key?: string;
  path?: string;
  cwd: string;
  name: string;
  status: "running" | "waiting" | "idle" | "failed" | "offline";
  waiting?: string;
  model?: string;
  scope?: WorkerScope;
  created: number;
  worktree?: { branch: string; base: string; removed?: boolean };
  result?: string;
  failure?: string;
}

export interface WorkerReview {
  id: string;
  snapshot: string;
  branch: string;
  head: string;
  workerHead: string;
  diff: string;
  localChanges: string[];
  parentDirty: boolean;
  ignored: boolean;
  locked: boolean;
  outcome: "included" | "fastForward" | "stage" | "conflicts" | "pending";
}

export interface WorkerOverview {
  parent?: WorkerChat;
  children: WorkerChat[];
  canStart: boolean;
  reason?: string;
  started?: WorkerChat;
  worktreeAllowed?: boolean;
  requireWorktree?: boolean;
  archive?: { id: string; task: string; result?: string; failure?: string };
  review?: WorkerReview;
  completed?: "fastForward" | "stage" | "cleanup";
}

export interface WorkerRequest {
  key: string;
  sessionId: string;
  action: "status" | "start" | "stop" | "archive" | "review" | "integrate" | "cleanup";
  snapshot?: string;
  worktree?: boolean;
  prompt?: string;
  name?: string;
  provider?: string;
  modelId?: string;
  scope?: WorkerScope;
  id?: string;
}
