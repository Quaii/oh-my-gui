import { execFile } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import lockfile from "proper-lockfile";
import path from "node:path";
import type { Credential } from "@earendil-works/pi-ai";
import type { ProviderAccount, ProviderStatus } from "../../shared/provider-login.ts";
import { AGENT_DIR } from "./sessions.ts";

const authFile = path.join(AGENT_DIR, "auth.json");
const accountsFile = path.join(AGENT_DIR, "gui-provider-accounts.json");
const nonce = randomBytes(32);
type Saved = { id: string; name: string; credential: Credential };
type Group = { active?: { name: string; fingerprint: string }; saved: Saved[] };
type Archive = Record<string, Group>;
type Auth = Record<string, Credential>;
export class AccountConflict extends Error {}

async function read<T>(file: string): Promise<T> {
  const raw = await fs.readFile(file, "utf8").catch(error => {
    if (error.code === "ENOENT") return "{}";
    throw error;
  });
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch { /* Parse diagnostics can contain credential fragments. */ }
  throw Error("Repair " + path.basename(file) + " before managing accounts.");
}

async function write(file: string, data: object) {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await fs.rename(tmp, file);
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}

// Pi still owns auth.json. Protect only the GUI's private, inactive profiles.
// No credential bytes in command arguments, environment variables or diagnostics.
function dpapi(operation: "Protect" | "Unprotect", bytes: Buffer): Promise<Buffer> {
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())",
    "$result=[Security.Cryptography.ProtectedData]::" + operation + "($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Out.Write([Convert]::ToBase64String($result))",
  ].join(";");
  const exe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error("Windows could not access saved accounts. Use the original Windows account and check Windows PowerShell availability."));
    const child = execFile(exe, ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024 }, (err, output) => {
        if (err || !output || !/^[a-zA-Z0-9+/]+=*$/.test(output)) return fail();
        resolve(Buffer.from(output, "base64"));
      });
    child.stdin?.on("error", fail);
    child.stdin?.end(bytes.toString("base64"));
  });
}

async function saveArchive(data: Archive) {
  if (process.platform !== "win32" || !Object.values(data).some(group => group.saved.length))
    return write(accountsFile, data);
  const bytes = await dpapi("Protect", Buffer.from(JSON.stringify(data)));
  await write(accountsFile, { format: "dpapi-v1", payload: bytes.toString("base64") });
}

async function loadArchive(migrate = false): Promise<Archive> {
  const data = await read<Record<string, unknown>>(accountsFile);
  if (typeof data.format === "string") {
    if (data.format !== "dpapi-v1" || typeof data.payload !== "string" || process.platform !== "win32")
      throw Error("Open saved accounts on their original Windows profile.");
    const bytes = await dpapi("Unprotect", Buffer.from(data.payload, "base64"));
    try { return JSON.parse(bytes.toString("utf8")); }
    catch { throw Error("Unable to read the protected account archive."); }
  }
  const archive = data as Archive;
  if (migrate && process.platform === "win32" && Object.values(archive).some(group => group.saved?.length)) {
    // Re-read inside the same lock used for account switches, avoiding stale rewrites.
    await editProviderAuth("migration", async () => saveArchive(await loadArchive()));
    return loadArchive();
  }
  return archive;
}

// OAuth tokens rotate. Prefer a stable provider identity when one is available.
function fingerprint(credential: Credential) {
  const identity = credential.type === "oauth" && (credential.accountId || credential.email);
  return createHash("sha256").update(JSON.stringify(identity ? ["oauth", identity] : credential)).digest("hex");
}

function accounts(group: Group, current?: Credential): ProviderAccount[] {
  const rows: ProviderAccount[] = [];
  if (current) {
    const key = fingerprint(current);
    const id = createHmac("sha256", nonce).update(key).digest("hex");
    if (current.type !== "api_key" && current.type !== "oauth") throw Error("Check the credential format in auth.json.");
    const name = group.active?.fingerprint === key ? accountName(group.active.name) : "Default";
    rows.push({ id, name, type: current.type, active: true });
  }
  for (const { id, name, credential } of group.saved) {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) ||
      (credential?.type !== "api_key" && credential?.type !== "oauth"))
      throw Error("Check the saved account format in gui-provider-accounts.json.");
    if (current && fingerprint(current) === fingerprint(credential)) continue;
    rows.push({ id, name: accountName(name), type: credential.type, active: false });
  }
  return rows;
}

export async function withProviderAccounts(providers: ProviderStatus[]) {
  const [auth, archive] = await Promise.all([read<Auth>(authFile), loadArchive(true)]);
  return providers.map(provider => {
    const group = Object.hasOwn(archive, provider.id) ? archive[provider.id] : { saved: [] };
    const current = Object.hasOwn(auth, provider.id) ? auth[provider.id] : undefined;
    return { ...provider, accounts: accounts(group, current), protectedArchive: process.platform === "win32" };
  });
}

export function accountName(input: unknown) {
  const name = typeof input === "string" ? input.trim() : "";
  if (!name || name.length > 64 || /[\x00-\x1f\x7f]/.test(name)) throw Error("Enter an account name of up to 64 characters.");
  return name;
}

export async function editProviderAuth(provider: string, edit: (auth: Auth, file: string) => Promise<void>) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(provider) || Object.hasOwn(Object.prototype, provider))
    throw Error("Choose a valid provider.");
  await fs.mkdir(AGENT_DIR, { recursive: true, mode: 0o700 });
  await fs.writeFile(authFile, "{}", { mode: 0o600, flag: "wx" }).catch(error => {
    if (error.code !== "EEXIST") throw error;
  });
  const file = await fs.realpath(authFile);
  // Share Pi's lock so a CLI refresh cannot race the credential swap.
  const release = await lockfile.lock(file, { stale: 30_000, retries: 5 });
  try {
    await edit(await read<Auth>(file), file);
  } finally {
    await release();
  }
}

type Change = { action: "add"; name: string; credential: Credential }
  | { action: "activate" | "rename" | "forget"; id: string; name?: string };

export async function changeAccount(provider: string, expected: string, change: Change, signal?: AbortSignal) {
  await editProviderAuth(provider, async (auth, file) => {
    const archive = await loadArchive();
    const group = archive[provider] ??= { saved: [] };
    const current = auth[provider];
    const rows = accounts(group, current);
    const active = rows.find(row => row.active);
    const selected = change.action === "add" ? undefined : rows.find(row => row.id === change.id);
    if ((active?.id ?? "") !== expected || (change.action !== "add" && !selected))
      throw new AccountConflict("Accounts changed. Refresh providers and try again.");
    if (current) group.saved = group.saved.filter(item => fingerprint(item.credential) !== fingerprint(current));
    const target = group.saved.find(item => item.id === selected?.id);
    const name = change.action === "rename" || change.action === "add" ? accountName(change.name) : selected!.name;
    if ((change.action === "add" || change.action === "rename") &&
        rows.some(row => row.id !== selected?.id && row.name.toLowerCase() === name.toLowerCase()))
      throw new AccountConflict("Choose a different account name for this provider.");
    signal?.throwIfAborted();
    if (change.action === "rename") {
      if (target) target.name = name;
      else group.active = { name, fingerprint: fingerprint(current) };
      return saveArchive(archive);
    }
    if (change.action === "forget") {
      if (!target) throw Error("Sign out to remove the active connection.");
      group.saved = group.saved.filter(item => item !== target);
      return saveArchive(archive);
    }
    const next = change.action === "add" ? change.credential : target?.credential;
    if (!next || (change.action === "add" && [current, ...group.saved.map(item => item.credential)]
        .some(item => item && fingerprint(item) === fingerprint(next))))
      throw new AccountConflict("This account is already saved.");
    // Keep both credentials recoverable until Pi's active file is replaced.
    if (current && active) group.saved.push({ id: randomUUID(), name: active.name, credential: current });
    group.active = { name, fingerprint: fingerprint(next) };
    await saveArchive(archive);
    auth[provider] = next;
    await write(file, auth);
    if (target) {
      group.saved = group.saved.filter(item => item !== target);
      await saveArchive(archive);
    }
  });
}
