import {gitLoginActivity} from "./github-activity.ts";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { AGENT_DIR } from "./sessions.ts";

export function runCommand(bin: string, args: string[], cwd?: string, timeout = 60_000): Promise<string> {
  return new Promise((resolve, reject) => execFile(bin, args, { cwd, windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => error ? reject(new Error(String(stderr || error.message))) : resolve(String(stdout))));
}

export async function contextFiles(cwd: string) {
  const roots = [{ scope: "project", root: path.resolve(cwd) }, { scope: "user", root: AGENT_DIR }];
  const files: { id: string; scope: string; name: string; path: string; exists: boolean; template:boolean; enabled:boolean; memory?:boolean }[] = [];
  for (const { scope, root } of roots) {
    const entries = await fs.readdir(root).catch(() => [] as string[]);
    const names = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"].filter(name => entries.includes(name) || (name === "AGENTS.md" && !entries.includes("AGENTS.MD")) || (name === "CLAUDE.md" && !entries.includes("CLAUDE.MD")) || (name === "AGENTS.override.md" && scope === "user"));
    let hasInstructions = false;
    const promptDir = path.join(root, scope === "project" ? ".pi/prompts" : "prompts");
    const prompts = await fs.readdir(promptDir, { withFileTypes: true }).catch(() => []);
    for (const prompt of prompts) if (prompt.isFile() && /\.md(?:\.disabled)?$/.test(prompt.name)) names.push(path.relative(root, path.join(promptDir, prompt.name)));
    for (const name of names) {
      const file = path.join(root, name);
      const stat = await fs.lstat(file).catch(() => null);
      // Editing a symlink could write outside the selected project/user context roots.
      const instructions = path.dirname(name) === ".";
      const memory = instructions && !hasInstructions && !!stat?.isFile();
      if (instructions && (stat?.isFile() || stat?.isSymbolicLink())) hasInstructions = true;
      if (stat?.isSymbolicLink()) continue;
      files.push({ memory, id: Buffer.from(`${scope}:${name}`).toString("base64url"), scope, name:name.replace(/\.disabled$/,""), template:path.dirname(name)!==".", enabled:!name.endsWith(".disabled"), path: file, exists: !!stat?.isFile() });
    }
    if (!hasInstructions) {
      const target = files.find(f => f.scope === scope && f.name === "AGENTS.md");
      if (target) target.memory = true;
    }
  }
  return files;
}
// Roles are regular Pi prompt templates; the CLI sees the same slash commands.
export async function createRole(cwd:string, scope:string, name:string, persona:string) {
  if (!["user","project"].includes(scope) || !/^[a-z][a-z0-9-]{0,39}$/.test(name) ||
      !persona.trim() || persona.length>12000) throw Error("Enter a role name and instructions.");
  const root=await fs.realpath(scope==="user"?AGENT_DIR:cwd);
  let dir=root;
  for(const segment of scope==="project"?[".pi","prompts"]:["prompts"]) {
    dir=path.join(dir,segment);
    await fs.mkdir(dir).catch(e=>{if(e.code!=="EEXIST")throw e;});
    if(!(await fs.lstat(dir)).isDirectory() || await fs.realpath(dir)!==dir) throw Error("Choose a local prompts directory without links.");
  }
  const file=path.join(dir,"role-"+name+".md");
  if(await fs.lstat(file+".disabled").catch(()=>null)) throw Error("This role already exists. Enable it instead.");
  await fs.writeFile(file, persona.trim()+"\n\n$ARGUMENTS\n", {flag:"wx",mode:0o600}).catch(e=>{
    if(e.code==="EEXIST") throw Error("A role with that name already exists.");
    throw e;
  });
  const files=await contextFiles(cwd);
  return {files, id:files.find(f=>path.resolve(f.path)===file)?.id};
}

export class ContextFileConflict extends Error {
  constructor() { super("This context file changed. Copy your draft before reopening the file."); }
}

const contextWrites = new Map<string, Promise<unknown>>();
async function readContextFile(file: string) {
  try {
    const bytes = await fs.readFile(file);
    return { bytes, text: bytes.toString("utf8"), version: createHash("sha256").update(bytes).digest("hex") };
  } catch (error: any) {
    if (error.code !== "ENOENT") throw error;
    return { bytes: null, text: "", version: "missing" };
  }
}

export async function contextFile(cwd: string, id: string, text?: string, enabled?: boolean, expectedVersion?: string) {
  const file = (await contextFiles(cwd)).find(entry => entry.id === id);
  if (!file) throw new Error("Choose a listed context file");
  const realRoot = await fs.realpath(file.scope === "project" ? cwd : AGENT_DIR);
  const parent = await fs.realpath(path.dirname(file.path)).catch(() => path.dirname(file.path));
  const relative = path.relative(realRoot, parent);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Context file is outside the selected root");
  const target = path.join(parent, path.basename(file.path));
  if (text === undefined && enabled === undefined) {
    const { bytes, ...content } = await readContextFile(target);
    return { ...file, ...content, exists: bytes !== null };
  }
  // Serialize edits and enable/disable operations on the same logical template.
  const key = target.replace(/\.md\.disabled$/, ".md");
  const work = (contextWrites.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const current = (await contextFiles(cwd)).find(entry => entry.id === id);
    if (!current) throw new ContextFileConflict();
    if (enabled !== undefined) {
      if(!current.template || !current.exists || typeof enabled!=="boolean") throw Error("Choose a local prompt template.");
      if(current.enabled!==enabled){
        // Share the source path lock with Explorer and Pi so no successful
        // content save can be overtaken by the unlink. The other name is
        // reserved exclusively by link(), never overwritten.
        return withFileMutationQueue(target, async () => {
          const latest = (await contextFiles(cwd)).find(entry => entry.id === id);
          if (!latest?.template || !latest.exists || latest.enabled !== current.enabled ||
              path.basename(latest.path) !== path.basename(target) ||
              await fs.realpath(path.dirname(latest.path)) !== parent) throw new ContextFileConflict();
          const destination = enabled ? target.slice(0, -".disabled".length) : target + ".disabled";
          const listedDestination = enabled ? latest.path.slice(0, -".disabled".length) : latest.path + ".disabled";
          await fs.link(target,destination).catch(error=>{
            if(error.code==="EEXIST")throw Error("A template with that name already exists.");
            throw error;
          });
          await fs.unlink(target);
          const updated=(await contextFiles(cwd)).find(entry=>entry.path===listedDestination);
          if(!updated)throw Error("Refresh the prompt list.");
          return updated;
        });
      }
      return current;
    }

    if (text === undefined || Buffer.byteLength(text) > 512_000) throw Error("Context file is too large");
    // Context Settings and the file editor can both address AGENTS.md.
    // Share Pi's file mutation queue across the complete content check/write.
    return withFileMutationQueue(target, async () => {
      const before = await readContextFile(target);
      if (before.version !== expectedVersion) throw new ContextFileConflict();
      const temporary = path.join(parent, "." + path.basename(target) + "." + randomUUID() + ".tmp");
      const backup = temporary + ".bak";
      try {
        const mode = before.bytes !== null ? (await fs.stat(target)).mode & 0o777 : 0o600;
        await fs.writeFile(temporary, text, { flag: "wx", mode, encoding: "utf8" });
        if (before.bytes !== null) {
          await fs.writeFile(backup, before.bytes, { flag: "wx", mode });
          if ((await readContextFile(target)).version !== expectedVersion) throw new ContextFileConflict();
          await fs.rename(backup, target + ".bak");
          if ((await readContextFile(target)).version !== expectedVersion) throw new ContextFileConflict();
          await fs.rename(temporary, target);
        } else {
          await fs.link(temporary, target).catch(error => {
            if (error.code === "EEXIST") throw new ContextFileConflict();
            throw error;
          });
        }
      } finally {
        await Promise.all([temporary, backup].map(file => fs.unlink(file).catch(() => {})));
      }
      return { ...current, exists: true, text, version: createHash("sha256").update(text).digest("hex") };
    });
  });
  contextWrites.set(key, work);
  try { return await work; }
  finally { if (contextWrites.get(key) === work) contextWrites.delete(key); }
}

export async function projectActivity(cwd: string) {
  let remote = "";
  let branch = "";
  try { [remote, branch] = await Promise.all([runCommand("git", ["remote", "get-url", "origin"], cwd), runCommand("git", ["branch", "--show-current"], cwd)]); }
  catch { return { repository: null, authenticated: false, issues: [], contributors: [], reason: "This folder is not a Git repository with an origin remote." }; }
  const match = remote.trim().match(/(?:github\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (!match) return { repository: null, branch: branch.trim(), authenticated: false, issues: [], contributors: [], reason: "This project does not use a GitHub origin." };
  const repository = `${match[1]}/${match[2]}`;
  try {
    const [repo, issues, contributors] = await Promise.all([runCommand("gh", ["api", `repos/${repository}`], cwd, 20_000), runCommand("gh", ["api", `repos/${repository}/issues?state=open&per_page=8`], cwd, 20_000), runCommand("gh", ["api", `repos/${repository}/contributors?per_page=100`], cwd, 20_000)]);
    const owner=JSON.parse(repo).owner;
    return { repository, branch: branch.trim(), owner:{login:owner.login,avatar_url:owner.avatar_url,url:owner.html_url}, authenticated: true, issues: JSON.parse(issues).map((i: any) => ({ id: i.id, number: i.number, title: i.title, url: i.html_url, pullRequest: !!i.pull_request })), contributors: JSON.parse(contributors).map((c: any) => ({ login: c.login, avatar_url: c.avatar_url, url: c.html_url, contributions: c.contributions })) };
  } catch {try{return await gitLoginActivity(repository,branch.trim(),cwd);}catch{return { repository, branch: branch.trim(), authenticated: false, issues: [], contributors: [], reason: "Sign in with Git or GitHub CLI to show verified repository activity." };}}
}
