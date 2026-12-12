import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { presets, validateFeatures, type Feature } from "../../shared/presets.ts";
import { readUsageDetails } from "../src/usage-details.ts";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "pi-presets-"));
const cwd = path.join(root, "project");
const agent = path.join(root, "agent");
Object.assign(process.env, {
  HOME: root, USERPROFILE: root, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: "1",
  OMP_WEB_CONTROL_PATH: path.join(agent, "web-control.json"),
});
for (const name of ["PI_CODING_AGENT_SESSION_DIR", "PI_MODELS_PATH", "OMP_MODELS_PATH"]) delete process.env[name];
after(() => fs.rm(root, { force: true, recursive: true }));
await fs.mkdir(cwd);
await fs.mkdir(agent);
const { SdkBridge } = await import("../src/sdk-bridge.ts");
const { readControl, writeControl, CONTROL_PATH } = await import("../src/control.ts");

async function start(features: Feature[], args: string[] = []) {
  await writeControl({ ...await readControl(), features });
  const bridge = new SdkBridge("test", cwd);
  bridge.start({ cwd, args: ["--no-approve", ...args] });
  await bridge.protocolReady;
  assert.ok(bridge.session, bridge.stderrTail);
  return bridge;
}

test("presets preserve unrelated configuration and reject inconsistent features", async () => {
  const prior = JSON.stringify({ ...await readControl(), unrelated: 5 });
  await fs.writeFile(CONTROL_PATH, prior);
  await writeControl({ ...await readControl(), features: presets.Recommended });
  assert.equal(await fs.readFile(CONTROL_PATH + ".bak", "utf8"), prior);
  assert.equal(JSON.parse(await fs.readFile(CONTROL_PATH, "utf8")).unrelated, 5);
  assert.throws(() => validateFeatures(["parallel"]));
  assert.throws(() => validateFeatures(["unknown"]));
  assert.deepEqual(validateFeatures(["planning", "planning"]), ["planning"]);
});

test("Essential and --no-extensions skip all optional Pi tools", async () => {
  for (const disabled of [true, false]) {
    const bridge = await start(disabled ? presets["Power User"] : presets.Essential, disabled ? ["--no-extensions"] : []);
    try {
      const tools = bridge.session!.getAllTools().map(tool => tool.name);
      assert.ok(!tools.some(name => ["delegate_task", "web_search", "web_guidance", "ask_user_question", "todo"].includes(name)));
      if (disabled) assert.equal(bridge.toolPolicy, null);
      if (!disabled) assert.ok(tools.includes("tool_search"));
    } finally { await bridge.stop(); }
  }
});

test("the marketplace lists project packages only after saved project trust", async () => {
  const { ProjectTrustStore } = await import("@earendil-works/pi-coding-agent");
  const { listPackages } = await import("../src/packages.ts");
  const project = path.join(root, "package-project");
  const trust = new ProjectTrustStore(agent);
  const source = "npm:@upstash/context7-pi@0.2.0";
  await fs.mkdir(path.join(project, ".pi"), { recursive: true });
  await fs.writeFile(path.join(project, ".pi", "settings.json"), JSON.stringify({ packages: [source] }));
  assert.deepEqual(await listPackages(project), []);
  trust.set(project, true);
  const [pkg] = await listPackages(project);
  assert.equal(pkg.scope, "project");
  assert.equal(pkg.source, source);
  trust.set(project, false);
  assert.deepEqual(await listPackages(project), []);
});

test("Power User loads pinned packages, enforces approval, plan mode and bounded parallel reviews", async () => {
  const bridge = await start(presets["Power User"]);
  try {
    const session = bridge.session!;
    const runner = session.extensionRunner;
    const tools = session.getAllTools().map(tool => tool.name);
    for (const name of ["web_search", "fetch_content", "web_guidance", "delegate_task"]) assert.ok(tools.includes(name), bridge.stderrTail);
    const prompts: string[] = [];
    bridge.on("ui_request", request => {
      if (request.method !== "confirm") return;
      prompts.push(request.title);
      bridge.write({ type: "extension_ui_response", id: request.id, confirmed: false });
    });
    const check = (toolName: string) => runner.emitToolCall({ type: "tool_call", toolName, toolCallId: toolName, input: {} });
    for (const name of ["bash", "powershell", "edit", "write", "web_search"]) assert.equal((await check(name))?.block, true);
    assert.equal(prompts.length, 5);
    await session.prompt("/plan");
    assert.equal((await check("write"))?.block, true);
    assert.equal((await check("delegate_task"))?.block, true);
    assert.equal(await check("read"), undefined);
    assert.equal(prompts.length, 5);
    await session.prompt("/plan");
    const guidance = runner.getToolDefinition("web_guidance")!;
    const results = await guidance.execute("query", { action: "search", query: "dialog" });
    assert.match(results.content[0].text, /dialog/i);

    const delegate = runner.getToolDefinition("delegate_task")!;
    let calls = 0;
    let approve = false;
    const ctx = {
      hasUI: true, model: { id: "fixture", provider: "local" }, ui: { confirm: async () => approve },
      modelRegistry: {
        complete: async (_model, context, options) => {
          calls++;
          assert.equal(context.messages.length, 1);
          assert.equal(context.tools, undefined);
          assert.equal(options.maxRetries, 0);
          assert.equal(options.maxTokens, 1024);
          return {
            provider: "local", model: "fixture", content: [{ type: "text", text: "example" }],
            usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3, cost: { total: 0.01 } },
          };
        },
      },
    };
    const run = (tasks: string[]) => delegate.execute("example", { tasks, review: true }, undefined, undefined, ctx);
    await assert.rejects(run(["one"]), /declined/);
    assert.equal(calls, 0);
    await runner.emit({ type: "agent_start" });
    approve = true;
    const batch = await run(["one", "two"]);
    assert.equal(batch.details.failed, 0);
    await assert.rejects(run(["three"]), /limit/);
    assert.equal(calls, 2);
    assert.equal(session.getSessionStats().cost, 0.02);
  } finally { await bridge.stop(); }
});

test("live approvals cover other tools, preserve trust and do not follow a session switch", async () => {
  const bridge = await start(presets.Recommended);
  try {
    const sdk = bridge.session!;
    const id = sdk.sessionId;
    const active = sdk.getActiveToolNames();
    const check = (toolName: string) => sdk.extensionRunner.emitToolCall({ type: "tool_call", toolName, toolCallId: toolName, input: {} });
    const prompts: string[] = [];
    bridge.on("ui_request", request => {
      if (request.method !== "confirm") return;
      prompts.push(request.title);
      bridge.write({ type: "extension_ui_response", id: request.id, confirmed: false });
    });
    assert.throws(() => bridge.setToolMode("default", "other"), /Session changed/);
    assert.throws(() => bridge.setToolMode("constructor", id), /Unknown/);
    for (const name of ["codemode", "custom_mcp", "third_party"]) assert.equal((await check(name))?.terminate, true);
    assert.equal(prompts.length, 3);
    bridge.setToolMode("readOnly", id);
    for (const name of ["write", "bash", "web_search", "codemode", "custom_mcp", "delegate_task"]) assert.ok((await check(name))?.block);
    for (const name of ["read", "ls", "grep", "find", "tool_search", "ask_user_question"]) assert.equal(await check(name), undefined);
    assert.equal(prompts.length, 3);
    await sdk.prompt("/plan");
    assert.throws(() => bridge.setToolMode("default", id), /plan mode/);
    await sdk.prompt("/plan");
    bridge.setToolMode("default", id);
    assert.equal(await check("bash"), undefined);
    assert.ok((await check("web_search"))?.block);
    assert.deepEqual(sdk.getActiveToolNames(), active);
    assert.equal(sdk.settingsManager.isProjectTrusted(), false);
    await bridge.send({ type: "new_session" });
    assert.equal(bridge.toolPolicy?.mode, "ask");
    assert.throws(() => bridge.setToolMode("default", id), /Session changed/);
  } finally { await bridge.stop(); }
});

test("structured questions use RPC dialogs and tasks replay from the selected branch", async () => {
  const bridge = await start(presets.Recommended);
  try {
    const runner = bridge.session!.extensionRunner;
    const run = (name: string, input: unknown) =>
      runner.getToolDefinition(name)!.execute("fixture", input, undefined, undefined, runner.createContext());
    bridge.on("ui_request", request => {
      if (request.method === "select") bridge.write({ type: "extension_ui_response", id: request.id, value: request.options[0] });
    });
    const answer = await run("ask_user_question", { questions: [{
      question: "Which format?", header: "Format", options: [{ label: "PDF", description: "Print" }, { label: "HTML", description: "Web" }],
    }] });
    assert.match(answer.content[0].text, /PDF/);
    await run("todo", { action: "create", subject: "Review" });
    const manager = bridge.session!.sessionManager;
    const leaf = manager.getLeafId();
    manager.appendCustomEntry("rpiv-todo-state", { tasks: [null], nextId: 2 });
    const state = async () => (await bridge.send({ type: "get_state" })).tasks;
    assert.deepEqual(await state(), [{ id: 1, subject: "Review", status: "pending" }]);
    await run("todo", { action: "clear" });
    assert.deepEqual(await state(), []);
    manager.branch(leaf!);
    assert.equal((await state())[0].subject, "Review");
  } finally { await bridge.stop(); }
});

test("Power User reduces a copy and retrieves exact original pages from the selected branch", async () => {
  const bridge = await start(presets["Power User"]);
  try {
    const sdk = bridge.session!;
    const runner = sdk.extensionRunner;
    const saved = Array.from({ length: 6 }, (_, index) => ({
      role: "toolResult", toolCallId: "file" + index, toolName: "read", isError: false, timestamp: Date.now(),
      content: [{ type: "text", text: "start" + index + "x".repeat(14500) + "finish" + index }],
    }));
    for (const message of saved) sdk.sessionManager.appendMessage(message);
    const next = await runner.emitContext(saved);
    const recall = runner.getToolDefinition("recall_output")!;
    assert.match(next[0].content[0].text, /Middle omitted/);
    assert.deepEqual(next.slice(2), saved.slice(2));
    for (const offset of [0, 8000]) {
      const result = await recall.execute("example", { id: "file0", offset }, undefined, undefined, runner.createContext());
      const expected = saved[0].content[0].text.slice(offset, offset + 8000);
      assert.equal(result.content[0].text.slice(0, expected.length), expected);
    }
    const status = (sessionId: string) => bridge.send({ type: "session_controls", sessionId, action: "status" });
    assert.equal((await status(sdk.sessionId)).context.reduced, 2);
    await assert.rejects(status("stale"), /Session changed/);
  } finally { await bridge.stop(); }
});

test("the question tool respects explicit tool exclusions", async () => {
  const bridge = await start(["questions"], ["--exclude-tools", "ask_user_question"]);
  try {
    assert.equal(bridge.session!.extensionRunner.getToolDefinition("ask_user_question"), undefined);
  } finally { await bridge.stop(); }
});

for (const write of [true, false]) {
  const scenario = write ? "denying a file write leaves the file intact" : "declining a long run stops before request 13";
  test(scenario, async () => {
    const bridge = await start(["approvals", "checkpoints"]);
    try {
      const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
      const model = { id: "fixture", provider: "local", api: "openai-completions", contextWindow: 128000, input: ["text"], maxTokens: 4096 };
      const sdk = bridge.session!;
      sdk.agent.state.model = model;
      let count = 0;
      let prompts = 0;
      bridge.on("ui_request", request => {
        if (request.method !== "confirm") return;
        prompts++;
        bridge.write({ type: "extension_ui_response", id: request.id, confirmed: false });
      });
      sdk.agent.getApiKey = undefined;
      sdk.agent.streamFunction = () => {
        const stream = createAssistantMessageEventStream();
        count++;
        const content = count > 12 ? [{ type: "text", text: "end" }] : [{
          type: "toolCall", id: "fixture" + count, name: write ? "write" : "read",
          arguments: { path: "example.txt", ...(write ? { content: "changed" } : {}) },
        }];
        const message = {
          provider: model.provider, model: model.id, api: model.api, role: "assistant", content,
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { total: 0 } },
          stopReason: count > 12 ? "stop" : "toolUse", timestamp: Date.now(),
        };
        stream.push({ type: "done", reason: message.stopReason, message });
        stream.end();
        return stream;
      };
      await fs.writeFile(path.join(cwd, "example.txt"), "fixture");
      await sdk.agent.prompt("Exercise the fixture");
      assert.equal(prompts, 1);
      assert.equal(count, write ? 1 : 12);
      assert.equal(await fs.readFile(path.join(cwd, "example.txt"), "utf8"), "fixture");
    } finally { await bridge.stop(); }
  });
}

test("usage reports include delegated calls and summary records exactly once", async () => {
  const dir = path.join(root, "usage", "sessions");
  await fs.mkdir(dir, { recursive: true });
  const usage = { input: 20, output: 4, cost: { total: 0.01 } };
  const lines = [
    { type: "usage", kind: "delegate", provider: "local", model: "example", usage },
    { type: "compaction", usage },
    { type: "branch_summary", usage },
    { type: "message", message: { role: "toolResult", usage } },
    { type: "message", message: { role: "user", usage } },
  ].map(record => JSON.stringify({ ...record, timestamp: new Date().toISOString() }));
  await fs.writeFile(path.join(dir, "run.jsonl"), lines.join("\n"));
  const summary = await readUsageDetails(path.dirname(dir));
  assert.equal(summary.overall.totalCost, 0.04);
  assert.equal(summary.overall.totalRequests, 4);
  assert.equal(summary.byModel.find(row => row.provider === "local")?.totalCost, 0.01);
});
