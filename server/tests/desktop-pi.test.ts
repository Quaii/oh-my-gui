import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { installPi, piCli, piInstallation, piReady } from "../src/desktop-pi.ts";

test("Pi setup reuses verified installations, isolates new releases and keeps failed downloads out of service", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "gui-pi-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = pathToFileURL(path.join(root, "pi-lock.json"));
  const name = "@earendil-works/pi-coding-agent";
  async function plan(version: string) {
    const manifest = { dependencies: { [name]: version } };
    await fs.writeFile(file, JSON.stringify({ packages: { "": manifest } }));
    return piInstallation(file, root);
  }
  const first = await plan("1.0.0");
  assert.equal(await piReady(first), false);
  await assert.rejects(piInstallation(file, "relative"), /Local AppData/);

  const fixture = async (stage: string) => {
    const pkg = path.join(stage, "node_modules", name);
    await fs.mkdir(path.dirname(piCli(stage)), { recursive: true });
    await fs.writeFile(path.join(pkg, "package.json"), JSON.stringify({ version: "1.0.0", type: "module", main: "index.js" }));
    await fs.writeFile(path.join(pkg, "index.js"), 'export const VERSION = "1.0.0";');
    await fs.writeFile(piCli(stage), "");
  };
  const report = () => {};
  assert.equal(await installPi(first, report, fixture), "1.0.0");
  assert.equal(await piReady(first), true);
  const offline = async () => { throw Error("offline"); };
  assert.equal(await installPi(first, report, offline), "1.0.0");
  const second = await plan("1.1.0");
  assert.notEqual(first.directory, second.directory);
  await assert.rejects(installPi(second, report, offline), /offline/);
  await assert.rejects(installPi(second, report, fixture), /verification failed/);
  assert.equal(await piReady(second), false);
  assert.equal(await piReady(first), true);
  assert.deepEqual(await fs.readdir(path.dirname(first.directory)), [path.basename(first.directory)]);

  await fs.unlink(piCli(first.directory));
  assert.equal(await piReady(first), false);
  await assert.rejects(installPi(first, report, offline), /offline/);
  assert.equal(await fs.readFile(path.join(first.directory, "package-lock.json"), "utf8"), first.lock);
  assert.equal(await installPi(first, report, fixture), "1.0.0");
});
