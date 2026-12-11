import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TOOLS, effectiveToolSelection, toggleToolSelection, trustDefault, trustLaunchOverride } from '../../shared/permissions.ts';

test('trust controls accept only native defaults and report authoritative launch overrides', () => {
  assert.equal(trustDefault('ask'), 'ask');
  assert.equal(trustDefault('always'), 'always');
  assert.equal(trustDefault('yolo'), null);
  assert.equal(trustLaunchOverride([]), undefined);
  assert.equal(trustLaunchOverride(['--approve']), true);
  assert.equal(trustLaunchOverride(['--no-approve']), false);
  assert.equal(trustLaunchOverride(['--approve', '--no-approve']), false);
  assert.equal(trustLaunchOverride(['-na', '-a']), true);
});

test('tool selection resolves plain replacements and ordered deltas', () => {
  assert.deepEqual(effectiveToolSelection(undefined), [...DEFAULT_TOOLS]);
  assert.deepEqual(effectiveToolSelection([]), []);
  assert.deepEqual(effectiveToolSelection(['read', 'grep']), ['read', 'grep']);
  assert.deepEqual(effectiveToolSelection(['+codemode', '-bash']), ['read', 'edit', 'write', 'codemode']);
  assert.deepEqual(effectiveToolSelection(['read', '-read', '+grep']), ['grep']);
});

test('toggling keeps delta-style selections and never drops unrelated entries', () => {
  assert.deepEqual(toggleToolSelection(['+codemode', '-bash'], 'grep', true), ['+codemode', '-bash', '+grep']);
  assert.deepEqual(toggleToolSelection(['+codemode', '-bash'], 'bash', true), ['+codemode', '+bash']);
  assert.deepEqual(toggleToolSelection(undefined, 'grep', true), [...DEFAULT_TOOLS, 'grep']);
  assert.deepEqual(toggleToolSelection(['read', 'bash'], 'bash', false), ['read']);
});
