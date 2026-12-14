import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ToolPolicy } from "../../shared/permissions.ts";

// A proposal belongs to this live session. It is never inferred from Markdown,
// restored from an old turn, or treated as consent to change tool permissions.
export function installPlan(pi: ExtensionAPI, policy: ToolPolicy) {
  const name = "submit_plan";
  const setPlanning = (active: boolean) => {
    const tools = pi.getActiveTools().filter(tool => tool !== name);
    if (pi.getAllTools().some(tool => tool.name === name && tool.sourceInfo.path === "<inline:workspace>")) {
      pi.setActiveTools(active ? [...tools, name] : tools);
    }
    policy.planning = active;
    delete policy.proposal;
  };

  pi.registerTool({
    name,
    label: "Submit plan",
    description: "Present a proposed plan for the user to review before implementation. Stop after submitting.",
    defaultActive: false,
    parameters: Type.Object({
      title: Type.String({ minLength: 1, maxLength: 160 }),
      steps: Type.Array(Type.String({ minLength: 1, maxLength: 600 }), { minItems: 1, maxItems: 20 }),
    }),
    async execute(_id, input, signal) {
      signal?.throwIfAborted();
      if (!policy.planning) throw Error("The user must start plan mode first.");
      const title = input.title.trim();
      const steps = input.steps.map(step => step.trim());
      if (!title || steps.some(step => !step)) throw Error("Fill in the title and every step.");
      policy.proposal = { id: randomUUID(), title, steps };
      return { content: [{ type: "text", text: "Submitted for review. Wait for the user's response." }], details: { title, steps } };
    },
  });
  pi.on("before_agent_start", () => { delete policy.proposal; });
  pi.on("session_tree", (_event, ctx) => {
    delete policy.proposal;
    setPlanning(policy.planning);
    ctx.ui.setStatus("plan", policy.planning ? "Plan mode" : undefined);
  });
  pi.on("session_start", (_event, ctx) => {
    if (policy.planning || pi.getActiveTools().includes(name)) setPlanning(policy.planning);
    if (policy.planning) ctx.ui.setStatus("plan", "Plan mode");
  });
  pi.registerCommand("plan", {
    description: "Start or leave read-only planning and review proposed steps",
    handler: async (args, ctx) => {
      if (!ctx.isIdle()) return ctx.ui.notify("Wait for Pi to finish before changing plans.", "warning");
      if (!args.trim()) {
        setPlanning(!policy.planning);
        ctx.ui.setStatus("plan", policy.planning ? "Plan mode" : undefined);
        if (policy.planning && !pi.getActiveTools().includes(name)) {
          ctx.ui.notify("Read-only planning is on. Tool settings exclude the interactive plan viewer.", "info");
        }
        return;
      }
      const match = /^(approve|revise) (\S+)(?:\s+([\s\S]+))?$/.exec(args.trim());
      const plan = policy.proposal;
      if (!match || !policy.planning || !plan || plan.id !== match[2]) {
        return ctx.ui.notify("The proposal has changed. Open the latest plan to continue.", "warning");
      }
      if (match[1] === "revise") {
        const feedback = match[3]?.trim();
        if (!feedback || feedback.length > 3000) return ctx.ui.notify("Enter up to 3,000 characters of feedback.", "warning");
        delete policy.proposal;
        pi.sendUserMessage("Please revise the plan and submit it for review again.\n\n" + feedback);
        return;
      }
      if (policy.mode === "readOnly") return ctx.ui.notify("This chat is read-only. Plan approval cannot change permissions.", "warning");
      setPlanning(false);
      ctx.ui.setStatus("plan", undefined);
      pi.sendUserMessage("Implement the following approved plan within the current permissions.\n\n" +
        plan.title + "\n" + plan.steps.map((step, index) => (index + 1) + ". " + step).join("\n"));
    },
  });
}
