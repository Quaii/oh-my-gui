import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

test("keyless models work from PI_MODELS_PATH and Stop cancels routing even with fallback enabled", { timeout: 45_000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pi-routing-"));
  const requests: string[] = [];
  const classifierStarted = Promise.withResolvers<void>();
  const fallbackStarted = Promise.withResolvers<void>();
  const provider = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { model } = JSON.parse(body);
    requests.push(model);
    if (requests.length === 1 && model === "classifier") {
      classifierStarted.resolve();
      return; // Hold the first classification open until Stop.
    }
    if (model === "fallback") fallbackStarted.resolve();
    // A malformed decision on the second attempt should activate fallback.
    res.writeHead(200, { "content-type": "text/event-stream" });
    const choices = [{ index: 0, delta: { role: "assistant", content: "invalid decision" }, finish_reason: "stop" }];
    res.end(`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", model, choices })}\n\ndata: [DONE]\n\n`);
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const token = randomUUID();
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    windowsHide: true,
    env: {
      PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, USERPROFILE: root, HOME: root,
      HOST: "127.0.0.1", PORT: "0", PI_OFFLINE: "1", OMP_DESKTOP_TOKEN: token,
      PI_CODING_AGENT_DIR: path.join(root, "agent"), PI_MODELS_PATH: path.join(root, "custom.json"),
    },
  });
  const exited = once(child, "exit");
  t.after(async () => {
    provider.closeAllConnections();
    provider.close();
    if (child.exitCode === null) child.kill();
    await exited;
    await fs.rm(root, { recursive: true, force: true });
  });
  const lines = createInterface({ input: child.stdout });
  let base = "";
  for await (const line of lines) {
    if (line.startsWith("OMP_DESKTOP_READY ")) {
      base = "http://127.0.0.1:" + JSON.parse(line.slice("OMP_DESKTOP_READY ".length)).port;
      break;
    }
  }
  assert.ok(base, "Backend failed to start");
  const boot = await fetch(base + "/desktop/bootstrap?token=" + token, { redirect: "manual" });
  const cookie = boot.headers.get("set-cookie")!.split(";")[0];
  async function post(route: string, body: unknown, method = "POST") {
    const result = await fetch(base + "/api/" + route, {
      headers: { cookie, "content-type": "application/json" }, method, body: JSON.stringify(body),
    });
    assert.equal(result.status, 200);
    return result.json();
  }
  const local = await post("model-config", {
    id: "fixture", baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
    api: "openai-completions", auth: "none", models: ["chat", "classifier", "fallback"].map(id => ({ id, name: id })),
  }, "PUT");
  assert.equal(local.providers[0].auth, "none");
  assert.equal(local.providers[0].apiKeyConfigured, false);
  const target = { id: "main", provider: "fixture", modelId: "chat" };
  const settings = await fetch(base + "/api/control", { headers: { cookie } });
  assert.equal(settings.status, 200);
  const { routingVersion } = await settings.json();
  assert.equal(typeof routingVersion, "string");
  await post("control", { routingVersion, routing: {
    enabled: true, name: "test", classifier: { provider: "fixture", modelId: "classifier", prompt: "Route" },
    targets: [target], branches: [{ id: "simple", label: "Simple", target: target.id }],
    fallback: { id: "backup", provider: "fixture", modelId: "fallback" },
  } }, "PUT");
  const key = "test";
  await post("bridge", { key, cwd: root, args: ["--model", "fixture/chat", "--no-tools", "--no-approve"] });
  const cmd = (type: string, message?: string) => post("cmd", { key, cmd: { type, message } });
  const pending = cmd("prompt", "cancel this");
  await Promise.race([classifierStarted.promise, pending.then(result => assert.fail(result.error ?? "Prompt returned early"))]);
  assert.ok((await cmd("abort")).ok);
  assert.deepEqual(await pending, { ok: false, error: "Request cancelled" });
  assert.deepEqual(requests, ["classifier"]);
  assert.equal((await cmd("get_messages")).data.messages.some(m => m.role === "user"), false);
  const retry = await cmd("prompt", "use fallback");
  assert.ok(retry.ok, retry.error);
  await fallbackStarted.promise;
  assert.deepEqual(requests, ["classifier", "classifier", "fallback"]);
});
