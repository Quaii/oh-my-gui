import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PI_BINARY, PI_RUNTIME, piArgs, piDisplay, selectPiBinary, selectPiRuntime } from '../src/pi.ts';

test('runtime selection keeps node-form prefix args in front of pi arguments', () => {
  const previous = PI_RUNTIME;
  try {
    selectPiRuntime({ command: '/usr/bin/node', prefixArgs: ['/opt/pi/dist/bundle/cli.js'], display: 'pi (/opt/pi/dist/bundle/cli.js)' });
    assert.equal(PI_BINARY, '/usr/bin/node');
    assert.deepEqual(piArgs(['--mode', 'rpc']), ['/opt/pi/dist/bundle/cli.js', '--mode', 'rpc']);
    assert.equal(piDisplay(), 'pi (/opt/pi/dist/bundle/cli.js)');
    selectPiBinary(process.execPath);
    assert.equal(PI_BINARY, process.execPath);
    assert.deepEqual(piArgs(['--version']), ['--version']);
  } finally {
    selectPiRuntime(previous);
  }
});
