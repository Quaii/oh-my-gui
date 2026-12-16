import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";

// Tokens are only meaningful inside this backend instance. A restart forces
// open editors to reload, without exposing fingerprints of private config.
const processKey = randomBytes(32);
export function opaqueVersion(identity: string, bytes: Buffer | string | null) {
  const marker = bytes === null ? "missing" : "present";
  const mac = createHmac("sha256", processKey).update(JSON.stringify([identity, marker]));
  if (bytes !== null) mac.update(bytes);
  return mac.digest("hex");
}

export class ConfigConflict extends Error {
  constructor(message = "This configuration changed. Copy your draft before reopening it.") { super(message); }
}

export async function observedBytes(file: string) {
  try { return await fs.readFile(file); }
  catch (error: any) { if (error.code === "ENOENT") return null; throw error; }
}

function sameBytes(a: Buffer | null, b: Buffer | null) {
  return a === null || b === null ? a === b : a.equals(b);
}

/** Write against observed bytes; callers serialize concurrent app operations. */
export async function replaceObservedFile(file: string, before: Buffer | null, text: string, { privateFile = false } = {}) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + "." + randomUUID() + ".tmp";
  const backup = temp + ".bak";
  try {
    const verify = async () => {
      if (!sameBytes(await observedBytes(file), before)) throw new ConfigConflict();
    };
    await verify();
    const mode = privateFile || before === null ? 0o600 : (await fs.stat(file)).mode & 0o777;
    await fs.writeFile(temp, text, { flag: "wx", mode, encoding: "utf8" });
    if (before === null) {
      try { await fs.link(temp, file); }
      catch (error: any) {
        if (error.code === "EEXIST") throw new ConfigConflict();
        if (!["ENOTSUP", "EOPNOTSUPP", "EPERM", "EXDEV"].includes(error.code)) throw error;
        // Some mounted folders cannot hard-link. Keep creation exclusive there too.
        await fs.copyFile(temp, file, constants.COPYFILE_EXCL).catch(error => {
          if (error.code === "EEXIST") throw new ConfigConflict();
          throw error;
        });
      }
    } else {
      await fs.writeFile(backup, before, { flag: "wx", mode });
      await verify();
      await fs.rename(backup, file + ".bak");
      await verify();
      await fs.rename(temp, file);
    }
  } finally {
    await Promise.all([temp, backup].map(file => fs.unlink(file).catch(() => {})));
  }
}
