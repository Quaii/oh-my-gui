import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ProjectTrustStore, SessionManager } from "@earendil-works/pi-coding-agent";
import { chromium } from "playwright-core";
import { DEFAULT_CONTROL_CONFIG } from "../shared/control.ts";

const cwd = path.resolve(import.meta.dirname, "..");
const home = await fs.mkdtemp(path.join(os.tmpdir(), "omg-palette-browser-"));
const children = [];
let browser, page, secondWindow;
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {
  const reserve = http.createServer();
  reserve.listen(0, "127.0.0.1");
  await once(reserve, "listening");
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  return port;
}
function start(args, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const result = { child, logs: "" };
  for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => { result.logs = (result.logs + bytes).slice(-6000); });
  children.push(result);
  return result;
}
async function ready(server, url) {
  const deadline = Date.now() + 20000;
  while (!await fetch(url, { signal: AbortSignal.timeout(700) }).then(res => res.ok, () => false)) {
    if (server.child.exitCode !== null || Date.now() > deadline) throw Error(server.logs || "Fixture server failed to start.");
    await wait(100);
  }
}

try {
  const agent = path.join(home, "agent");
  const sessions = path.join(agent, "sessions");
  const trusted = path.join(home, "registered");
  const untrusted = path.join(home, "not-trusted");
  const unregistered = path.join(home, "not-registered");
  for (const dir of [sessions, path.join(trusted, "first"), path.join(trusted, "second"), untrusted, unregistered])
    await fs.mkdir(dir, { recursive: true });
  const control = path.join(agent, "web-control.json");
  await fs.writeFile(control, JSON.stringify({ ...DEFAULT_CONTROL_CONFIG, projects: [
    { id: "fixture-trusted", name: "Trusted fixture", path: trusted },
    { id: "fixture-untrusted", name: "Untrusted fixture", path: untrusted },
  ] }));
  await fs.writeFile(path.join(agent, "settings.json"), JSON.stringify({ defaultProjectTrust: "never" }));
  const trust = new ProjectTrustStore(agent);
  trust.set(trusted, true);
  trust.set(untrusted, false);
  trust.set(unregistered, true);
  await fs.writeFile(path.join(trusted, "first/main.ts"), "const first_fixture = true;\n");
  await fs.writeFile(path.join(trusted, "second/main.ts"), "const second_fixture = true;\n");
  await fs.writeFile(path.join(trusted, "unsupported-sample.bin"), Uint8Array.of(0, 1, 2));
  await fs.writeFile(path.join(untrusted, "outsider-main.ts"), "Not in the active search root.\n");
  await fs.writeFile(path.join(unregistered, "other-main.ts"), "Not registered.\n");

  const manager = SessionManager.create(trusted, sessions);
  const title = "Palette workspace fixture";
  manager.appendMessage({ role: "user", timestamp: Date.now(), content: [{ type: "text", text: title }] });
  manager.appendMessage({
    role: "assistant", api: "openai-completions", provider: "fixture", model: "fixture", timestamp: Date.now() + 1,
    stopReason: "stop", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    content: [{ type: "text", text: "Remember the main.ts fixture message." }],
  });
  const sessionPath = manager.getSessionFile();
  assert.ok(sessionPath);
  const mainKey = "s:" + sessionPath;

  const port = await freePort();
  const base = "http://127.0.0.1:" + port;
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, LANG: "C.UTF-8",
    PI_OFFLINE: "1", PI_CODING_AGENT_DIR: agent, PI_CODING_AGENT_SESSION_DIR: sessions,
    OMP_WEB_CONTROL_PATH: control, OMP_WORKSPACE_CWD: trusted, HOST: "127.0.0.1", PORT: String(port),
  };
  const host = start(["server/src/index.ts"], env);
  await ready(host, base + "/api/health");
  let ui = base;
  const preview = process.env.OMP_FIXTURE_WEB_DIST;
  if (process.argv.includes("--dev") || preview) {
    const webPort = await freePort();
    ui = "http://127.0.0.1:" + webPort;
    const vite = start(["node_modules/vite/bin/vite.js", ...(preview ? ["preview"] : []), "--config", "web/vite.config.ts",
      "--host", "127.0.0.1", "--port", String(webPort), "--strictPort", ...(preview ? ["--outDir", path.resolve(preview)] : [])],
      { ...env, OMP_API_TARGET: base });
    await ready(vite, ui);
  }
  const post = (endpoint, body) => fetch(base + endpoint, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(7000),
  });
  const connect = async (directory, key, file) => {
    const response = await post("/api/bridge", { key, cwd: directory, sessionPath: file, args: ["--offline"] });
    assert.ok(response.ok, await response.text());
    const state = await (await post("/api/cmd", { key, cmd: { type: "get_state", light: true } })).json();
    assert.ok(state.data?.sessionId, JSON.stringify(state));
    return state.data.sessionId;
  };
  const session = await connect(trusted, mainKey, sessionPath);
  const unauthorized = await connect(untrusted, "fixture-not-trusted");
  const notRegistered = await connect(unregistered, "fixture-not-registered");
  const find = (key, sessionId, query) => post("/api/workspace-files/search", { key, sessionId, query, root: untrusted });
  assert.equal((await find(mainKey, randomUUID(), "main.ts")).status, 409);
  assert.equal((await find("fixture-not-trusted", unauthorized, "main.ts")).status, 403);
  assert.equal((await find("fixture-not-registered", notRegistered, "main.ts")).status, 403);
  const queries = await Promise.all([find(mainKey, session, "main.ts"), find(mainKey, session, "second/main")]);
  assert.deepEqual(queries.map(response => response.status), [200, 200]);
  const [results, scoped] = await Promise.all(queries.map(response => response.json()));
  assert.deepEqual(results.files.map(file => file.path), ["first/main.ts", "second/main.ts"]);
  assert.equal(results.sessionId, session);
  assert.deepEqual(scoped.files.map(file => file.path), ["second/main.ts"]);
  const old = trusted + "-original";
  await fs.rename(trusted, old);
  try {
    await fs.mkdir(trusted);
    await fs.writeFile(path.join(trusted, "replaced-main.ts"), "Fictional replacement root.\n");
    assert.equal((await find(mainKey, session, "main.ts")).status, 409);
  } finally {
    await fs.rm(trusted, { recursive: true, force: true });
    await fs.rename(old, trusted);
  }
  console.log("PASS: actual API restricts search to the live trusted registered root, ignores requester roots, and refuses a replaced root.");

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext({ viewport: { width: 1680, height: 900 }, reducedMotion: "reduce" });
  page = await context.newPage();
  const errors = [];
  let modelCommands = 0;
  const isolate = async tab => {
    tab.setDefaultTimeout(15000);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ui) return route.abort();
    if (url.pathname === "/api/cmd" && request.method() === "POST" &&
        ["prompt", "steer", "follow_up"].includes(request.postDataJSON()?.cmd?.type)) {
      modelCommands++; return route.abort();
    }
      return route.continue();
    });
  };
  await isolate(page);
  await page.goto(ui);
  await page.locator(".session-open").filter({ hasText: title }).first().click();
  await page.locator(".transcript-list").getByText("Remember the main.ts fixture message.", { exact: true }).waitFor();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  const query = dialog.getByRole("combobox");
  await query.fill("main.ts");
  await dialog.getByRole("option", { name: /main\.ts.*first\/main\.ts/ }).waitFor();
  await dialog.getByRole("option", { name: /main\.ts.*second\/main\.ts/ }).waitFor();
  await dialog.getByRole("option", { name: /Remember the main\.ts fixture message/ }).waitFor();
  await query.fill("second/main");
  await dialog.getByRole("option", { name: /second\/main\.ts/ }).click();
  await dialog.waitFor({ state: "hidden" });
  const editor = page.getByRole("textbox", { name: "Code editor: main.ts" });
  await editor.waitFor();
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent?.includes("second_fixture"));
  await editor.press("Control+k");
  await dialog.waitFor();
  await query.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Code editor: main.ts");
  await editor.press("Control+f");
  await page.getByRole("textbox", { name: "Find", exact: true }).waitFor();
  assert.equal(await dialog.count(), 0);
  await page.keyboard.press("Escape");

  secondWindow = await context.newPage();
  await isolate(secondWindow);
  await secondWindow.goto(ui);
  await secondWindow.locator(".session-open").filter({ hasText: title }).first().click();
  await secondWindow.locator(".transcript-list").getByText("Remember the main.ts fixture message.", { exact: true }).waitFor();
  const secondDialog = secondWindow.getByRole("dialog", { name: "Command palette" });
  // Open the two dialogs serially so browser/key focus isn't raced by automation.
  // Search requests are still independent and can overlap (also asserted by API calls above).
  await page.bringToFront();
  await page.keyboard.press("Control+k");
  await dialog.waitFor();
  await secondWindow.bringToFront();
  await secondWindow.keyboard.press("Control+k");
  await secondDialog.waitFor();
  const secondQuery = secondDialog.getByRole("combobox");
  await secondQuery.fill("second/main");
  await query.fill("first/main");
  await Promise.all([
    dialog.getByRole("option", { name: /first\/main\.ts/ }).waitFor(),
    secondDialog.getByRole("option", { name: /second\/main\.ts/ }).waitFor(),
  ]);
  assert.equal(await dialog.getByRole("option", { name: /second\/main\.ts/ }).count(), 0);
  assert.equal(await secondDialog.getByRole("option", { name: /first\/main\.ts/ }).count(), 0);
  await secondWindow.close();
  await page.bringToFront();

  let releaseOld, sawOld;
  const oldSeen = new Promise(resolve => { sawOld = resolve; });
  const held = new Promise(resolve => { releaseOld = resolve; });
  const endpoint = ui + "/api/workspace-files/search";
  const delayOld = async route => {
    if (route.request().postDataJSON().query !== "first/ma") return route.continue();
    try {
      const response = await route.fetch();
      sawOld();
      await held;
      await route.fulfill({ response });
    } catch { sawOld(); /* The browser may already have canceled the older query. */ }
  };
  await page.route(endpoint, delayOld);
  try {
    await query.fill("first/ma");
    await Promise.race([oldSeen, wait(7000).then(() => { throw Error("The older search did not start."); })]);
    await query.fill("second/main");
    await dialog.getByRole("option", { name: /second\/main\.ts/ }).waitFor();
    releaseOld();
    await wait(100);
    assert.equal(await dialog.getByRole("option", { name: /first\/main\.ts/ }).count(), 0);
  } finally { releaseOld(); await page.unroute(endpoint, delayOld); }

  await query.fill("unsupported-sample");
  await dialog.getByRole("option", { name: /unsupported-sample\.bin/ }).click();
  await page.getByRole("alert").getByText("Binary files cannot be edited here.", { exact: true }).waitFor();
  assert.equal(modelCommands, 0);
  assert.deepEqual(errors, []);
  console.log("PASS: palette preserves message hits, opens the correct duplicate basename, and restores editor focus on Escape. Two windows on one bridge search independently, a late obsolete response never replaces the latest query, and unsupported files report the existing editor error.");
} catch (error) {
  if (page) {
    console.error((await page.locator("body").innerText().catch(() => "")).slice(0, 1600));
    console.error(await page.evaluate(() => ({
      activeRole: document.activeElement?.getAttribute("aria-label"),
      activeTag: document.activeElement?.tagName,
    })).catch(() => null));
  }
  if (secondWindow && !secondWindow.isClosed())
    console.error((await secondWindow.locator("body").innerText().catch(() => "")).slice(0, 1300));
  throw error;
} finally {
  await browser?.close();
  for (const { child } of children.reverse()) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
  }
  await fs.rm(home, { recursive: true, force: true });
}
