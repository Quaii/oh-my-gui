#!/usr/bin/env node
// Regenerate server/data/rpc-commands.json from the installed Pi SDK.
// Sections come from docs/rpc-commands.md; schemas from the RpcCommand union
// in dist/modes/rpc/rpc-types.d.ts. Run after upgrading the SDK dependency.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sdkEntry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
const sdkRoot = path.dirname(path.dirname(sdkEntry));

const docs = await fs.readFile(path.join(sdkRoot, "docs", "rpc-commands.md"), "utf8");
const sections = new Map();
let section = "Other";
for (const line of docs.split("\n")) {
  const h2 = /^## (.+)$/.exec(line);
  const h3 = /^### ([a-z_]+)$/.exec(line);
  if (h2) section = h2[1].trim();
  if (h3) sections.set(h3[1], section);
}

const types = await fs.readFile(path.join(sdkRoot, "dist", "modes", "rpc", "rpc-types.d.ts"), "utf8");
const union = /export type RpcCommand = ([\s\S]*?\n\});/.exec(types);
if (!union) throw new Error("RpcCommand union not found in rpc-types.d.ts");
const commands = [];
for (const block of union[1].split(/\}\s*\|\s*\{/)) {
  const fields = [...block.matchAll(/^\s*([A-Za-z_]+)(\?)?:\s*(.+?);?\s*$/gm)]
    .map(m => `${m[1]}${m[2] ?? ""}: ${m[3].replace(/;$/, "")}`);
  const type = /type:\s*"([a-z_]+)"/.exec(block)?.[1];
  if (!type) continue;
  commands.push({
    type,
    section: sections.get(type) ?? "Other",
    schema: `{ ${fields.join("; ")} }`,
  });
}
if (commands.length < 30) throw new Error(`Only parsed ${commands.length} commands; SDK layout may have changed`);

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "data", "rpc-commands.json");
await fs.writeFile(out, JSON.stringify(commands, null, 2) + "\n");
console.log(`Wrote ${commands.length} Pi RPC commands to ${path.relative(process.cwd(), out)}`);
