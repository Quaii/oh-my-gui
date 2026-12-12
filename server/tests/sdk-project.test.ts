import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// Keep SDK discovery, settings, trust decisions and transcripts inside this test process.
const root = await fs.mkdtemp(path.join(os.tmpdir(), "pi-project-"));
const agent = path.join(root, "agent");
const cwd = path.join(root, "project");
Object.assign(process.env, { HOME: root, USERPROFILE: root, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: "1" });
delete process.env.PI_CODING_AGENT_SESSION_DIR;
delete process.env.PI_MODELS_PATH;
delete process.env.OMP_MODELS_PATH;
after(() => fs.rm(root, { recursive: true, force: true }));
await fs.mkdir(agent);
await fs.mkdir(path.join(cwd, ".pi", "prompts"), { recursive: true });
await fs.writeFile(path.join(cwd, ".pi", "prompts", "project-marker.md"), "Example prompt");

const { SdkBridge } = await import("../src/sdk-bridge.ts");
const { ProjectTrustStore } = await import("@earendil-works/pi-coding-agent");
const { listSessions, deleteSession, CONFIG_PATH } = await import("../src/sessions.ts");
const trust = new ProjectTrustStore(agent);

test("Pi applies a project trust answer only for the chosen duration and honors launch overrides", async () => {
  async function check(expected: boolean, args: string[] = [], answer?: string) {
    const bridge = new SdkBridge("trust", cwd);
    let questions = 0;
    bridge.on("ui_request", request => {
      if (request.method !== "select") return;
      questions++;
      bridge.write({ type: "extension_ui_response", id: request.id, value: answer, cancelled: !answer });
    });
    try {
      bridge.start({ cwd, args: ["--no-session", ...args] });
      const state = await bridge.send({ type: "get_state" });
      const catalog = await bridge.send({ type: "get_context_catalog" });
      assert.equal(questions, answer === undefined ? 0 : 1);
      assert.equal(state.projectTrusted, expected);
      assert.equal(catalog.promptTemplates.some(t => t.name === "project-marker"), expected);
    } finally {
      await bridge.stop();
    }
  }
  await check(false, [], "");
  await check(true, [], "Trust for this session");
  assert.equal(trust.get(cwd), null);
  for (const policy of ["always", "never"]) {
    await fs.writeFile(CONFIG_PATH, JSON.stringify({ defaultProjectTrust: policy }));
    await check(policy === "always");
    assert.equal(trust.get(cwd), null);
  }
  await fs.writeFile(CONFIG_PATH, "{}");
  await check(true, [], "Always trust this project");
  assert.equal(trust.get(cwd), true);
  await check(false, ["--no-approve"]);
  await check(false, ["--approve=false"]);
  await check(true);
  trust.set(cwd, false);
  await check(true, ["--approve"]);
  assert.equal(trust.get(cwd), false);
});

test("Pi session listing, resuming and deletion use the same active directory as the SDK", async () => {
  const configured = path.join(root, "configured");
  const override = path.join(root, "override");
  for (const dir of [undefined, configured, override]) {
    if (dir === configured) await fs.writeFile(CONFIG_PATH, JSON.stringify({ sessionDir: configured }));
    if (dir === override) process.env.PI_CODING_AGENT_SESSION_DIR = override;
    const bridge = new SdkBridge("storage", cwd);
    let file: string;
    try {
      bridge.start({ cwd, args: ["--no-approve"] });
      file = (await bridge.send({ type: "get_state" })).sessionFile;
      bridge.session!.sessionManager.appendMessage({ role: "user", content: "Test transcript", timestamp: Date.now() });
      if (dir) {
        assert.equal(path.dirname(file), dir);
        const unrelated = path.join(dir, "other.jsonl");
        await fs.writeFile(unrelated, '{"type":"other"}\n');
        await assert.rejects(deleteSession(unrelated));
      }
      assert.deepEqual((await listSessions(cwd)).map(s => s.path), [file]);
      assert.deepEqual(await listSessions(root), []);
      await bridge.send({ type: "switch_session", sessionPath: file });
      assert.ok((await bridge.send({ type: "get_messages" })).messages.some(m => m.role === "user"));
    } finally {
      await bridge.stop();
    }
    const outside = path.join(root, "unrelated.jsonl");
    await fs.copyFile(file, outside);
    await assert.rejects(deleteSession(outside));
    await deleteSession(file);
    assert.deepEqual(await listSessions(), []);
  }
});
