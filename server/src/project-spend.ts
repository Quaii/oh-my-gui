import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { Usage } from "@earendil-works/pi-ai";
import type { ToolPolicy } from "../../shared/permissions.ts";
import { workspacePath } from "../../shared/workspace.ts";
import { chatCost } from "./chat-cost.ts";
import { addProjectSpend } from "./project-policy.ts";

type Charge = (usage?: Usage, provider?: string, model?: string, successful?: boolean) => void;
const observers = new WeakMap<AgentSession["sessionManager"], Charge>();

// Count newly appended usage only. Reopening, switching branches and refreshing
// the transcript must never re-bill old turns. A manager can be rebound to a
// new SDK session, so only wrap the four public append operations once.
export function trackProjectSpend(session: AgentSession, policy: ToolPolicy) {
  const manager = session.sessionManager;
  const installed = observers.has(manager);
  observers.set(manager, (usage, provider, model, successful) => {
    const project = policy.project;
    if (!project?.dailyBudget) return;
    const root = workspacePath(project.path);
    if (!usage) {
      if (successful) addProjectSpend(root, 0, true);
      return;
    }
    try {
      let price = chatCost(usage);
      if (price.unpriced && price.tokens) {
        const rate = provider && model
          ? session.modelRuntime.getAvailableSnapshot().find(item => item.provider === provider && item.id === model)
          : session.model;
        price = chatCost(usage, rate);
      }
      if (price.amount || price.tokens || successful)
        addProjectSpend(root, price.amount, price.unpriced);
    } catch {
      addProjectSpend(root, 0, true);
    }
  });
  if (installed) return;

  const message = manager.appendMessage.bind(manager);
  manager.appendMessage = input => {
    const id = message(input);
    if (input.role === "assistant") {
      observers.get(manager)?.(input.usage, input.provider, input.model,
        input.stopReason !== "error" && input.stopReason !== "aborted");
    } else if (input.role === "toolResult" && "usage" in input && input.usage) {
      observers.get(manager)?.(input.usage as Usage);
    }
    return id;
  };
  const usage = manager.appendUsage.bind(manager);
  manager.appendUsage = (...args) => {
    const entry = usage(...args);
    observers.get(manager)?.(entry.usage, entry.provider, entry.model);
    return entry;
  };
  const compact = manager.appendCompaction.bind(manager);
  manager.appendCompaction = (...args) => {
    const id = compact(...args);
    observers.get(manager)?.(args[5]);
    return id;
  };
  const branch = manager.branchWithSummary.bind(manager);
  manager.branchWithSummary = (...args) => {
    const id = branch(...args);
    observers.get(manager)?.(args[4]);
    return id;
  };
}
