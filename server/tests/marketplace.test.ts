import { test } from "node:test";
import assert from "node:assert/strict";
import { packagePreviews, verifyInstall } from "../src/marketplace.ts";

test("the catalog accepts npm names and exact versions only", async () => {
  for (const source of ["npm:pi-subagents@latest", "npm:../foo", "git:example/repo", "npm:@scope/name@1.2.3/extra", "npm:--help"]) {
    await assert.rejects(verifyInstall(source), /Choose a Pi package/);
  }
});

test("install checks fresh registry identity and pins the resolved Pi release", async t => {
  const pkg = { name: "@scope/new-package", version: "1.2.3", keywords: ["pi-package"] };
  t.mock.method(globalThis, "fetch", async (input: string) => {
    assert.equal(new URL(input).hostname, "registry.npmjs.org");
    return Response.json(pkg);
  });
  const source = "npm:@scope/new-package@1.2.3";
  assert.equal((await verifyInstall(source)).source, source);
  assert.equal((await verifyInstall("npm:@scope/new-package")).source, source);
  await assert.rejects(verifyInstall("npm:other"), /does not match/);
  await assert.rejects(verifyInstall("npm:@scope/new-package@1.0.0"), /does not match/);
  pkg.keywords = [];
  await assert.rejects(verifyInstall(source), /does not match/);
});

test("absent or unsupported previews leave the placeholder in place", async t => {
  const url = "https://raw.githubusercontent.com/example/pkg/main/logo.png";
  t.mock.method(globalThis, "fetch", async () => Response.json({ previews: [
    { name: "one", media: { url } }, { name: "two", media: null },
    { name: "three", media: { url: "https://localhost/picture.jpg" } },
  ] }));
  assert.deepEqual({ ...await packagePreviews(["one", "two", "three"]) }, { one: url });
});
