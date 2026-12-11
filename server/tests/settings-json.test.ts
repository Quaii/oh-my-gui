import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const agent = mkdtempSync(path.join(tmpdir(), 'pi-settings-test-'));
process.env.PI_CODING_AGENT_DIR = agent;
const { readSettings, setSetting, resetSetting, getSetting, invalidateSettings, flattenSettings } = await import('../src/settings.ts');
const file = path.join(agent, 'settings.json');

test('nested settings flatten to dotted leaves and arrays stay whole', () => {
  assert.deepEqual(flattenSettings({ compaction: { enabled: true, reserveTokens: 100 }, defaultTools: ['read', 'bash'], empty: {} }), {
    'compaction.enabled': true, 'compaction.reserveTokens': 100, defaultTools: ['read', 'bash'], empty: {},
  });
});

test('settings writes preserve unrelated and extension keys, back up, and reset prunes', async () => {
  await fs.writeFile(file, JSON.stringify({ theme: 'dark', myExtension: { token: 'keep' }, compaction: { enabled: true, reserveTokens: 500 } }), 'utf8');
  invalidateSettings();
  const result = await setSetting('compaction.enabled', false);
  assert.ok(result.ok);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(stored.compaction.enabled, false);
  assert.equal(stored.compaction.reserveTokens, 500);
  assert.equal(stored.theme, 'dark');
  assert.deepEqual(stored.myExtension, { token: 'keep' });
  assert.ok(JSON.parse(await fs.readFile(file + '.bak', 'utf8')).compaction.enabled === true);

  const payload = await readSettings(true);
  const enabled = payload.settings.find(s => s.key === 'compaction.enabled');
  assert.equal(enabled?.value, false);
  assert.equal(enabled?.explicit, true);
  const extension = payload.settings.find(s => s.key === 'myExtension.token');
  assert.equal(extension?.value, 'keep');
  assert.equal(extension?.ui?.tab, 'other');
  const unset = payload.settings.find(s => s.key === 'compaction.keepRecentTokens');
  assert.equal(unset?.value, 20000);
  assert.equal(unset?.explicit, false);

  await resetSetting('compaction.enabled');
  const after = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(after.compaction.enabled, undefined);
  assert.equal(after.compaction.reserveTokens, 500);
  assert.equal(await getSetting('compaction.enabled'), true);
});

test('invalid values and prototype-polluting keys are rejected', async () => {
  await assert.rejects(() => setSetting('steeringMode', 'sometimes'), /one of/);
  await assert.rejects(() => setSetting('compaction.reserveTokens', 'lots'), /number/);
  await assert.rejects(() => setSetting('__proto__.polluted', true), /Invalid setting key/);
  await assert.rejects(() => setSetting('compaction.__proto__.x', true), /Invalid setting key/);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(({} as any).polluted, undefined);
  assert.equal(Object.hasOwn(stored.compaction, '__proto__'), false);
});
