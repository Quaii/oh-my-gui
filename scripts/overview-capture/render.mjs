// Render an HTML template from renders/ to PNG offscreen using the system Edge
// browser through playwright-core (no browser download required). The template
// reads window.__DATA__ from a generated data.js, mirroring pi-app's render step.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const RENDERS = path.join(here, 'renders');

export async function renderPage(template, data, out, { width = 1280, height = 800, scale = 2 } = {}) {
  const work = await fs.mkdtemp(path.join(process.env.TEMP || '/tmp', 'overview-render-'));
  try {
    await fs.copyFile(path.join(RENDERS, template), path.join(work, 'page.html'));
    await fs.copyFile(path.join(RENDERS, 'base.css'), path.join(work, 'base.css'));
    await fs.writeFile(path.join(work, 'data.js'), `window.__DATA__ = ${JSON.stringify(data)};\n`);
    const browser = await chromium.launch({ channel: 'msedge', headless: true, timeout: 30000 });
    try {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
      await page.goto('file:///' + path.join(work, 'page.html').replace(/\\/g, '/'), { waitUntil: 'networkidle', timeout: 20000 });
      await page.waitForFunction(() => document.getElementById('name')?.textContent, { timeout: 10000 });
      await fs.mkdir(path.dirname(out), { recursive: true });
      await page.screenshot({ path: out, fullPage: true, timeout: 20000 });
    } finally { await browser.close(); }
  } finally { await fs.rm(work, { recursive: true, force: true }); }
  return out;
}
