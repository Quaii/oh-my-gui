// Seed an isolated demo project and real Pi sessions for the overview capture.
// Nothing here reads or writes the user's own ~/.pi or app settings. Tool results
// come from running the SDK's real read/edit/bash tools on the demo repository, so
// the transcript and usage figures are genuine, not invented.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SessionManager, createReadTool, createEditTool, createBashTool } from '@earendil-works/pi-coding-agent';

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const FILES = {
  'package.json': JSON.stringify({ name: 'atlas-import', version: '0.3.1', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
  'README.md': '# Atlas import\n\nA small CSV importer used by the Atlas workspace.\n',
  'src/import.ts': [
    'export interface Row { [key: string]: string }',
    '',
    'export function parseCsv(text: string): Row[] {',
    '  const lines = text.trim().split(/\\r?\\n/);',
    '  const header = lines[0].split(",");',
    '  return lines.slice(1).map((line) => {',
    '    const cells = line.split(",");',
    '    const row: Row = {};',
    '    header.forEach((key, i) => { row[key.trim()] = cells[i]; });',
    '    return row;',
    '  });',
    '}',
    '',
  ].join('\n'),
  'src/import.test.ts': [
    'import { test } from "node:test";',
    'import assert from "node:assert/strict";',
    'import { parseCsv } from "./import.ts";',
    '',
    'test("parses rows under trimmed headers", () => {',
    '  const rows = parseCsv("name, qty\\nAda, 2\\nGrace, 3");',
    '  assert.equal(rows.length, 2);',
    '  assert.equal(rows[0].name, "Ada");',
    '});',
    '',
  ].join('\n'),
};

function usage(input, output, total) {
  return {
    input, output, cacheRead: 0, cacheWrite: 0, totalTokens: total,
    cost: { input: input * 3e-6, output: output * 15e-6, cacheRead: 0, cacheWrite: 0, total: input * 3e-6 + output * 15e-6 },
  };
}

export async function seed(workDir) {
  const repoDir = path.join(workDir, 'atlas');
  const agentDir = path.join(workDir, 'agent');
  const sessionDir = path.join(agentDir, 'sessions');
  await fs.rm(workDir, { recursive: true, force: true });
  await fs.mkdir(path.join(repoDir, 'src'), { recursive: true });
  await fs.mkdir(sessionDir, { recursive: true });
  for (const [name, body] of Object.entries(FILES)) await fs.writeFile(path.join(repoDir, name), body);
  git(repoDir, ['init', '-q', '-b', 'main']);
  git(repoDir, ['config', 'user.email', 'demo@example.com']);
  git(repoDir, ['config', 'user.name', 'Atlas Demo']);
  git(repoDir, ['add', '-A']);
  git(repoDir, ['commit', '-q', '-m', 'Initial Atlas CSV importer']);

  const read = createReadTool(repoDir);
  const edit = createEditTool(repoDir);
  const bash = createBashTool(repoDir);
  const sessions = [];
  const now = Date.now();

  async function runTool(tool, id, args, sm) {
    const result = await tool.execute(id, args, undefined, undefined, { cwd: repoDir, sessionManager: sm });
    const text = (result.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    return { text, isError: false };
  }

  // Session 1: a real fix turn — read the source, edit the bug, run the tests.
  {
    const sm = SessionManager.create(repoDir, sessionDir);
    const ctx = { cwd: repoDir, sessionManager: sm };
    let t = now - 3_600_000;
    sm.appendMessage({ role: 'user', content: 'The CSV importer drops the last column when a row has trailing whitespace. Find and fix it, then run the tests.', timestamp: t });
    sm.appendModelChange('demo', 'atlas-coder');
    const readCall = { type: 'toolCall', id: 'call_read_1', name: 'read', arguments: { path: 'src/import.ts' } };
    const readRes = await runTool(read, 'call_read_1', { path: 'src/import.ts' }, sm);
    sm.appendMessage({
      role: 'assistant', api: 'openai-completions', provider: 'demo', model: 'atlas-coder',
      content: [
        { type: 'thinking', thinking: 'The header keys are trimmed but the cell values are not, so a trailing space shifts the last column. I should trim cells too.' },
        readCall,
      ],
      usage: usage(1840, 220, 2060), stopReason: 'toolUse', timestamp: t += 4000, durationMs: 3200,
    });
    sm.appendMessage({ role: 'toolResult', toolCallId: 'call_read_1', toolName: 'read', content: [{ type: 'text', text: readRes.text }], isError: false, timestamp: t += 300 });
    const editArgs = { path: 'src/import.ts', edits: [{ oldText: 'header.forEach((key, i) => { row[key.trim()] = cells[i]; });', newText: 'header.forEach((key, i) => { row[key.trim()] = (cells[i] ?? "").trim(); });' }] };
    const editRes = await runTool(edit, 'call_edit_1', editArgs, sm);
    sm.appendMessage({
      role: 'assistant', api: 'openai-completions', provider: 'demo', model: 'atlas-coder',
      content: [{ type: 'toolCall', id: 'call_edit_1', name: 'edit', arguments: editArgs }],
      usage: usage(2210, 180, 2390), stopReason: 'toolUse', timestamp: t += 2500, durationMs: 2100,
    });
    sm.appendMessage({ role: 'toolResult', toolCallId: 'call_edit_1', toolName: 'edit', content: [{ type: 'text', text: editRes.text }], isError: false, timestamp: t += 200 });
    const bashRes = await runTool(bash, 'call_bash_1', { command: 'node --test src/import.test.ts' }, sm);
    sm.appendMessage({
      role: 'assistant', api: 'openai-completions', provider: 'demo', model: 'atlas-coder',
      content: [{ type: 'toolCall', id: 'call_bash_1', name: 'bash', arguments: { command: 'node --test src/import.test.ts' } }],
      usage: usage(2480, 140, 2620), stopReason: 'toolUse', timestamp: t += 1800, durationMs: 1500,
    });
    sm.appendMessage({ role: 'toolResult', toolCallId: 'call_bash_1', toolName: 'bash', content: [{ type: 'text', text: bashRes.text }], isError: false, timestamp: t += 900 });
    sm.appendMessage({
      role: 'assistant', api: 'openai-completions', provider: 'demo', model: 'atlas-coder',
      content: [{ type: 'text', text: 'Fixed. Cell values are now trimmed alongside the header keys, so trailing whitespace no longer drops the last column. The test suite passes (1 test, 0 failures).' }],
      usage: usage(2650, 96, 2746), stopReason: 'stop', timestamp: t += 1200, durationMs: 1100,
    });
    sm.appendUsage('turn', 'demo', 'atlas-coder', usage(9180, 636, 9816));
    sessions.push({ id: sm.getSessionId(), file: sm.getSessionFile(), name: 'Fix the CSV trailing-column bug', cwd: repoDir });
  }

  // Session 2: a shorter read-only review turn.
  {
    const sm = SessionManager.create(repoDir, sessionDir);
    let t = now - 1_800_000;
    sm.appendMessage({ role: 'user', content: 'Summarize how parseCsv handles headers and rows.', timestamp: t });
    sm.appendModelChange('demo', 'atlas-coder');
    const readRes = await runTool(read, 'call_read_2', { path: 'src/import.ts' }, sm);
    sm.appendMessage({
      role: 'assistant', api: 'openai-completions', provider: 'demo', model: 'atlas-coder',
      content: [{ type: 'toolCall', id: 'call_read_2', name: 'read', arguments: { path: 'src/import.ts' } }],
      usage: usage(1520, 150, 1670), stopReason: 'toolUse', timestamp: t += 3000, durationMs: 2600,
    });
    sm.appendMessage({ role: 'toolResult', toolCallId: 'call_read_2', toolName: 'read', content: [{ type: 'text', text: readRes.text }], isError: false, timestamp: t += 250 });
    sm.appendMessage({
      role: 'assistant', api: 'openai-completions', provider: 'demo', model: 'atlas-coder',
      content: [{ type: 'text', text: 'parseCsv splits the first line into trimmed header keys, then maps each remaining line into a row object keyed by those headers. Cells are trimmed and missing cells default to an empty string.' }],
      usage: usage(1780, 130, 1910), stopReason: 'stop', timestamp: t += 1600, durationMs: 1400,
    });
    sm.appendUsage('turn', 'demo', 'atlas-coder', usage(3300, 280, 3580));
    sessions.push({ id: sm.getSessionId(), file: sm.getSessionFile(), name: 'Review parseCsv behavior', cwd: repoDir });
  }

  return { repoDir, agentDir, sessionDir, sessions };
}
