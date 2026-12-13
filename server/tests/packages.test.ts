import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { searchPackages, packageAction } from "../src/packages.ts";

test("package sources are validated before any install runs", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "pi-pkg-"));
  try {
    await assert.rejects(async () => packageAction({ action: "install", target: "--approve", scope: "user" }, cwd), /package source/i);
    await assert.rejects(async () => packageAction({ action: "install", target: "npm:", scope: "user" }, cwd), /package source/i);
    await assert.rejects(async () => packageAction({ action: "install", target: "javascript:alert(1)", scope: "user" }, cwd), /Unsupported package source/);
    await assert.rejects(async () => packageAction({ action: "doctor", scope: "user" }, cwd), /Unsupported package action/);
    await assert.rejects(async () => packageAction({ action: "install", target: "npm:x", scope: "project" }, cwd), /not trusted/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("gallery search keeps only pi-package keyword hits and maps downloads defensively", async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("registry.npmjs.org")) {
      return new Response(JSON.stringify({
        total: 3,
        objects: [
          { package: { name: "pi-good", version: "1.2.3", description: "A tool", keywords: ["pi-package", "tools"], links: { repository: "https://github.com/x/pi-good" }, date: "2026-11-01T00:00:00Z" } },
          { package: { name: "@scope/pi-scoped", version: "0.1.0", description: "Scoped tools", keywords: ["pi-package"] } },
          { package: { name: "pi-unrelated", version: "1.0.0", keywords: ["pi-package"] } },
          { package: { name: "not-pi", version: "1.0.0", description: "Impostor", keywords: ["pi"] } },
          { package: { name: "bad name!", version: "1.0.0", keywords: ["pi-package"] } },
          { package: null },
        ],
      }), { status: 200 });
    }
    if (url.includes("api.npmjs.org") && url.includes("%40scope")) {
      return new Response(JSON.stringify({ downloads: 42, package: "@scope/pi-scoped" }), { status: 200 });
    }
    if (url.includes("api.npmjs.org")) {
      return new Response(JSON.stringify({ "pi-good": { downloads: 760 } }), { status: 200 });
    }
    throw new Error("unexpected fetch " + url);
  }) as typeof fetch;
  try {
    const result = await searchPackages("tools", 0, 30);
    assert.equal(result.total, 2);
    assert.deepEqual(result.packages.map(pkg => pkg.id), ["pi-good", "@scope/pi-scoped"]);
    assert.equal(result.packages[0].downloadsLastMonth, 760);
    assert.equal(result.packages[1].downloadsLastMonth, 42);
    assert.equal(result.packages[0].npmUrl, "https://www.npmjs.com/package/pi-good");
    assert.ok(calls[0].includes("keywords%3Api-package"));
    // Scoped packages must not ride the bulk endpoint.
    const bulk = calls.find(url => url.includes("api.npmjs.org") && !url.includes("%40scope"))!;
    assert.ok(!bulk.includes("%40"));
    const missing = await searchPackages("  TOOLS missingword  ");
    assert.deepEqual(missing.packages, []);
    assert.equal(missing.total, 0);
    const scoped = await searchPackages("  TOOLS   scoped  ");
    assert.deepEqual(scoped.packages.map(pkg => pkg.id), ["@scope/pi-scoped"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("gallery search survives a failed downloads API", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (url.includes("registry.npmjs.org")) {
      return new Response(JSON.stringify({ total: 1, objects: [{ package: { name: "pi-solo", version: "1.0.0", keywords: ["pi-package"] } }] }), { status: 200 });
    }
    throw new Error("network down");
  }) as typeof fetch;
  try {
    const result = await searchPackages("", 0, 30);
    assert.equal(result.packages.length, 1);
    assert.equal(result.packages[0].downloadsLastMonth, null);
  } finally {
    globalThis.fetch = original;
  }
});
