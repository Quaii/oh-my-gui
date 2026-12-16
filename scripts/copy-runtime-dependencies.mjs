import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

async function isDirectory(file) {
  try { return (await fs.stat(file)).isDirectory(); }
  catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

function inside(base, child) {
  const relative = path.relative(base, child);
  return !!relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

async function resolvePackage(anchor, name, allowed) {
  const require = createRequire(path.join(anchor, "package.json"));
  for (const search of require.resolve.paths(name) ?? []) {
    const candidate = path.join(search, name);
    if (!inside(allowed, candidate)) continue; // Never pick something from the checkout's parent or host.
    if (await isDirectory(candidate)) return candidate;
  }
}

/** Copy the installed, locked production graph without changing npm's nesting. */
export async function copyRuntimeDependencies({ root, dest, entryNames }) {
  const source = path.join(root, "node_modules");
  await fs.mkdir(dest, { recursive: true });
  const copied = new Set();
  const edges = [];
  async function visit(packageRoot) {
    if (copied.has(packageRoot)) return;
    copied.add(packageRoot);
    const destination = path.join(dest, path.relative(source, packageRoot));
    if (!(await isDirectory(destination))) {
      // The exact tree, including assets and relative symlinks, belongs to this package.
      await fs.cp(packageRoot, destination, { recursive: true, verbatimSymlinks: true });
    }
    const manifest = JSON.parse(await fs.readFile(path.join(packageRoot, "package.json"), "utf8"));
    const deps = { ...manifest.peerDependencies, ...manifest.dependencies, ...manifest.optionalDependencies };
    for (const name of Object.keys(deps)) {
      const expected = await resolvePackage(packageRoot, name, source);
      if (!expected) {
        if (Object.hasOwn(manifest.optionalDependencies ?? {}, name) ||
            (!Object.hasOwn(manifest.dependencies ?? {}, name) && manifest.peerDependenciesMeta?.[name]?.optional)) continue;
        throw Error(`The runtime is missing ${name}, required by ${manifest.name ?? packageRoot}.`);
      }
      edges.push({ from: destination, name, target: path.join(dest, path.relative(source, expected)) });
      await visit(expected);
    }
  }
  for (const name of entryNames) {
    const entry = await resolvePackage(path.join(root, "server"), name, source);
    if (!entry) throw Error(`Missing production dependency ${name}.`);
    await visit(entry);
  }

  // Verify package resolution from inside the destination, not through the
  // development checkout's ancestor node_modules.
  for (const { from, name, target } of edges) {
    const actual = await resolvePackage(from, name, dest);
    if (actual !== target) throw Error(`The bundled ${name} resolved to a different or missing package in ${path.relative(dest, from)}.`);
  }
  return { packages: copied.size, edges: edges.length };
}
