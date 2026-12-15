import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

async function asset(cache, name, url, sha256) {
  const file = path.join(cache, name);
  const matches = data => createHash('sha256').update(data).digest('hex') === sha256;
  if (await fs.readFile(file).then(matches, () => false)) return file;
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw Error('Cannot download ' + name + ': HTTP ' + response.status);
  const data = Buffer.from(await response.arrayBuffer());
  if (!matches(data)) throw Error('Checksum mismatch for ' + name);
  await fs.writeFile(file, data);
  return file;
}

export async function prepareSpeech(root, runtime) {
  const cache = path.join(root, '.tmp/speech');
  await fs.mkdir(cache, { recursive: true });
  const archive = await asset(cache, 'whisper-1.8.2.zip',
    'https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.2/whisper-bin-x64.zip',
    'b1514ebc099765e39fa37eb780b92a140a94c86bb0b3b3d98226b38825979732');
  const model = await asset(cache, 'ggml-tiny-q5_1.bin',
    'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin',
    '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7');
  const destination = path.join(runtime, 'speech');
  await fs.mkdir(destination, { recursive: true });
  const binaries = ['whisper-cli.exe', 'ggml-base.dll', 'ggml-cpu.dll', 'ggml.dll', 'whisper.dll'];
  execFileSync('tar.exe', ['-xf', archive, '-C', destination, '--strip-components', '1',
    ...binaries.map(name => 'Release/' + name)], { windowsHide: true });
  for (const name of binaries) await fs.access(path.join(destination, name));
  await fs.copyFile(model, path.join(destination, path.basename(model)));
  await fs.copyFile(path.join(root, 'scripts/whisper-LICENSE.txt'), path.join(runtime, 'licenses/whisper.txt'));
}
