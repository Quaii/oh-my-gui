// Render the branch's interface with the same example project for the site and README.
// npm run overview:capture  (requires Edge and ImageMagick)
import path from "node:path";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { build } from "vite";
import { startGallery } from "./overview-capture/gallery.mjs";

const root = path.resolve(import.meta.dirname, "..");
const temp = path.join(root, ".tmp/readme-overview");
const assets = path.join(root, "site/assets");
const option = process.argv.indexOf("--out");
const out = option >= 0 ? path.resolve(process.argv[option + 1]) : path.join(assets, "at-a-glance.webp");
const { version } = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
await fs.mkdir(temp, { recursive: true });
await fs.mkdir(path.dirname(out), { recursive: true });

const dist = path.join(root, "web/dist");
await build({ configFile: path.join(root, "web/vite.config.ts"), logLevel: "warn" });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const gallery = await startGallery(dist);
const siteImages = [];

function webp(png, file) {
  execFileSync("magick", [png, "-strip", "-quality", "92", "-define", "webp:method=5", file]);
}

async function capture(scene, width, theme, ambience) {
  const viewport = { width, height: scene === "appearance" ? 944 : width * 5 / 8 };
  const page = await browser.newPage({
    viewport, deviceScaleFactor: 2880 / width, locale: "en-US",
    reducedMotion: "reduce", extraHTTPHeaders: { "X-Scene": scene },
  });
  const panel = ["appearance", "presets", "providers"].includes(scene) ? scene : null;
  const permissionsMenu = page.getByRole("dialog", { name: "Permissions", exact: true });
  await page.route("**/*", route => new URL(route.request().url()).origin === gallery.origin
    ? route.continue() : route.abort());
  await page.addInitScript(({ theme, ambience, scene, panel }) => {
    localStorage.setItem("ompfe.theme", theme);
    localStorage.setItem("ompfe.ambience", ambience);
    localStorage.setItem("ompfe.ambience.motion", "0");
    localStorage.setItem("ompfe.custom-appearance", JSON.stringify({
      backgroundOpacity: scene === "project-activity" ? 14 : scene === "workspace-overview" ? 28 : 50,
      backgroundFade: 65,
    }));
    if (panel) localStorage.setItem("ompfe.settings.panel", panel);
    if (scene === "project-files") localStorage.setItem("ompfe.sidebar.collapsed", "1");
  }, { theme, ambience, scene, panel });
  const click = selector => page.locator(selector).first().evaluate(button => button.click());
  const save = async (label, target = page, publish = true) => {
    const png = path.join(temp, label + ".png");
    await target.screenshot({ path: png, animations: "disabled" });
    if (publish) siteImages.push(label);
    console.log("Captured", label);
  };
  page.setDefaultTimeout(25000);
  try {
    await page.goto(gallery.origin + (panel ? "/settings" : "/"));
    if (panel) {
      const ready = { providers: ".provider-grid .provider-account-card", appearance: '[data-slot="theme-selector"]', presets: 'text=Tool approvals' };
      await page.waitForSelector(ready[panel]);
    } else {
      const chat = page.locator(".home-work-card").filter({ hasText: "Import CSV files" });
      await chat.waitFor();
      if (scene !== "workspace-overview") {
        await chat.click();
        await page.mouse.move(0, 0);
        await page.waitForSelector(".turn-activity-trigger");
        if (scene === "project-activity") {
          await click(".turn-activity-trigger");
          await click(".turn-activity-content button");
        } else if (scene === "project-files") {
          await click('[aria-label="Open files"]');
          await click('[aria-label="Expand folder src"]');
          await click('[aria-label="Open file import.ts"]');
          await page.locator(".cm-content").filter({ hasText: "parseCsv" }).waitFor();
        } else if (scene === "permissions") {
          await page.getByRole("button", { name: /^Permissions · / }).click();
          await permissionsMenu.waitFor();
        }
      }
    }
    await page.evaluate(() => document.fonts.ready);
    // Let lazy editor syntax, background textures and the initial scroll settle.
    await page.waitForTimeout(700);
    if (scene === "project-activity" || scene === "project-chat") {
      await page.locator(".transcript-region > div").first().evaluate(node => node.scrollTo({ top: 0, behavior: "instant" }));
    }
    if (scene === "providers") await save(scene, page.locator(".provider-grid"), false);
    else if (scene === "permissions") await save(scene, permissionsMenu, false);
    else await save(scene);
    if (scene === "appearance") {
      await save("themes", page.locator('[data-slot="theme-selector"]'));
    }
  } finally { await page.close(); }
}

async function overview() {
  const page = await browser.newPage({ viewport: { width: 1120, height: 1000 }, deviceScaleFactor: 2.5 });
  const layout = path.join(root, "scripts/overview-capture/renders/at-a-glance.html");
  await page.goto(pathToFileURL(layout).href);
  await page.evaluate(async version => {
    document.querySelector("[data-version]").textContent = version;
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
  }, version);
  const png = path.join(temp, "at-a-glance.png");
  await page.screenshot({ path: png, fullPage: true });
  if (out.endsWith(".webp")) webp(png, out);
  else if (out.endsWith(".png")) await fs.copyFile(png, out);
  else throw Error("Use a .webp or .png output path");
  console.log("Rendered", path.relative(root, out));
}

try {
  await capture("project-chat", 1152, "ink", "rb-ghost-fibers");
  await capture("workspace-overview", 1280, "carbon", "rb-flux-lines");
  await capture("project-activity", 1280, "dark", "rb-pattern-waves");
  await capture("project-files", 1440, "ink", "rb-ghost-fibers");
  await capture("presets", 1280, "carbon", "rb-ghost-fibers");
  await capture("appearance", 1280, "ink", "rb-ghost-fibers");
  await capture("providers", 896, "ink", "rb-ghost-fibers");
  await capture("permissions", 1152, "ink", "rb-ghost-fibers");
  await overview();
  if (option < 0) {
    for (const name of siteImages) webp(path.join(temp, name + ".png"), path.join(assets, name + ".webp"));
  }
} finally {
  await browser.close();
  gallery.close();
}
