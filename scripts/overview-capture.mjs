// Render the README feature overview from our workspace images and current app palettes.
// This capture makes no model requests and never opens personal sessions.
// npm run overview:capture
import path from "node:path";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const option = args.indexOf("--out");
const out = path.resolve(root, option >= 0 ? args[option + 1] : "site/assets/at-a-glance.webp");
const temp = path.join(root, ".tmp/readme-overview");
await fs.mkdir(temp, { recursive: true });
await fs.mkdir(path.dirname(out), { recursive: true });
const png = path.join(temp, "at-a-glance.png");
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1.5 });
  await page.goto(pathToFileURL(path.join(root, "scripts/overview-capture/renders/at-a-glance.html")).href, { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
  });
  await page.screenshot({ path: png, fullPage: true });
} finally { await browser.close(); }
if (out.endsWith(".webp")) {
  execFileSync("magick", [png, "-quality", "88", out], { stdio: "inherit" });
} else if (out.endsWith(".png")) {
  await fs.copyFile(png, out);
} else {
  throw Error("Use a .webp or .png output path");
}
console.log("Rendered " + path.relative(root, out));
