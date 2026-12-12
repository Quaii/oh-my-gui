import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectPick, verifyInstall } from "../src/marketplace.ts";
import { minimumDownloads, minimumStars, picks } from "../../shared/marketplace.ts";

test("the marketplace rejects unlisted releases before any install or metadata request", async () => {
  for (const source of ["npm:pi-subagents", "npm:pi-subagents@latest", "npm:unknown@1.2.3", "git:example/repo", "npm:@upstash/context7-pi@0.0.1"]) {
    await assert.rejects(verifyInstall(source), /shortlist/);
  }
});

test("install checks fresh package and repository evidence, including scoped npm packages", async t => {
  const pick = picks[0];
  const manifest = {
    name: pick.name, version: pick.version, license: pick.license, keywords: ["pi-package"],
    pi: { extensions: ["./index.ts"] }, repository: { url: "git+https://github.com/" + pick.repo + ".git" },
    scripts: {} as Record<string, string>,
  };
  const stats = { package: pick.name, downloads: minimumDownloads };
  const repo = { full_name: pick.repo, stargazers_count: minimumStars, archived: false };
  let online = true;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    if (!online) throw new Error("Offline");
    const url = new URL(input);
    if (url.hostname === "api.github.com") return Response.json(repo);
    assert.ok(url.pathname.includes(encodeURIComponent(pick.name)));
    return Response.json(url.hostname === "api.npmjs.org" ? stats : manifest);
  });
  const source = "npm:" + pick.name + "@" + pick.version;
  assert.equal((await verifyInstall(source)).blocked, null);
  stats.downloads--;
  await assert.rejects(verifyInstall(source), /minimum/);
  stats.downloads++;
  repo.stargazers_count--;
  await assert.rejects(verifyInstall(source), /minimum/);
  repo.stargazers_count++;
  repo.archived = true;
  await assert.rejects(verifyInstall(source), /review/);
  repo.archived = false;
  manifest.scripts.postinstall = "example";
  await assert.rejects(verifyInstall(source), /review/);
  online = false;
  assert.equal((await inspectPick(pick)).stars, null);
  await assert.rejects(verifyInstall(source), /verify/);
});
