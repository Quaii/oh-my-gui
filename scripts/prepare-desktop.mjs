import fs from 'node:fs/promises';
import path from 'node:path';
import { isBuiltin } from 'node:module';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const runtime=path.join(root,'src-tauri/resources/runtime');
if(Number(process.versions.node.split('.')[0])<24)throw Error('Desktop packaging requires Node 24 or later (node:sqlite).');
execFileSync(process.execPath,[path.join(root,'node_modules/vite/bin/vite.js'),'build','--config','web/vite.config.ts'],{cwd:root,stdio:'inherit'});
await fs.mkdir(path.join(runtime,'server/src'),{recursive:true});
await fs.copyFile(path.join(root, 'server/src/diagnose.mjs'), path.join(runtime, 'server/src/diagnose.mjs'));

const windows = process.platform === 'win32';
const compile = (source, output) => build({
  entryPoints: [path.join(root, 'server/src', source)],
  outfile: path.join(runtime, 'server/src', output),
  metafile: windows, bundle: true, platform: 'node', format: 'esm', target: 'node24', packages: 'external',
});
const backendBuild = await compile('index.ts', windows ? 'backend.mjs' : 'index.mjs');
const terminalBuild = await compile('terminal-host.ts', 'terminal-host.mjs');
await fs.cp(path.join(root, 'server/data'), path.join(runtime, 'server/data'), { recursive: true });
const destModules = path.join(runtime, 'node_modules');
await fs.rm(destModules, { recursive: true, force: true });
if (windows) {
  const { desktopPiLock } = await import('./desktop-pi-lock.mjs');
  const lock = await desktopPiLock(root);
  await fs.writeFile(path.join(runtime, 'pi-lock.json'), lock);
  // Setup checks every static backend package import against the managed
  // runtime before activation, without starting a second backend.
  const dependencies = Object.keys(JSON.parse(lock).packages[''].dependencies);
  // Inspect the emitted graph too. Static imports alone miss re-exports,
  // dynamic imports and external CommonJS calls in the managed Windows runtime.
  function validateRuntime(result, packages, entry) {
    for (const output of Object.values(result.metafile.outputs)) {
      for (const item of output.imports) {
        if (!item.external || isBuiltin(item.path)) continue;
        if (item.kind === 'require-call' || !packages.some(name => item.path === name || item.path.startsWith(name + '/'))) {
          throw Error(entry + ' cannot load external dependency ' + item.path + ' via ' + item.kind);
        }
      }
    }
  }
  validateRuntime(backendBuild, dependencies, 'Pi backend');
  validateRuntime(terminalBuild, [], 'Terminal helper');
  const { default: ts } = await import('typescript');
  const code = await fs.readFile(path.join(runtime, 'server/src/backend.mjs'), 'utf8');
  const backend = ts.createSourceFile('backend.mjs', code, ts.ScriptTarget.Latest);
  const imports = backend.statements.filter(node => ts.isImportDeclaration(node) &&
    !isBuiltin(node.moduleSpecifier.text));
  if (!imports.some(node => node.moduleSpecifier.text === '@earendil-works/pi-coding-agent'))
    throw Error('Could not determine Pi imports for this build.');
  for (const node of imports) {
    const specifier = node.moduleSpecifier.text;
    if (!dependencies.some(name => specifier === name || specifier.startsWith(name + '/')))
      throw Error('Backend dependency missing from the Windows runtime lock: ' + specifier);
  }
  await fs.writeFile(path.join(runtime, 'pi-imports.mjs'), imports.map(node => node.getText(backend)).join('\n'));
  validateRuntime(await compile('desktop-bootstrap.ts', 'index.mjs'), [], 'Setup and repair');
} else {
  // Ship the real production node_modules. The Pi SDK resolves native/wasm assets
  // (quickjs-wasi, photon), loads .ts extensions through jiti and reads files via
  // import.meta.url, none of which survive being inlined into a single bundle.
  const serverPkg=JSON.parse(await fs.readFile(path.join(root,'server/package.json'),'utf8'));
  const { copyRuntimeDependencies } = await import('./copy-runtime-dependencies.mjs');
  const resolution = await copyRuntimeDependencies({ root, dest: destModules, entryNames: Object.keys(serverPkg.dependencies || {}) });
  console.log(`Verified ${resolution.edges} dependency links in ${resolution.packages} packaged modules.`);
  if (process.platform === 'linux') {
    // node-pty only loads the prebuild for the current platform and architecture.
    // Keep the installed Linux build and all licenses; don't copy other platforms' binaries into the .deb.
    const prebuilds = path.join(destModules, 'node-pty', 'prebuilds');
    const entries = await fs.readdir(prebuilds, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name !== `linux-${process.arch}`) {
        await fs.rm(path.join(prebuilds, entry.name), { recursive: true, force: true });
      }
    }
  }
}
const generatedWeb=path.resolve(runtime,'web/dist');
if(path.dirname(path.dirname(generatedWeb))!==runtime)throw Error('Generated web resource path escaped its runtime directory.');
await fs.rm(generatedWeb,{recursive:true,force:true});
await fs.cp(path.join(root,'web/dist'),generatedWeb,{recursive:true});
const runtimeNode=path.join(runtime,process.platform==='win32'?'node.exe':'node');
const digest=async file=>{const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');};
let sameRuntime=false;
try{sameRuntime=await digest(process.execPath)===await digest(runtimeNode);}catch(error){if(error.code!=='ENOENT')throw error;}
if(!sameRuntime)await fs.copyFile(process.execPath,runtimeNode);
if(!windows){
  await fs.chmod(runtimeNode,0o755);
  try {
    execFileSync(runtimeNode,['-e','require(process.argv[1])',path.join(destModules,'node-pty')],{cwd:root,stdio:'inherit'});
  } catch (error) {
    throw new Error('The bundled terminal backend is unavailable. Reinstall dependencies with npm ci including lifecycle scripts on the target platform.',{cause:error});
  }
}
if (process.platform === 'darwin') {
  // Tauri signs external binaries with the app. Files in Resources are only sealed as data.
  const arch = { arm64: 'aarch64', x64: 'x86_64' }[process.arch];
  if (!arch) throw new Error(`Unsupported macOS Node architecture: ${process.arch}`);
  const sidecar = path.join(runtime, `node-${arch}-apple-darwin`);
  await fs.copyFile(runtimeNode, sidecar);
  await fs.chmod(sidecar, 0o755);
}
await fs.mkdir(path.join(runtime,'licenses'),{recursive:true});
if (windows) {
  const { prepareSpeech } = await import('./prepare-speech.mjs');
  await prepareSpeech(root, runtime);
}
for (const pkg of ['node-pty', '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-search']) {
  await fs.copyFile(path.join(root, 'node_modules', pkg, 'LICENSE'),
    path.join(runtime, 'licenses', path.basename(pkg) + '.txt'));
}
for (const family of ['geist', 'geist-mono']) {
  await fs.copyFile(path.join(root, 'node_modules/@fontsource-variable', family, 'LICENSE'),
    path.join(runtime, 'licenses', family + '.txt'));
}
if (!windows) {
  await fs.copyFile(path.join(destModules, 'typescript/LICENSE.txt'), path.join(runtime, 'licenses/typescript.txt'));
  await fs.copyFile(path.join(root,'node_modules/yaml/LICENSE'),path.join(runtime,'licenses/yaml.txt'));
  await fs.copyFile(path.join(root,'node_modules/smol-toml/LICENSE'),path.join(runtime,'licenses/smol-toml.txt'));
  for (const name of ['rpiv-ask-user-question', 'rpiv-todo']) {
    await fs.copyFile(path.join(destModules, '@juicesharp', name, 'LICENSE'), path.join(runtime, 'licenses', name + '.txt'));
  }
  for (const name of ['pi-web-access', 'modern-web-guidance', 'typebox']) {
    await fs.copyFile(path.join(destModules, name, name === 'typebox' ? 'license' : 'LICENSE'), path.join(runtime, 'licenses', name + '.txt'));
  }
  const piPkg=JSON.parse(await fs.readFile(path.join(root,'node_modules/@earendil-works/pi-coding-agent/package.json'),'utf8'));
  await fs.writeFile(path.join(runtime,'licenses/pi-coding-agent.txt'),`@earendil-works/pi-coding-agent ${piPkg.version}\nLicense: ${piPkg.license} (declared in package.json; no LICENSE file shipped)\nSource: https://github.com/badlogic/pi-mono/tree/main/packages/coding-agent\nBundled in-process as the Pi runtime. Adapted RPC-mode code is credited in ASSET-CREDITS.md.\n`);
}
const licenseFile=path.join(runtime,'licenses/node-'+process.versions.node+'.txt');
try{await fs.access(licenseFile);}catch{
  const response=await fetch(`https://raw.githubusercontent.com/nodejs/node/v${process.versions.node}/LICENSE`,{signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('Unable to retrieve the matching Node runtime license: '+response.status);
  await fs.writeFile(licenseFile,await response.text());
}
await fs.writeFile(path.join(runtime,'runtime.json'),JSON.stringify({node:process.versions.node,platform:process.platform,arch:process.arch},null,2));
console.log(windows ? 'Prepared Windows setup. Pi installs separately.' : 'Prepared desktop runtime and bundled Pi SDK.');
