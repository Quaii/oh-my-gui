import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-local-model-'));
const file = path.join(root, 'models.json');
Object.assign(process.env, {
  HOME: root, USERPROFILE: root, PI_CODING_AGENT_DIR: root, PI_MODELS_PATH: file, PI_OFFLINE: '1',
});

try {
  const { SdkBridge } = await import('../server/src/sdk-bridge.ts');
  const { saveProvider } = await import('../server/src/model-config.ts');
  const provider = {
    baseUrl: 'http://127.0.0.1:1234/v1', api: 'openai-completions',
    models: [{ id: 'local-model', name: 'Local test' }],
  };
  const original = JSON.stringify({ providers: { local: provider } });
  await fs.writeFile(file, original);
  async function checkCatalog() {
    const bridge = new SdkBridge('local-provider-test', root);
    try {
      bridge.start({ cwd: root, args: ['--no-session', '--no-approve', '--no-extensions', '--no-skills'] });
      const { models } = await bridge.send({ type: 'get_available_models' });
      assert.ok(models.some(m => m.provider === 'local' && m.id === 'local-model'));
      await bridge.send({ type: 'set_model', provider: 'local', modelId: 'local-model' });
    } finally {
      await bridge.stop();
    }
  }
  await checkCatalog();
  assert.equal(await fs.readFile(file, 'utf8'), original);
  const saved = await saveProvider({ ...provider, id: 'local', auth: 'none' });
  assert.equal(saved.providers[0].auth, 'none');
  assert.equal(saved.providers[0].apiKeyConfigured, false);
  await checkCatalog();
  console.log('Pi loaded and selected both existing and newly saved keyless local models.');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
