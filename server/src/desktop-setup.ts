import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createModelRuntime } from './providers.ts';
import { ModelRegistry, VERSION as PI_SDK_VERSION } from '@earendil-works/pi-coding-agent';
import { PI_RUNTIME, selectPiBinary, piDisplay } from './pi.ts';

const run = promisify(execFile);

export async function probeExecutable(executable: string): Promise<string | null> {
  try {
    const script = executable.endsWith("cli.js");
    const { stdout } = await run(script ? process.execPath : executable,
      script ? [executable, "--version"] : ["--version"], { timeout: 10000, maxBuffer: 65536, windowsHide: true });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/** Candidate locations for the Pi CLI. */
export function setupRuntimeCandidates(platform: NodeJS.Platform, home: string, selected: string, override?: string) {
  if (override) return [override];
  if (platform !== 'darwin' && platform !== 'linux') return [selected];
  const brew = platform === 'darwin' ? ['/opt/homebrew/bin/pi'] : [
    '/home/linuxbrew/.linuxbrew/bin/pi', path.posix.join(home, '.linuxbrew/bin/pi'),
  ];
  return [...new Set([
    selected, ...brew, '/usr/local/bin/pi',
    path.posix.join(home, '.local/bin/pi'), path.posix.join(home, '.bun/bin/pi'), 'pi',
  ])];
}

async function findCli() {
  // A Node-backed CLI must probe the script, not Node's own --version.
  const selected = PI_RUNTIME.prefixArgs[0] ?? PI_RUNTIME.command;
  const candidates = setupRuntimeCandidates(process.platform, os.homedir(), selected,
    process.env.PI_BIN || process.env.OMP_BIN ? selected : undefined);
  for (const executable of candidates) {
    const version = await probeExecutable(executable);
    if (version) {
      selectPiBinary(executable);
      return version;
    }
  }
  return null;
}

// This location comes only from the native host, never from a request body.
function dataDirectory() {
  if (!process.env.OMP_DESKTOP_DATA) throw new Error('Desktop setup is unavailable outside the native host.');
  return process.env.OMP_DESKTOP_DATA;
}

export async function setupModels() {
  const registry = new ModelRegistry(await createModelRuntime());
  const models = registry.getAvailable();
  const providers = [...new Set(models.map(model => model.provider))];
  return { count: models.length, providers: providers.map(id => registry.getProvider(id)?.name || id) };
}

export async function desktopSetupStatus(quick = false) {
  let completed = false;
  try { completed = JSON.parse(await fs.readFile(path.join(dataDirectory(), 'setup.json'), 'utf8')).version === 1; }
  catch (error: any) { if (error.code !== 'ENOENT') throw error; }
  const cliVersion = quick ? null : await findCli();
  return {
    completed,
    available: !!PI_SDK_VERSION,
    version: PI_SDK_VERSION,
    sdkVersion: PI_SDK_VERSION,
    runtimeKind: 'pi-sdk-in-process',
    executable: piDisplay(),
    cli: quick ? undefined : { available: !!cliVersion, version: cliVersion },
    platform: process.platform,
    // Nothing to download: the SDK ships with the app. The CLI is optional.
    installSupported: false,
  };
}

export async function completeDesktopSetup() {
  if (!PI_SDK_VERSION) throw new Error('Pi could not be loaded. Run setup again.');
  const directory = dataDirectory();
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `setup-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify({ version: 1 }), { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, path.join(directory, 'setup.json'));
  } finally { await fs.rm(temporary, { force: true }); }
}

type VerifyOptions = { report?: (detail: string) => void };

let verification: Promise<Awaited<ReturnType<typeof desktopSetupStatus>>> | undefined;
/** The running backend already has Pi. Only probe the CLI here. */
export function verifyDesktopRuntime(options: VerifyOptions = {}) {
  return verification ??= verify(options).finally(() => { verification = undefined; });
}

async function verify({ report }: VerifyOptions) {
  report?.('Verifying Pi…');
  if (!PI_SDK_VERSION) throw new Error('Pi could not be loaded. Run setup again.');
  report?.(`Pi SDK ${PI_SDK_VERSION} ready. Checking for the Pi CLI…`);
  return desktopSetupStatus();
}

type SetupInstallState = {
  running: boolean;
  detail?: string;
  error?: string;
  status?: Awaited<ReturnType<typeof desktopSetupStatus>>;
};
let setupInstallState: SetupInstallState = { running: false };

export function desktopSetupInstallStatus() { return setupInstallState; }

export function startDesktopSetupInstall() {
  if (setupInstallState.running) return setupInstallState;
  setupInstallState = { running: true, detail: 'Checking your runtime…' };
  void verifyDesktopRuntime({ report: detail => { setupInstallState = { running: true, detail }; } })
    .then(
      status => { setupInstallState = { running: false, status }; },
      (error: Error) => {
        const detail = setupInstallState.detail ?? 'Verifying the Pi runtime…';
        setupInstallState = { running: false, error: `${detail.replace(/…$/, '')}: ${error.message}` };
      },
    );
  return setupInstallState;
}
