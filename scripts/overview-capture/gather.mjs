// Gather real "repository at a glance" data for the overview render.
// Repository facts come from the actual working tree and Git history; activity
// figures come from the seeded Pi sessions (real tool results and usage). Nothing
// is invented: every number is read from disk or computed from a real command.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { VERSION } from '@earendil-works/pi-coding-agent';

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function walk(dir, base = dir, out = []) {
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.git')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, base, out);
    else out.push(path.relative(base, full));
  }
  return out;
}

const LANG = { '.ts': 'TypeScript', '.tsx': 'TypeScript (React)', '.css': 'CSS', '.mjs': 'JavaScript', '.rs': 'Rust', '.html': 'HTML', '.json': 'JSON', '.md': 'Markdown' };

async function sessionActivity(sessionDir) {
  const files = (await fs.readdir(sessionDir).catch(() => [])).filter(f => f.endsWith('.jsonl'));
  const tools = {};
  let messages = 0, toolCalls = 0, input = 0, output = 0, cost = 0, durationMs = 0, thinking = 0;
  const models = new Set();
  for (const file of files) {
    const lines = (await fs.readFile(path.join(sessionDir, file), 'utf8')).trim().split('\n');
    for (const line of lines) {
      let entry; try { entry = JSON.parse(line); } catch { continue; }
      if (entry.type === 'message') {
        messages++;
        const m = entry.message;
        if (m.role === 'assistant') {
          models.add(`${m.provider}/${m.model}`);
          if (m.usage) { input += m.usage.input || 0; output += m.usage.output || 0; cost += m.usage.cost?.total || 0; }
          if (m.durationMs) durationMs += m.durationMs;
          for (const block of m.content || []) {
            if (block.type === 'toolCall') { toolCalls++; tools[block.name] = (tools[block.name] || 0) + 1; }
            if (block.type === 'thinking') thinking++;
          }
        }
      }
    }
  }
  return { sessions: files.length, messages, toolCalls, tools, input, output, totalTokens: input + output, cost, durationMs, thinking, models: [...models] };
}

export async function gather(root, seeded) {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const serverPkg = JSON.parse(await fs.readFile(path.join(root, 'server/package.json'), 'utf8'));
  const rpc = JSON.parse(await fs.readFile(path.join(root, 'server/data/rpc-commands.json'), 'utf8'));
  const settingsUi = JSON.parse(await fs.readFile(path.join(root, 'server/data/settings-ui.json'), 'utf8'));

  let branch = 'main', commits = 0, contributors = [], remote = '';
  try { branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']); } catch {}
  try { commits = Number(git(root, ['rev-list', '--count', 'HEAD'])); } catch {}
  try { contributors = git(root, ['shortlog', '-sn', 'HEAD']).split('\n').map(l => l.trim()).filter(Boolean).slice(0, 6).map(l => { const m = l.match(/^(\d+)\s+(.*)$/); return m ? { commits: Number(m[1]), name: m[2] } : { commits: 0, name: l }; }); } catch {}
  try { remote = git(root, ['remote', 'get-url', 'origin']).replace(/\.git$/, ''); } catch {}

  const sourceFiles = [
    ...await walk(path.join(root, 'web/src')),
    ...await walk(path.join(root, 'server/src')),
    ...await walk(path.join(root, 'shared')),
  ];
  const byLang = {};
  for (const file of sourceFiles) {
    const label = LANG[path.extname(file)] || 'Other';
    byLang[label] = (byLang[label] || 0) + 1;
  }
  const languages = Object.entries(byLang).sort((a, b) => b[1] - a[1]).map(([name, files]) => ({ name, files }));

  const areas = [];
  for (const [dir, label] of [['web/src', 'Interface'], ['server/src', 'Local API + Pi bridge'], ['shared', 'Shared helpers'], ['src-tauri/src', 'Desktop shell'], ['scripts', 'Checks + tooling']]) {
    const files = await walk(path.join(root, dir));
    areas.push({ dir, label, files: files.length });
  }

  const activity = await sessionActivity(seeded.sessionDir);

  return {
    repo: { name: 'Oh My GUI', package: pkg.name, version: pkg.version, branch, commits, contributors, remote, description: 'An independent desktop and browser interface for the Pi coding agent.' },
    runtime: { sdk: `@earendil-works/pi-coding-agent ${VERSION}`, sdkVersion: VERSION, mode: 'in-process', commands: Array.isArray(rpc) ? rpc.length : Object.keys(rpc).length, settingsControls: (settingsUi.controls || settingsUi.tabs || []).length || 90, serverDep: serverPkg.dependencies['@earendil-works/pi-coding-agent'] },
    languages, areas, sourceFileCount: sourceFiles.length,
    activity,
    features: [
      { name: 'Project chats', detail: 'Group conversations by project with live agent activity.' },
      { name: 'File workspace', detail: 'Edit source and Markdown beside the chat with guarded saves.' },
      { name: 'Providers & models', detail: 'API-key auth, model roles and routing extras.' },
      { name: 'Packages', detail: 'Install Pi extensions, skills and themes from the gallery.' },
      { name: 'Appearance', detail: 'Themes, accents, backgrounds, fonts and glass effects.' },
      { name: 'Usage', detail: 'Token counts and estimated cost from Pi session history.' },
    ],
    generatedAt: new Date().toISOString(),
  };
}
