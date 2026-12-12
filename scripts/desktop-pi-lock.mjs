import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Let npm prune the workspace lock to the server's production graph. Never
// resolve a new version while packaging, even if a newer one is cached.
export async function desktopPiLock(root) {
  const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
  const manifest = { name: 'oh-my-gui-pi', private: true, dependencies: lock.packages.server.dependencies };
  const packages = { ...lock.packages, '': manifest };
  for (const key of ['server', 'web', 'node_modules/server', 'node_modules/web']) delete packages[key];
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'gui-pi-lock-'));
  try {
    const file = path.join(cwd, 'package-lock.json');
    await fs.writeFile(path.join(cwd, 'package.json'), JSON.stringify(manifest));
    await fs.writeFile(file, JSON.stringify({ name: manifest.name, lockfileVersion: 3, packages }));
    const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    execFileSync(process.execPath, [npm, 'install', '--package-lock-only', '--offline',
      '--ignore-scripts', '--no-audit', '--no-fund'], { cwd, windowsHide: true });
    const result = JSON.parse(await fs.readFile(file, 'utf8'));
    for (const [key, pkg] of Object.entries(result.packages)) {
      if (!key) continue;
      const source = lock.packages[key];
      if (!pkg.integrity || pkg.integrity !== source?.integrity || pkg.resolved !== source.resolved ||
          !pkg.resolved.startsWith('https://registry.npmjs.org/')) {
        throw Error('Unexpected Pi dependency in desktop lock: ' + key);
      }
    }
    return JSON.stringify(result);
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
}
