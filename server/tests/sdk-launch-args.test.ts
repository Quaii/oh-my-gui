import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSdkLaunchArgs } from '../src/sdk-bridge.ts';

test('SDK launch flags parse into session options', () => {
  assert.deepEqual(parseSdkLaunchArgs(['--no-session', '--no-approve', '--model', 'anthropic/claude-sonnet-4-20250514:high', '--thinking', 'low']), {
    noSession: true, approve: false, model: 'anthropic/claude-sonnet-4-20250514:high', thinking: 'low',
  });
  assert.deepEqual(parseSdkLaunchArgs(['--tools', 'read,grep', '--tools', '+codemode', '--exclude-tools=bash']), {
    tools: ['read', 'grep', '+codemode'], excludeTools: ['bash'],
  });
  assert.deepEqual(parseSdkLaunchArgs(['--append-system-prompt', 'one', '--append-system-prompt=two']), {
    appendSystemPrompt: ['one', 'two'],
  });
  assert.deepEqual(parseSdkLaunchArgs(['-n', 'work', '-nt', '-na']), { name: 'work', noTools: true, approve: false });
});

test('unknown or malformed SDK launch flags fail explicitly', () => {
  assert.throws(() => parseSdkLaunchArgs(['--made-up-flag']), /does not support/);
  assert.throws(() => parseSdkLaunchArgs(['--model']), /requires a value/);
  assert.throws(() => parseSdkLaunchArgs(['--thinking', 'ultra']), /thinking level/);
});
