import assert from "node:assert/strict";
import { after, test } from "node:test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { FileHistory, forgetFileHistory } from "../src/file-history.ts";
import { reduceContext } from "../src/context-window.ts";
import { BackgroundJobs } from "../src/background.ts";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "gui-controls-"));
const cwd = path.join(root, "demo");
const agent = path.join(root, "agent");
await fs.mkdir(cwd);
await fs.mkdir(agent);
after(() => fs.rm(root, { force: true, recursive: true }));

const model = {
  id: "fixture", provider: "local", api: "openai-completions",
  contextWindow: 10000, maxTokens: 1000, cost: { input: 1, output: 2, cacheWrite: 1, cacheRead: 0.1 },
};
test("checkpoints survive reopening and reject external edits, other sessions, out-of-root files and links", async () => {
  const file = path.join(cwd, "change.txt");
  await fs.writeFile(file, "first");
  const history = new FileHistory(agent, cwd, "file", true);
  await history.capture("a", file);
  await fs.writeFile(file, "second");
  await history.finish("a", false);
  const reopened = new FileHistory(agent, cwd, "file", true);
  const id = reopened.list()[0].id;
  await assert.rejects(new FileHistory(agent, cwd, "other", true).restore(id), /no longer/);
  await fs.writeFile(file, "external");
  await assert.rejects(reopened.restore(id), /changed/);
  assert.equal(await fs.readFile(file, "utf8"), "external");
  await fs.writeFile(file, "second");
  await reopened.restore(id);
  assert.equal(await fs.readFile(file, "utf8"), "first");
  assert.deepEqual(history.list(), []);
  const outside = path.join(root, "outside.txt");
  await fs.writeFile(outside, "private");
  const linked = path.join(cwd, "linked.txt");
  await fs.link(outside, linked);
  for (const request of [linked, outside]) {
    await history.capture("b", request);
    await history.finish("b", false);
    assert.deepEqual(history.list(), []);
  }
});

test("old changes cannot skip a newer checkpoint even if contents repeat, and deleted chats lose their history", async () => {
  const file = path.join(cwd, "repeated.txt");
  const history = new FileHistory(agent, cwd, "repeat", true);
  for (const text of ["first", "second", "first"]) {
    await history.capture("change", file);
    await fs.writeFile(file, text);
    await history.finish("change", false);
  }
  const changes = history.list();
  await assert.rejects(history.restore(changes[2].id), /newest/);
  await history.restore(changes[0].id);
  assert.equal(await fs.readFile(file, "utf8"), "second");
  forgetFileHistory(agent, "repeat");
  assert.deepEqual(history.list(), []);
});

test("new files, JSON errors and a local compiler diagnostic can be reviewed and undone", async () => {
  const h = new FileHistory(agent, cwd, "new", true);
  for (const [file, sample, match] of [["test.ts", "const a: number = true", /TS2322/], ["broken.json", "{!", /JSON|property/i]]) {
    await h.capture("b", file);
    await fs.writeFile(path.join(cwd, file), sample);
    const messages = await h.finish("b", true);
    assert.match(messages[0], match);
    const item = h.list()[0];
    assert.equal(item.added, 1);
    await h.restore(item.id);
    await assert.rejects(fs.stat(path.join(cwd, file)), /ENOENT/);
  }
});

test("context reduction leaves recent calls, failures, user messages and original history intact", () => {
  const output = "start " + "X".repeat(15500) + " end";
  const result = (id: string, text: string) => ({
    role: "toolResult", toolCallId: id, toolName: "read", content: [{ type: "text", text }],
  });
  const messages = [result("a", output), result("b", output + "!"), { ...result("c", output), isError: true },
    { role: "user", content: output }, result("d", output), result("e", output), result("f", output), result("g", output)];
  const original = structuredClone(messages);
  const next = reduceContext(messages);
  assert.equal(next.reduced, 2);
  assert.match(next.messages[0].content[0].text, /Same output/);
  assert.match(next.messages[1].content[0].text, /recall_output/);
  assert.deepEqual(next.messages.slice(2), original.slice(2));
  assert.deepEqual(messages, original);
  assert.equal(next.removed, output.length * 2 + 1 - next.messages[0].content[0].text.length - next.messages[1].content[0].text.length);
});

test("background work respects tool selection, counts usage and can be cancelled", async () => {
  let usage = 0;
  const session = {
    settingsManager: { isProjectTrusted: () => true },
    getAllTools: () => [{ name: "bash", sourceInfo: { path: "builtin:bash" } }],
    getActiveToolNames: () => ["bash"],
    model,
    modelRuntime: { completeSimple: async (target, context, opts) => {
      assert.equal(context.messages.length, 1);
      assert.equal(context.tools, undefined);
      if (context.messages[0].content === "wait") await new Promise(resolve => opts.signal.addEventListener("abort", resolve));
      return { ...target, model: model.id, content: [{ type: "text", text: "done" }], usage: { cost: { total: 0.1 } } };
    } },
    sessionManager: { appendUsage: (_kind, _provider, _model, u) => { usage += u.cost.total; }, getCwd: () => cwd },
  };
  const jobs = new BackgroundJobs(() => {});
  const policy = { mode: "ask", planning: false };
  assert.throws(() => jobs.start(session, { ...policy, planning: true }, "bash", "echo test"));
  assert.throws(() => jobs.start(session, policy, "powershell", "echo test"));
  jobs.start(session, policy, "model", "wait", "local/fixture");
  jobs.start(session, policy, "model", "complete", "local/fixture");
  assert.throws(() => jobs.start(session, policy, "model", "extra", "local/fixture"));
  jobs.cancel(jobs.list()[1].id);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(jobs.list().map(job => job.status), ["completed", "cancelled"]);
  assert.equal(jobs.running, 0);
  assert.equal(usage, 0.2);
});
