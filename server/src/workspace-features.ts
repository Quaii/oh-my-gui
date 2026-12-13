import {gitLoginActivity} from "./github-activity.ts";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { AGENT_DIR } from "./sessions.ts";

export function runCommand(bin: string, args: string[], cwd?: string, timeout = 60_000): Promise<string> {
  return new Promise((resolve, reject) => execFile(bin, args, { cwd, windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => error ? reject(new Error(String(stderr || error.message))) : resolve(String(stdout))));
}

export async function contextFiles(cwd: string) {
  const roots = [{ scope: "project", root: path.resolve(cwd) }, { scope: "user", root: AGENT_DIR }];
  const files: { id: string; scope: string; name: string; path: string; exists: boolean; template:boolean; enabled:boolean }[] = [];
  for (const { scope, root } of roots) {
    const names = ["AGENTS.md", "CLAUDE.md", ...(scope === "user" ? ["AGENTS.override.md"] : [])];
    const promptDir = path.join(root, scope === "project" ? ".pi/prompts" : "prompts");
    const prompts = await fs.readdir(promptDir, { withFileTypes: true }).catch(() => []);
    for (const prompt of prompts) if (prompt.isFile() && /\.md(?:\.disabled)?$/.test(prompt.name)) names.push(path.relative(root, path.join(promptDir, prompt.name)));
    for (const name of names) {
      const file = path.join(root, name);
      const stat = await fs.lstat(file).catch(() => null);
      // Editing a symlink could write outside the selected project/user context roots.
      if (stat?.isSymbolicLink()) continue;
      files.push({ id: Buffer.from(`${scope}:${name}`).toString("base64url"), scope, name:name.replace(/\.disabled$/,""), template:path.dirname(name)!==".", enabled:!name.endsWith(".disabled"), path: file, exists: !!stat?.isFile() });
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

export async function contextFile(cwd: string, id: string, text?: string, enabled?: boolean) {
  const file = (await contextFiles(cwd)).find(entry => entry.id === id);
  if (!file) throw new Error("Choose a listed context file");
  const realRoot = await fs.realpath(file.scope === "project" ? cwd : AGENT_DIR);
  const parent = await fs.realpath(path.dirname(file.path)).catch(() => path.dirname(file.path));
  const relative = path.relative(realRoot, parent);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Context file is outside the selected root");
  if (enabled !== undefined) {
    if(!file.template || !file.exists || typeof enabled!=="boolean") throw Error("Choose a local prompt template.");
    if(file.enabled!==enabled){
      const target=enabled?file.path.slice(0,-".disabled".length):file.path+".disabled";
      // Link first so a different template at the destination can never be overwritten.
      await fs.link(file.path,target).catch(error=>{
        if(error.code==="EEXIST")throw Error("A template with that name already exists.");
        throw error;
      });
      await fs.unlink(file.path);
      const updated=(await contextFiles(cwd)).find(entry=>entry.path===target);
      if(!updated)throw Error("Refresh the prompt list.");
      return updated;
    }
    return file;
  }
  if (text !== undefined) {
    if (Buffer.byteLength(text) > 512_000) throw new Error("Context file is too large");
    await fs.mkdir(path.dirname(file.path), { recursive: true });
    await fs.copyFile(file.path, file.path + ".bak").catch(() => {});
    await fs.writeFile(file.path + ".tmp", text, "utf8");
    await fs.rename(file.path + ".tmp", file.path);
  }
  const content = await fs.readFile(file.path, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; });
  return { ...file, exists: text !== undefined || file.exists, text: content };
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
