import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const metadata = JSON.parse(readFileSync(new URL('../data/settings-ui.json', import.meta.url), 'utf8'));
const entry = fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'));
const schema = JSON.parse(readFileSync(path.join(path.dirname(path.dirname(entry)), 'schemas', 'settings.schema.json'), 'utf8'));

function resolve(spec: any): any {
  let current = spec;
  while (current?.$ref) current = schema.$defs[current.$ref.split('/').pop()];
  return current ?? {};
}
function schemaSpec(key: string): any {
  let node: any = schema;
  for (const part of key.split('.')) {
    node = resolve(node.properties?.[part]);
    if (!node) return undefined;
  }
  return node;
}
function enumValues(spec: any): string[] | null {
  const resolved = resolve(spec);
  if (Array.isArray(resolved.enum)) return resolved.enum.map(String);
  if (Array.isArray(resolved.anyOf)) {
    const values = resolved.anyOf.flatMap((branch: any) => {
      const inner = resolve(branch);
      if (inner.const !== undefined) return [String(inner.const)];
      if (Array.isArray(inner.enum)) return inner.enum.map(String);
      return [];
    });
    if (values.length) return [...new Set(values)];
  }
  return null;
}

test('generated settings metadata covers the Pi schema and its enums stay selectable', () => {
  const excluded = new Set(['$schema', 'lastChangelogVersion', 'radiusIntroShown', 'extensionChangelogVersions', 'trackingId', 'deviceId', 'queueMode', 'websockets', 'showCacheMissNotices']);
  for (const [key, meta] of Object.entries<any>(metadata)) {
    const spec = schemaSpec(key);
    assert.ok(spec, `${key} exists in the Pi schema`);
    const values = enumValues(spec);
    if (values) assert.deepEqual(meta.values, values, `${key} enum choices match the schema`);
    if (meta.values) assert.equal(new Set(meta.values).size, meta.values.length, `${key} choices are unique`);
    assert.ok(meta.tab && meta.group && meta.label, `${key} has UI placement`);
  }
  for (const key of Object.keys(schema.properties)) {
    if (excluded.has(key)) { assert.ok(!(key in metadata), `${key} stays excluded`); continue; }
    assert.ok(key in metadata, `${key} is exposed`);
  }
});

test('nested schema objects expose their leaf controls', () => {
  for (const key of ['compaction.enabled', 'compaction.reserveTokens', 'retry.enabled', 'retry.maxRetries', 'notices.cacheMisses', 'codemode.mode', 'terminal.showImages']) {
    assert.ok(metadata[key], `${key} present`);
    assert.deepEqual(metadata[key].values ?? null, enumValues(schemaSpec(key)), `${key} enum parity`);
  }
});
