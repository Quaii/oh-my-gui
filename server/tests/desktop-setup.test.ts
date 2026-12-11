import { test } from 'node:test';
import assert from 'node:assert/strict';
import { desktopSetupStatus, completeDesktopSetup, desktopSetupInstallStatus, startDesktopSetupInstall, verifyDesktopRuntime, setupRuntimeCandidates } from '../src/desktop-setup.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { desktopInstallDirectory, findDesktopInstallation, installerManifest, desktopApplicationEnvironment, installerMode, prepareInstalledApp } from '../src/desktop-installer.ts';
import { desktopBuildHash } from '../src/desktop-build.ts';
import { PI_BINARY, selectPiBinary } from '../src/pi.ts';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('Linux setup can rediscover the Pi CLI installed outside the launcher PATH', () => {
  const home = '/home/test';
  const managed = '/app-data/runtime/pi';
  assert.deepEqual(setupRuntimeCandidates('linux', home, managed), [
    managed,
    '/home/linuxbrew/.linuxbrew/bin/pi',
    '/home/test/.linuxbrew/bin/pi',
    '/usr/local/bin/pi',
    '/home/test/.local/bin/pi',
    '/home/test/.bun/bin/pi',
    'pi',
  ]);
  assert.deepEqual(setupRuntimeCandidates('linux', home, managed, '/custom/pi'), ['/custom/pi']);
  assert.deepEqual(setupRuntimeCandidates('win32', home, managed), [managed]);
});

test('installer-to-app handoff removes installer mode and stale native session state',()=>{
  const source={PATH:'fixture-path',PI_BIN:'user-selected-runtime',OMP_INSTALLER_PAYLOAD:'old-installer.exe',OMP_INSTALL_PROGRESS:'old.log',OMP_DESKTOP_TOKEN:'old-session',OMP_DESKTOP_DATA:'old-data',OMP_UPDATES_CONFIGURED:'false',OMP_APP_VERSION:'old-version'};
  const clean=desktopApplicationEnvironment(source);
  assert.deepEqual(clean,{PATH:'fixture-path',PI_BIN:'user-selected-runtime'});
  assert.equal(source.OMP_INSTALLER_PAYLOAD,'old-installer.exe');
});

test('the bundled SDK is always available; verification only probes the optional CLI', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-setup-verify-'));
  const savedData = process.env.OMP_DESKTOP_DATA;
  const savedOverride = process.env.PI_BIN;
  const savedBinary = PI_BINARY;
  async function waitForResult() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = desktopSetupInstallStatus();
      if (!state.running) return state;
      await delay(20);
    }
    throw new Error('Verification state never settled');
  }
  try {
    process.env.OMP_DESKTOP_DATA = directory;
    process.env.PI_BIN = path.join(directory, 'missing-cli');
    selectPiBinary(process.env.PI_BIN);
    const start = startDesktopSetupInstall();
    assert.equal(start.running, true);
    assert.equal(startDesktopSetupInstall(), start);
    const settled = await waitForResult();
    assert.equal(settled.error, undefined);
    assert.equal(settled.status?.available, true);
    assert.equal(settled.status?.runtimeKind, 'pi-sdk-in-process');
    assert.equal(settled.status?.cli.available, false);
    assert.equal(settled.status?.installSupported, false);

    process.env.PI_BIN = process.execPath; // node --version is a harmless CLI probe fixture
    selectPiBinary(process.env.PI_BIN);
    assert.equal(startDesktopSetupInstall().running, true);
    assert.equal((await waitForResult()).status?.cli.available, true);
    assert.equal((await verifyDesktopRuntime()).available, true);
  } finally {
    if (savedData === undefined) delete process.env.OMP_DESKTOP_DATA;
    else process.env.OMP_DESKTOP_DATA = savedData;
    if (savedOverride === undefined) delete process.env.PI_BIN;
    else process.env.PI_BIN = savedOverride;
    selectPiBinary(savedBinary);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the installer destination is derived from an absolute user directory, never request input', () => {
  assert.throws(() => desktopInstallDirectory('relative/path'));
  assert.equal(desktopInstallDirectory(process.cwd()), path.join(process.cwd(), 'Programs', 'Oh My GUI'));
});

test('the branded installer upgrades old copies in place and uses a branded folder for fresh installs', async t => {
  const localData = await fs.mkdtemp(path.join(os.tmpdir(), 'oh-my-gui-install-test-'));
  t.after(() => fs.rm(localData, { recursive: true, force: true }));
  const legacy = path.join(localData, 'Programs', 'omp');
  const branded = path.join(localData, 'Programs', 'Oh My GUI');

  assert.deepEqual(await findDesktopInstallation(localData), { destination: branded });
  await fs.mkdir(legacy, { recursive: true });
  await fs.writeFile(path.join(legacy, 'omp.exe'), 'Unrelated OMP runtime');
  assert.deepEqual(await findDesktopInstallation(localData), { destination: branded });
  await fs.writeFile(path.join(legacy, 'omp-desktop.exe'), 'Legacy desktop executable fixture');
  assert.deepEqual(await findDesktopInstallation(localData), { destination: legacy, executable: 'omp-desktop.exe' });
  await fs.writeFile(path.join(legacy, 'OhMyGUI.exe'), 'Migrated desktop executable fixture');
  assert.deepEqual(await findDesktopInstallation(localData), { destination: legacy, executable: 'OhMyGUI.exe' });
  await fs.mkdir(branded, { recursive: true });
  await fs.writeFile(path.join(branded, 'OhMyGUI.exe'), 'Branded desktop executable fixture');
  assert.deepEqual(await findDesktopInstallation(localData), { destination: branded, executable: 'OhMyGUI.exe' });
});

test('installer mode distinguishes fresh, newer and same-version packages', () => {
  assert.equal(installerMode(false, undefined, '0.1.2'), 'install');
  assert.equal(installerMode(true, '0.1.9', '0.1.10'), 'update');
  assert.equal(installerMode(true, '0.1.2', '0.1.2', true), 'reinstall');
  assert.equal(installerMode(true, '0.1.2', '0.1.2', false), 'update');
  assert.equal(installerMode(true, '0.1.2', '0.1.2'), 'replace');
  assert.equal(installerMode(true, '0.2.0', '0.1.9'), 'replace');
  assert.equal(installerMode(true, undefined, '0.1.2'), 'replace');
});

test("the installer fingerprint changes when only the frontend build changes", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-build-fingerprint-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const runtime = path.join(root, "runtime");
  const executable = path.join(root, "omp-desktop.exe");
  const index = path.join(runtime, "web/dist/index.html");
  await Promise.all([fs.mkdir(path.dirname(index), { recursive: true }), fs.mkdir(path.join(runtime, "server/src"), { recursive: true })]);
  await Promise.all([
    fs.writeFile(executable, "same binary"),
    fs.writeFile(path.join(runtime, "server/src/index.mjs"), "same backend"),
    fs.writeFile(path.join(runtime, "runtime.json"), "{}"),
    fs.writeFile(index, "app-first.js"),
  ]);
  const first = await desktopBuildHash(executable, runtime);
  assert.equal(await desktopBuildHash(executable, runtime), first);
  await fs.writeFile(index, "app-second.js");
  assert.notEqual(await desktopBuildHash(executable, runtime), first);
});

test('installer asks before closing a running app and resumes when the backend releases its files', async () => {
  const checks: boolean[] = [];
  assert.equal(await prepareInstalledApp(false, async close => {
    checks.push(close);
    return "running";
  }), false);
  assert.deepEqual(checks, [false]);

  const states = ["running", "draining", "draining", "closed"] as const;
  let count = 0;
  assert.equal(await prepareInstalledApp(true, async close => {
    assert.equal(close, count === 1);
    return states[count++];
  }, async () => {}), true);
  assert.equal(count, 4);
});

test('installer can retry after manual close and reports a backend that is still shutting down', async () => {
  const states = ["draining", "closed"] as const;
  let count = 0;
  assert.equal(await prepareInstalledApp(false, async close => {
    assert.equal(close, false);
    return states[count++];
  }, async () => {}), true);
  await assert.rejects(prepareInstalledApp(false, async () => "draining", async () => {}), /still shutting down/);
});

test('installer preflight rejects missing or damaged payloads before offering installation', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'omp-installer-test-'));
  const payload = path.join(directory, 'install-payload.exe');
  try {
    await assert.rejects(installerManifest(payload), /run the packaged Oh My GUI installer/);
    await fs.writeFile(payload, 'inert test fixture');
    await fs.writeFile(path.join(directory, 'installer-manifest.json'), '{"sha256":"wrong"}');
    await assert.rejects(installerManifest(payload), /missing or damaged/);
    const manifest = { version: '0.1.0', sha256: 'a'.repeat(64) };
    await fs.writeFile(path.join(directory, 'installer-manifest.json'), JSON.stringify(manifest));
    assert.deepEqual(await installerManifest(payload), manifest);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('setup completion persists in native app data once the bundled SDK is verified', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-setup-test-'));
  const previousDirectory = process.env.OMP_DESKTOP_DATA;
  const previousBinary = PI_BINARY;
  process.env.OMP_DESKTOP_DATA = directory;
  try {
    selectPiBinary(process.execPath);
    assert.equal((await desktopSetupStatus()).completed, false);
    assert.equal((await desktopSetupStatus()).available, true);
    await completeDesktopSetup();
    assert.equal((await desktopSetupStatus()).completed, true);
    const saved = await fs.readFile(path.join(directory, 'setup.json'), 'utf8');
    assert.equal(JSON.parse(saved).version, 1);
    // Completion is idempotent and keeps the persisted record.
    await completeDesktopSetup();
    assert.equal(await fs.readFile(path.join(directory, 'setup.json'), 'utf8'), saved);
  } finally {
    selectPiBinary(previousBinary);
    if (previousDirectory === undefined) delete process.env.OMP_DESKTOP_DATA;
    else process.env.OMP_DESKTOP_DATA = previousDirectory;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
