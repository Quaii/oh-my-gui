import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatReducer, initialChat } from '../../web/src/lib/store.ts';
import { flattenNativeTree } from '../../web/src/lib/native-tree.ts';
test('branch tree flattening preserves labels, parent depth and long chains', () => {
  const tree: any = { entry: { id: 'root' }, label: 'Start', children: [] };
  let tail = tree;
  for (let i = 0; i < 12000; i++) { const next = { entry: { id: String(i) }, children: [] }; tail.children.push(next); tail = next; }
  const entries = flattenNativeTree([tree]);
  assert.equal(entries.length, 12001);
  assert.equal(entries[0].label, 'Start');
  assert.equal(entries.at(-1).depth, 12000);
});

test('native completion clears the streaming state that blocks the next draft', () => {
  const streaming = chatReducer(initialChat, {
    type: 'snapshot',
    state: { isStreaming: true },
  });
  assert.equal(streaming.running, true);
  for (const type of ['agent_end', 'agent_settled']) {
    const finished = chatReducer(streaming, { type });
    assert.equal(finished.running, false);
    assert.equal(finished.state?.isStreaming, false);
  }
});

test('queue_update reflects the live steering and follow-up queue without touching history', () => {
  const loaded = chatReducer(initialChat, { type: 'snapshot', state: { isStreaming: true, pendingMessageCount: 0 }, messages: [] });
  const queued = chatReducer(loaded, { type: 'queue_update', steering: ['one'], followUp: ['two', 'three'] });
  assert.equal(queued.state?.pendingMessageCount, 3);
  assert.deepEqual(queued.messages, []);
  const drained = chatReducer(queued, { type: 'queue_update', steering: [], followUp: [] });
  assert.equal(drained.state?.pendingMessageCount, 0);
});
