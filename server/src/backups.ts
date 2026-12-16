import { randomBytes, createCipheriv, createDecipheriv, scrypt } from "node:crypto";
import { backup, DatabaseSync } from "node:sqlite";
import { constants, promises as fs, createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import path from "node:path";
import { AGENT_DIR, SESSIONS_DIR, customSessionDir } from "./sessions.ts";
import { CONTROL_PATH } from "./control.ts";

const directory = path.join(AGENT_DIR, "gui-backups");
const archiveName = /^snapshot-[0-9]{13}-[a-f0-9]{12}$/;
const configs = ["settings.json", "gui-notifications.json", "gui-idle-minutes", "AGENTS.md", "SYSTEM.md", "APPEND_SYSTEM.md"];
const databases = ["gui-project-policies.sqlite", "gui-workers.sqlite", "gui-activity.sqlite"];
type Entry = { name: string; tag: string; size: number };
const sizeLimit = 32 * 1024 ** 3;
let active = false;
export function backupRunning() { return active; }

// Count files on demand. Never follow links or scan arbitrary workspace contents.
export async function storageUsage() {
  const groups = [
    ["Saved chats", customSessionDir() || SESSIONS_DIR],
    ["Backups and extracted snapshots", directory],
    ["Skills", path.join(AGENT_DIR, "skills")],
    ["Prompts", path.join(AGENT_DIR, "prompts")],
    ["Installed npm packages", path.join(AGENT_DIR, "npm")],
  ];
  return Promise.all(groups.map(async ([label, root]) => {
    const queue = [root];
    const end = Date.now() + 5000;
    let bytes = 0, files = 0, visited = 0, partial = false;
    while (queue.length) {
      if (++visited > 30000 || Date.now() >= end) { partial = true; break; }
      const current = queue.pop()!;
      try {
        const info = await fs.lstat(current);
        if (info.isFile()) { files++; bytes += info.size; }
        if (info.isDirectory() && !info.isSymbolicLink()) {
          for await (const item of await fs.opendir(current)) {
            if (queue.length + visited >= 30000 || Date.now() >= end) { partial = true; break; }
            if (!item.isSymbolicLink()) queue.push(path.join(current, item.name));
          }
        }
      } catch (error: any) {
        if (current !== root || error.code !== "ENOENT") partial = true;
      }
    }
    return { label, files, bytes, partial };
  }));
}

export async function listBackups() {
  const dirs = await fs.readdir(directory, { withFileTypes: true }).catch(e => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  return { directory, active, schedule: schedule && { hours: schedule.hours, next: schedule.next, error: schedule.error }, snapshots: dirs.filter(d => d.isDirectory() && archiveName.test(d.name))
    .map(d => d.name).sort().reverse() };
}

function keyFor(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 ** 2 },
      (err, key) => err ? reject(err) : resolve(key));
  });
}

// Each backup derives a fresh key. Nonce zero protects the names, sizes and tags.
function nonce(n: number) {
  const iv = Buffer.alloc(12);
  iv.writeUInt32BE(n, 8);
  return iv;
}
async function inspect(file: string) {
  const stat = await fs.lstat(file).catch(e => {
    if (e.code !== "ENOENT") throw e;
    return undefined;
  });
  if (stat?.isSymbolicLink()) throw Error("A backup entry is a symbolic link.");
  return stat;
}
function safeName(name: string) {
  if (!name || name.length > 4096 || name.split("/").some(part =>
    !part || /[\\:\0]/.test(part) || /[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)))
    throw Error("Invalid backup entry name.");
  return name;
}
async function create(stage: string, password: string, preferences: unknown) {
  const salt = randomBytes(32);
  const key = await keyFor(password, salt);
  const entries: Entry[] = [];
  let total = 0;
  async function add(name: string, input: string | Buffer) {
    const stat = typeof input === "string" ? await inspect(input) : undefined;
    if (typeof input === "string" && !stat) return;
    if (stat && !stat.isFile()) throw Error("A backup entry is no longer a file.");
    const size = Buffer.isBuffer(input) ? input.length : stat!.size;
    total += size;
    if (entries.length >= 50000 || total > sizeLimit) throw Error("A backup can hold up to 50,000 files or 32 GiB.");
    safeName(name);
    const number = entries.length + 1;
    const cipher = createCipheriv("aes-256-gcm", key, nonce(number));
    const output = createWriteStream(path.join(stage, String(number)), { flags: "wx", mode: 0o600 });
    await pipeline(typeof input === "string" ? createReadStream(input) : Readable.from([input]), cipher, output);
    if (output.bytesWritten !== size || (typeof input === "string" && (await inspect(input))?.mtimeMs !== stat?.mtimeMs))
      throw Error("A file changed during backup. Wait for writes to finish and try again.");
    entries.push({ name, size, tag: cipher.getAuthTag().toString("base64") });
  }
  async function tree(root: string, prefix: string, depth: number, ext: RegExp) {
    const info = await inspect(root);
    if (!info) return;
    if (!info.isDirectory()) throw Error("Expected a backup folder.");
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      const file = path.join(root, entry.name);
      const name = prefix + "/" + entry.name;
      if (entry.isDirectory() && depth > 0) await tree(file, name, depth - 1, ext);
      else if (entry.isFile() && ext.test(entry.name)) await add(name, file);
    }
  }
  await add("interface.json", Buffer.from(JSON.stringify(preferences ?? {})));
  for (const name of configs) await add(name, path.join(AGENT_DIR, name));
  await add("web-control.json", CONTROL_PATH);
  const custom = customSessionDir();
  await tree(custom || SESSIONS_DIR, "sessions", custom ? 0 : 1, /\.jsonl$/);
  await tree(path.join(AGENT_DIR, "prompts"), "prompts", 5, /\.md(?:\.disabled)?$/i);
  await tree(path.join(AGENT_DIR, "skills"), "skills", 5, /\.md$/i);
  for (const name of databases) {
    const file = path.join(AGENT_DIR, name);
    if (!(await inspect(file))?.isFile()) continue;
    const temporary = path.join(stage, ".sqlite-copy");
    const db = new DatabaseSync(file, { readOnly: true });
    try { await backup(db, temporary); } finally { db.close(); }
    try { await add(name, temporary); } finally { await fs.rm(temporary, { force: true }); }
  }
  const cipher = createCipheriv("aes-256-gcm", key, nonce(0));
  const content = Buffer.concat([cipher.update(JSON.stringify(entries)), cipher.final()]);
  if (content.length > 32 * 1024 ** 2 - 48) throw Error("Too many long file names for one archive.");
  await fs.writeFile(path.join(stage, "manifest"), Buffer.concat([salt, cipher.getAuthTag(), content]), {mode:0o600,flag:"wx"});
  return entries.length;
}

async function recover(stage: string, name: string, password: string, preview = false) {
  if (typeof name !== "string" || !archiveName.test(name)) throw Error("Choose a backup.");
  const source = path.join(directory, name);
  if (!(await inspect(source))?.isDirectory()) throw Error("Expected a backup directory.");
  const file = path.join(source, "manifest");
  const stat = await inspect(file);
  if (!stat?.isFile() || stat.size < 49 || stat.size > 32 * 1024 ** 2) throw Error("Invalid backup manifest.");
  const manifest = await fs.readFile(file);
  const key = await keyFor(password, manifest.subarray(0,32));
  const decipher = createDecipheriv("aes-256-gcm", key, nonce(0));
  decipher.setAuthTag(manifest.subarray(32,48));
  const entries: Entry[] = JSON.parse(Buffer.concat([decipher.update(manifest.subarray(48)),decipher.final()]).toString("utf8"));
  if (!Array.isArray(entries) || entries.length > 50000) throw Error("Invalid index.");
  let total = 0;
  for (const [index, entry] of entries.entries()) {
    const destination = path.join(stage, safeName(entry.name));
    const input = path.join(source,String(index + 1));
    const info = await inspect(input);
    if (!info?.isFile() || info.size !== entry.size || (total += info.size) > sizeLimit) throw Error("Incomplete backup.");
    if (preview) continue;
    await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    const data = createDecipheriv("aes-256-gcm", key, nonce(index + 1));
    data.setAuthTag(Buffer.from(entry.tag,"base64"));
    await pipeline(createReadStream(input), data, createWriteStream(destination, { flags:"wx",mode:0o600 }));
  }
  return entries;
}

type Plan = { id: string; hours: number; next: number; password: string; preferences: unknown; error?: string };
let schedule: Plan | undefined;
export async function runScheduledBackup() {
  const job = schedule;
  if (!job || active || Date.now() < job.next) return;
  try {
    await backupAction({ action: "create", password: job.password, preferences: job.preferences });
    job.next = Date.now() + job.hours * 3600000;
    job.error = undefined;
  } catch {
    job.next = Date.now() + 15 * 60000;
    job.error = "Backup failed. Check free space and file access. Retrying in 15 minutes.";
  }
}

// Exclusive copies preserve files created between preview and restoration.
async function restoreFiles(entries: Entry[], stage: string, groups?: string[]) {
  const custom = customSessionDir();
  const counts: Record<string, number> = {};
  let skipped = 0, count = 0, failed = 0, foreignLayoutSessions = 0;
  let preferences: unknown;
  for (const { name, size } of entries) {
    const parts = name.split("/");
    let root = AGENT_DIR;
    let group: string;
    if (parts[0] === "sessions" && (parts.length === 2 || parts.length === 3) && name.endsWith(".jsonl")) {
      // The archive may have used a different session layout. Keep these
      // files extractable without guessing their destination or flattening
      // project directories into potentially colliding session names.
      if (parts.length !== (custom ? 2 : 3)) {
        foreignLayoutSessions++;
        continue;
      }
      group = "sessions"; root = custom || SESSIONS_DIR; parts.shift();
    } else if (parts.length >= 2 && parts.length <= 7 &&
      (parts[0] === "prompts" && /\.md(?:\.disabled)?$/i.test(name) || parts[0] === "skills" && /\.md$/i.test(name))) {
      group = parts[0];
    } else if (configs.includes(name) || (name === "web-control.json" && CONTROL_PATH === path.join(root,name))) {
      group = "settings";
    } else if (name === "interface.json" && size <= 8 * 1024 ** 2) {
      counts.interface = 1;
      if (groups?.includes("interface")) preferences = JSON.parse(await fs.readFile(path.join(stage,name), "utf8"));
      continue;
    } else { skipped++; continue; }
    if (groups && !groups.includes(group)) continue;
    try {
      let parent = root;
      for (const dir of ["", ...parts.slice(0,-1)]) {
        parent = path.join(parent, dir);
        if (groups) await fs.mkdir(parent, { mode: 0o700 }).catch(e => { if (e.code !== "EEXIST") throw e; });
        const info = await inspect(parent);
        if (info && !info.isDirectory()) throw Error("Invalid destination.");
      }
      const target = path.join(root,...parts);
      if (await inspect(target)) { skipped++; continue; }
      if (groups) {
        // Publish only a complete file, even if shutdown interrupts the copy.
        const temp = path.join(parent, ".restore-" + randomBytes(16).toString("hex"));
        await fs.copyFile(path.join(stage, name), temp, constants.COPYFILE_EXCL);
        try {
          await fs.chmod(temp, 0o600);
          try { await fs.link(temp, target); }
          catch (error: any) {
            if (!["EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"].includes(error.code)) throw error;
            await fs.copyFile(temp, target, constants.COPYFILE_EXCL);
          }
        } finally { await fs.unlink(temp).catch(() => {}); }
      }
      counts[group] = (counts[group] || 0) + 1;
      count++;
    } catch { failed++; }
  }
  return { counts, skipped, count, failed, foreignLayoutSessions, preferences };
}

export async function backupAction(body: any) {
  if (body.action === "preferences") {
    if (!schedule || schedule.id !== body.scheduleId) return { updated: false };
    if (!body.preferences || typeof body.preferences !== "object" || Array.isArray(body.preferences))
      throw Error("Invalid preference snapshot.");
    schedule.preferences = body.preferences;
    return { updated: true };
  }
  if (active) throw Error("Another backup operation is running.");
  if (body.action === "stop") { schedule = undefined; return { stopped: true }; }
  if (!["create","recover","preview","restore"].includes(body.action) || typeof body.password !== "string" ||
    body.password.length < 12 || body.password.length > 512) throw Error("Use a passphrase of 12 to 512 characters.");
  if (body.action === "restore" && (!Array.isArray(body.groups) || !body.groups.length)) throw Error("Choose data to restore.");
  if (body.hours && ![1,24,168].includes(body.hours)) throw Error("Choose a backup frequency.");
  active = true;
  try {
    await fs.mkdir(directory, { recursive:true, mode:0o700 });
    if (!(await inspect(directory))?.isDirectory()) throw Error("Backup folder must be a local directory.");
    const stage = await fs.mkdtemp(path.join(directory, ".partial-"));
    const creating = body.action === "create";
    try {
      const entries = creating ? [] : await recover(stage, body.name, body.password, body.action === "preview");
      if (body.action === "preview" || body.action === "restore") {
        const result = await restoreFiles(entries, stage, body.action === "restore" ? body.groups : undefined);
        await fs.rm(stage, { recursive:true, force:true });
        return result;
      }
      const count = creating ? await create(stage,body.password,body.preferences) : entries.length;
      const destination = path.join(directory, (creating ? "snapshot-" : "recovered-") + Date.now() + "-" + randomBytes(6).toString("hex"));
      await fs.rename(stage,destination);
      if (creating && body.hours) schedule = { id: randomBytes(16).toString("hex"), hours: body.hours, password: body.password,
        preferences: body.preferences, next: Date.now() + body.hours * 3600000 };
      return { destination, count, scheduleId: creating && body.hours ? schedule?.id : undefined };
    } catch (error) {
      // Only remove this operation's private, freshly generated staging directory.
      if (path.dirname(stage) === directory && path.basename(stage).startsWith(".partial-"))
        await fs.rm(stage, { recursive:true, force:true }).catch(() => {});
      if (!creating) throw Error("Recovery failed. Check the passphrase, archive contents and available disk space.");
      throw error;
    }
  } finally { active = false; }
}
