import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { captureWorkspaceSearchRoot, matchesWorkspaceSearchRoot, searchWorkspaceFiles, workspaceFileQuery } from "../src/workspace-file-search.ts";

async function withProject(run: (root: string, outside: string) => Promise<void>) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "omg-find-test-"));
  const root = path.join(temp, "project");
  const outside = path.join(temp, "different-project");
  await Promise.all([fs.mkdir(root), fs.mkdir(outside)]);
  try { await run(root, outside); }
  finally { await fs.rm(temp, { recursive: true, force: true }); }
}

async function make(root: string, relative: string) {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "Fictional file content is not searched or returned.");
}

test("project file search matches names and relative paths, retaining duplicate basenames", async () => {
  await withProject(async root => {
    await Promise.all([make(root, "first/main.ts"), make(root, "second/main.ts"), make(root, "other/unrelated.ts"),
      make(root, "main.ts"), make(root, ".github/workflows/check.yml"), make(root, "some folder/Two Words.md")]);
    const exact = await searchWorkspaceFiles(root, "main.ts");
    assert.deepEqual(exact, { files: [{ name: "main.ts", path: "main.ts" }, { name: "main.ts", path: "first/main.ts" },
      { name: "main.ts", path: "second/main.ts" }], limited: false });
    assert.deepEqual((await searchWorkspaceFiles(root, "./second/main")).files, [{ name: "main.ts", path: "second/main.ts" }]);
    assert.deepEqual((await searchWorkspaceFiles(root, "folder two words")).files, [{ name: "Two Words.md", path: "some folder/Two Words.md" }]);
    assert.deepEqual((await searchWorkspaceFiles(root, "workflows/check")).files, [{ name: "check.yml", path: ".github/workflows/check.yml" }]);
    assert.deepEqual((await searchWorkspaceFiles(root, "Fictional")).files, []);
  });
});

test("search stays inside the selected project, excludes VCS/dependency metadata and avoids following links", async t => {
  await withProject(async (root, outside) => {
    await Promise.all([make(root, "src/fixture.ts"), make(root, "node_modules/inner/fixture.ts"),
      make(root, ".git/fixture.ts"), make(root, ".ssh/fixture.ts"), make(outside, "unrelated-fixture.ts")]);
    try {
      await fs.symlink(outside, path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
      if (process.platform !== "win32") await fs.symlink(path.join(outside, "unrelated-fixture.ts"), path.join(root, "linked-fixture.ts"));
    } catch (error: any) {
      if (!["EPERM", "EACCES", "ENOSYS"].includes(error.code)) throw error;
      t.diagnostic("link assertions were skipped because this host does not allow creating links");
    }
    assert.deepEqual((await searchWorkspaceFiles(root, "fixture.ts")).files, [{ name: "fixture.ts", path: "src/fixture.ts" }]);
    assert.deepEqual((await searchWorkspaceFiles(root, "../different-project/unrelated-fixture.ts")).files, []);
  });
});

test("result count is bounded and aborted scans do not return data", async () => {
  await withProject(async root => {
    await Promise.all(Array.from({ length: 60 }, (_, i) => make(root, "match" + String(i).padStart(2, "0") + ".md")));
    const result = await searchWorkspaceFiles(root, "match");
    assert.equal(result.files.length, 18);
    assert.equal(result.limited, true);
    assert.equal(result.files[0].path, "match00.md");
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(searchWorkspaceFiles(root, "match", abort.signal), { name: "AbortError" });
  });
  assert.equal(workspaceFileQuery("a"), null);
  assert.equal(workspaceFileQuery("  aa  "), "aa");
  assert.equal(workspaceFileQuery("a".repeat(161)), null);
  assert.equal(workspaceFileQuery("src\nfile"), null);
});


test("a replacement directory cannot inherit a bridge's physical search root", async () => {
  await withProject(async (root, outside) => {
    await make(root, "first/main.ts");
    await make(outside, "unrelated-main.ts");
    const authorized = await captureWorkspaceSearchRoot(root);
    assert.ok(authorized);
    assert.equal(await matchesWorkspaceSearchRoot(root, authorized), true);
    assert.deepEqual((await searchWorkspaceFiles(root, "main", undefined, authorized)).files, [
      { name: "main.ts", path: "first/main.ts" },
    ]);
    await fs.rename(root, root + "-original");
    await fs.rename(outside, root);
    assert.equal(await matchesWorkspaceSearchRoot(root, authorized), false);
    await assert.rejects(searchWorkspaceFiles(root, "main", undefined, authorized), /project folder changed/i);
  });
});
