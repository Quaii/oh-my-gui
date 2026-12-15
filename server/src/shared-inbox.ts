import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const entry = /^omg-(\d{13})-[a-f0-9-]{36}\.json$/;
type Post = { id: string; author: string; text: string; replyTo?: string };

function parsePost(id: string, value: any): Post {
  if (typeof value?.author !== "string" || !value.author.trim() || value.author.length > 50 ||
      typeof value.text !== "string" || !value.text.trim() || Buffer.byteLength(value.text) > 65536 ||
      (value.replyTo !== undefined && (typeof value.replyTo !== "string" || !entry.test(value.replyTo))))
    throw Error("Enter a display name and a message up to 64 KiB.");
  return { id, author: value.author.trim(), text: value.text, replyTo: value.replyTo };
}

// The sync client owns transport. Each submission is an independent file so
// concurrent replies never overwrite a shared conversation document.
export async function sharedInbox(body: any) {
  if (typeof body.directory !== "string" || !path.isAbsolute(body.directory) ||
      !["read", "post"].includes(body.action)) throw Error("Choose an existing shared folder.");
  const root = await fs.realpath(body.directory);
  const dir = path.join(root, "Oh My GUI Inbox");
  if (body.action === "post") {
    const id = "omg-" + Date.now() + "-" + randomUUID() + ".json";
    const post = parsePost(id, body);
    await fs.mkdir(dir, {mode:0o700}).catch(e => { if (e.code !== "EEXIST") throw e; });
    if (!(await fs.lstat(dir)).isDirectory() || path.relative(dir,await fs.realpath(dir))) throw Error("Choose a regular folder.");
    await fs.writeFile(path.join(dir,id), JSON.stringify(post), { flag:"wx", mode:0o600 });
    return { id };
  }
  const stat = await fs.lstat(dir).catch(e => { if (e.code !== "ENOENT") throw e; });
  if (!stat) return { posts: [], total: 0 };
  if (!stat.isDirectory() || path.relative(dir,await fs.realpath(dir))) throw Error("Choose a regular folder.");
  const names = (await fs.readdir(dir)).filter(n => entry.test(n)).sort().reverse();
  const posts: Post[] = [];
  for (const id of names.slice(0,50)) {
    try {
      const file = path.join(dir,id);
      const info = await fs.lstat(file);
      if (!info.isFile() || info.nlink !== 1 || info.size > 400000) continue;
      const data = JSON.parse(await fs.readFile(file,"utf8"));
      if (data.id === id) posts.push(parsePost(id,data));
    } catch { /* Sync clients can expose partial files until the next refresh. */ }
  }
  return { posts, total:names.length };
}
