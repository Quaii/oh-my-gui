import { normalizeSkills } from "../../shared/skills.ts";
import { execFile, spawn } from "node:child_process";
import { statSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rmdir, stat } from "node:fs/promises";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { loadSkillsFromDir } from "@earendil-works/pi-coding-agent";

import { PI_BINARY, piArgs } from "./pi.ts";
import { AGENT_DIR } from "./sessions.ts";

export interface SkillInfo {
  name: string;
  description?: string;
  filePath?: string;
  baseDir?: string;
  source?: string;
  hide?: boolean;
}

const run = promisify(execFile);
const npmName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const npmVersion = /^[~^]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
let cache: { at: number; cwd: string; skills: SkillInfo[] } | null = null;
let generation = 0;
let mutation = Promise.resolve();

export function invalidateSkills(): void {
  cache = null;
  generation++;
}

export async function skillFolder(skills: SkillInfo[], name: string, filePath: string) {
  const skill = skills.find(row => row.name === name && row.filePath === filePath);
  if (!skill || !path.isAbsolute(filePath)) {
    throw Error("This skill location is no longer available. Rescan skills and try again.");
  }
  try {
    if ((await stat(filePath)).isFile()) return await realpath(path.dirname(filePath));
  } catch {
    // Discovery may still list a skill whose file was moved or deleted.
  }
  throw Error("The skill file could not be found. Rescan skills and try again.");
}

export async function openSkillFolder(name: string, filePath: string, cwd?: string) {
  const folder = await skillFolder(await listSkills(false, cwd), name, filePath);
  const windows = process.platform === "win32";
  const program = windows ? "explorer.exe" : process.platform === "darwin" ? "/usr/bin/open" : "xdg-open";
  await new Promise<void>((resolve, reject) => {
    const fail = () => reject(Error("Could not open the skill folder in the system file manager."));
    if (windows) {
      // Explorer hands off to the existing desktop process and may return a nonzero exit code.
      const child = spawn(program, [folder], { stdio: "ignore", windowsHide: true });
      child.once("error", fail);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    } else {
      execFile(program, [folder], { timeout: 10_000 }, error => error ? fail() : resolve());
    }
  });
}

/** Pi discovery roots: user skills, Agent Skills locations, project dirs through ancestors. */
function discoveryRoots(cwd: string): { dir: string; source: string }[] {
  const roots = [
    { dir: path.join(AGENT_DIR, "skills"), source: "user" },
    { dir: path.join(os.homedir(), ".agents", "skills"), source: "user" },
    { dir: path.join(cwd, ".pi", "skills"), source: "project" },
  ];
  let current = path.resolve(cwd);
  for (;;) {
    roots.push({ dir: path.join(current, ".agents", "skills"), source: "project" });
    if (existsDir(path.join(current, ".git"))) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return roots;
}

function existsDir(dir: string) {
  try { return statSync(dir).isDirectory(); } catch { return false; }
}

async function settingsSkillDirs(cwd: string): Promise<{ dir: string; source: string }[]> {
  const out: { dir: string; source: string }[] = [];
  const scopes = [
    { file: path.join(AGENT_DIR, "settings.json"), base: AGENT_DIR, source: "user" },
    { file: path.join(cwd, ".pi", "settings.json"), base: path.join(cwd, ".pi"), source: "project" },
  ];
  for (const { file, base, source } of scopes) {
    const data = await readFile(file, "utf8").then(text => JSON.parse(text)).catch(() => null);
    if (!Array.isArray(data?.skills)) continue;
    for (const entry of data.skills) {
      if (typeof entry !== "string" || entry.startsWith("!") || entry.includes("*")) continue;
      const resolved = path.isAbsolute(entry) ? entry : entry.startsWith("~") ? path.join(os.homedir(), entry.slice(1)) : path.resolve(base, entry);
      out.push({ dir: resolved, source });
    }
  }
  return out;
}

export async function listSkills(force = false, cwd = process.cwd()): Promise<SkillInfo[]> {
  if (!force && cache?.cwd === cwd && Date.now() - cache.at < 15_000) return cache.skills;
  const started = generation;
  const roots = [...discoveryRoots(cwd), ...(await settingsSkillDirs(cwd))];
  const seen = new Set<string>();
  const rows: any[] = [];
  for (const { dir, source } of roots) {
    if (!existsDir(dir)) continue;
    let result;
    try { result = loadSkillsFromDir({ dir, source }); } catch { continue; }
    for (const skill of result.skills) {
      if (seen.has(skill.name)) continue; // Pi keeps the first discovered skill on collisions.
      seen.add(skill.name);
      rows.push({
        name: skill.name,
        description: skill.description,
        filePath: skill.filePath,
        baseDir: skill.baseDir,
        source: skill.sourceInfo?.origin === "package" ? "package" : source,
        hide: skill.disableModelInvocation,
      });
    }
  }
  const skills = normalizeSkills({ skills: rows }) as SkillInfo[];
  if (started === generation) cache = { at: Date.now(), cwd, skills };
  return skills;
}

type SkillRemoval = { kind: "local"; directory: string; root: string };

function localRoots(cwd: string): string[] {
  return discoveryRoots(cwd).map(root => root.dir);
}

async function canonicalLocalSkill(removal: SkillRemoval, filePath: string) {
  const { directory, root } = removal;
  const canonical = await realpath(filePath);
  return !path.relative(filePath, canonical) && !path.relative(root, await realpath(root))
    && (await lstat(directory)).isDirectory() && (await lstat(filePath)).isFile();
}

function removalForSkill(skill: SkillInfo, roots: string[]): SkillRemoval | undefined {
  const file = skill.filePath;
  if (!file || !path.isAbsolute(file) || path.basename(file).toUpperCase() !== "SKILL.MD") return;
  if (skill.source === "package") return; // Package skills are managed through Settings → Packages.
  const directory = path.dirname(file);
  const root = roots.find(candidate => !path.relative(candidate, path.dirname(directory)));
  if (root) return { kind: "local", directory, root };
}

export async function listManageableSkills(project?: string, force = false) {
  const cwd = project ?? os.homedir();
  const roots = localRoots(cwd);
  const skills = await listSkills(force, cwd);
  return Promise.all(skills.map(async skill => {
    const removal = removalForSkill(skill, roots);
    const removable = removal && await canonicalLocalSkill(removal, skill.filePath!).catch(() => false);
    return { ...skill, removal: removable ? "local" : undefined };
  }));
}

/** Move the complete standalone directory out of discovery, preserving support files and a way to undo. */
export async function archiveLocalSkill(filePath: string, root: string) {
  const removal = removalForSkill({ name: "", filePath }, [root]);
  if (!removal || !(await canonicalLocalSkill(removal, filePath).catch(() => false))) {
    throw Error("This skill is no longer a standalone skill in the selected directory.");
  }
  const archive = path.join(path.dirname(root), "removed-skills");
  await mkdir(archive, { recursive: true });
  if (!(await lstat(archive)).isDirectory() || path.relative(archive, await realpath(archive))) {
    throw Error("The removed skills folder points to another location.");
  }
  const backup = await mkdtemp(path.join(archive, `${path.basename(removal.directory)}-`));
  const destination = path.join(backup, path.basename(removal.directory));
  try {
    await rename(removal.directory, destination);
  } catch (error) {
    await rmdir(backup).catch(() => {});
    throw error;
  }
  return destination;
}

function mutateSkill<T>(operation: () => Promise<T>) {
  const next = mutation.then(operation).finally(invalidateSkills);
  mutation = next.then(() => {}, () => {});
  return next;
}

/** Install a Pi package that provides skills (npm source). Scripts follow pi's own install policy. */
export function installSkill(spec: string, _allowScripts: boolean, project?: string) {
  const at = spec.lastIndexOf("@");
  const name = at > 0 ? spec.slice(0, at) : spec;
  const version = at > 0 ? spec.slice(at + 1) : undefined;
  if (!npmName.test(name) || spec.length > 180 || (version !== undefined && !npmVersion.test(version))) {
    throw Error("Enter an npm package such as name, @scope/name or @scope/name@1.0.0.");
  }
  const source = `npm:${spec}`;
  return mutateSkill(async () => {
    try {
      const { stdout } = await run(PI_BINARY, piArgs(["install", source, ...(project ? ["--local"] : [])]), {
        cwd: project ?? os.homedir(), timeout: 120_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
      });
      return stdout;
    } catch (error) {
      const failure = error as Error & { stderr?: string; killed?: boolean };
      throw Error(failure.killed ? "The package install timed out." : failure.stderr?.trim().slice(0, 2000) || failure.message);
    }
  });
}

export function removeSkill(name: string, filePath: string, project?: string) {
  return mutateSkill(async () => {
    const cwd = project ?? os.homedir();
    const skills = await listSkills(true, cwd);
    const selected = skills.find(skill => skill.name === name && skill.filePath === filePath);
    const removal = selected && removalForSkill(selected, localRoots(cwd));
    if (!removal) throw Error("This skill cannot be removed here. Package skills are managed in Settings → Packages; rescan local skills and check the source.");
    return { archivedPath: await archiveLocalSkill(filePath, removal.root) };
  });
}
