import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Project } from "../../shared/control.ts";
import { workspacePath } from "../../shared/workspace.ts";
import { updateControl } from "./control.ts";

export async function checkMountedFolder(input: unknown) {
  const folder = typeof input === "string" ? input.trim() : "";
  const absolute = process.platform === "win32"
    ? /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/.?][^\\/]*[\\/][^\\/]+)/i.test(folder)
    : path.isAbsolute(folder);
  if (!absolute || /[\x00-\x1f]/.test(folder)) {
    throw new Error("Enter an absolute path to a mounted folder. Mount the share in your operating system first.");
  }
  const resolved = path.resolve(folder);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      fs.opendir(resolved).then(directory => directory.close()),
      new Promise<never>((_, reject) => {
        timer = setTimeout(reject, 8000);
      }),
    ]);
  } catch {
    throw new Error("Can’t open this folder. Check the mount and your access in the operating system, then try again.");
  } finally {
    clearTimeout(timer);
  }
  return { path: resolved };
}

export async function createProject(body: any) {
  if (body.mode === "mounted") {
    const { path: folder } = await checkMountedFolder(body.path);
    body = { mode: "existing", path: folder, name: path.basename(folder) || path.parse(folder).root.replace(/[/\\:]+/g, " ").trim() };
  }
  const existingPath = body.mode === "existing" && body.path ? path.resolve(String(body.path)) : null;
  const name = String(body.name || (existingPath ? path.basename(existingPath) : "")).trim();
  const invalid = existingPath && process.platform !== "win32" ? /[\x00-\x1f/]/ : /[<>:"/\\|?*\x00-\x1f]/;
  if (!name || name.length > 100 || invalid.test(name) || [".", ".."].includes(name)) throw new Error("Enter a valid project name");
  const folder = body.mode === "existing" ? path.resolve(String(body.path || "")) : path.resolve(String(body.parent || ""), name);
  if (!(body.mode === "existing" ? body.path : body.parent)) throw new Error("Choose a folder location");
  const project = { id: randomUUID(), name, path: folder, createdAt: new Date().toISOString() };
  let selected: Project = project;
  const config = await updateControl(async current => {
    const existing = current.projects.find(p => workspacePath(path.resolve(p.path)) === workspacePath(folder));
    if (existing && body.mode === "existing") { selected = existing; return; }
    if (existing) throw new Error("This folder is already a project");
    if (body.mode === "existing") {
      if (!(await fs.stat(folder)).isDirectory()) throw new Error("Choose an existing directory");
    } else {
      if (await fs.access(folder).then(() => true).catch(() => false))
        throw new Error("That folder already exists. Choose Open existing instead");
      await fs.mkdir(folder, { recursive: true });
    }
    return { ...current, projects: [...current.projects, project] };
  });
  return { project: selected, projects: config.projects };
}
