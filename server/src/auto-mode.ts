import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { SettingsManager } from "@earendil-works/pi-coding-agent";

// Match the entire invocation. No pipes, expansion, redirection or extra arguments.
const gitInspection = /^git (?:status(?: (?:--short|--branch|--porcelain|-s|-sb|-b)){0,2}|diff(?: --cached| --staged)? (?:--stat|--name-only|--name-status|--check|--shortstat)|branch --show-current|rev-parse (?:--show-toplevel|--abbrev-ref HEAD|HEAD|--short HEAD)|ls-files|log --oneline(?: -[1-9]\d?)?)$/;
const bashInspection = /^(?:pwd|ls(?: -[Aalh1]+)?(?: \.)?|git --version|(?:node|rg|bash) --version|uname(?: -[amrs])?)$/;
const powershellInspection = /^(?:pwd|ls|Get-Location|Get-ChildItem(?: -LiteralPath \.)?(?: -Name| -File| -Directory)?|(?:git|node|rg) --version)$/i;
const bashFile = /^(?:cat|wc -l|(?:head|tail)(?: -n [1-9]\d{0,2})?) (?:-- )?([a-zA-Z0-9_][a-zA-Z0-9_.\/-]*)$/;
const powershellFile = /^Get-Content (?:-LiteralPath )?([a-z0-9_][a-z0-9_.\\\/-]*)(?: -(?:First|Last|TotalCount|Tail) [1-9]\d{0,2})?$/i;
const sourceFile = /\.(?:txt|md|mdx|rst|css|scss|less|html?|[cm]?[jt]sx?|vue|svelte|py|rb|java|go|rs|c|cc|cpp|h|hpp|cs|kt|swift|dart|php|lua|sql|graphql)$/i;
const protectedName = /^(?:\.|node_modules$|vendor$|secrets?$|credentials?$|(?:agents|claude|gemini|skill)\.md$|(?:setup|conftest|sitecustomize|usercustomize)\.py$|build\.rs$)|(?:^|[._-])(?:config|credentials?|secrets?|tokens?|passwords?|private[-_]?key)(?:[._-]|$)/i;
const maxChange = 64 * 1024;

/** Explicit credential targets need review even when the tool only reads. */
export function sensitiveInspection(input: Record<string, unknown>) {
  if (typeof input.path !== "string") return false;
  const parts = input.path.replace(/^@/, "").split(/[\\/]/);
  return parts.some(part => /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.git-credentials|id_(?:rsa|ed25519)|(?:credentials|auth|secrets?|tokens?)\.json|.+\.(?:pem|pfx|p12|key))$/i.test(part));
}

function isSmallEdit(input: Record<string, unknown>, fileSize: number) {
  const edits = input.edits ?? [input];
  if (!Array.isArray(edits) || !edits.length || edits.length > 32) return false;
  let size = 0, removed = 0;
  for (const edit of edits) {
    if (typeof edit?.oldText !== "string" || !edit.oldText.trim() ||
        typeof edit.newText !== "string") return false;
    removed += Math.max(0, Buffer.byteLength(edit.oldText) - Buffer.byteLength(edit.newText));
    size += edit.oldText.length + edit.newText.length;
    if (size > maxChange || removed > fileSize / 4 || edit.oldText.length > 1024 && edit.newText.length < edit.oldText.length / 2) return false;
  }
  return true;
}

const outside = "This path is outside the current project. Allow access for this request?";
const uncertain = "Auto couldn’t verify that this path stays inside the project.";
const sensitive = "This path may contain credentials or private keys.";
const protectedFile = "This file may control project tools, startup behavior or permissions.";
const newDataFile = /\.(?:jsonl?|ndjson|csv|tsv|xml|ya?ml|toml|ini|log|svg|tex|adoc|mermaid|mmd|ipynb|diff|patch|proto|srt|vtt|properties)$/i;
const startupFile = /^(?:package\.json|deno\.json|tsconfig.*\.json|composer\.json|cargo\.toml|pyproject\.toml|makefile|gnumakefile|dockerfile|gemfile|rakefile|procfile|jenkinsfile|justfile|autorun\.inf|desktop\.ini)$/i;

type PathCheck = { reason: string } | { size: number };

// Use the active SDK session's directory, never the app process's working directory.
// Windows accepts both separators and can canonicalize casing in realpath().
async function projectPath(cwd: string, requested: string, action: "inspect" | "edit" | "create"): Promise<PathCheck> {
  const inspecting = action === "inspect";
  if (!requested || /^[@~]|^[/\\]{2}|[\x00-\x1f\u00a0\u2000-\u200a\u202f\u205f\u3000]/.test(requested) ||
      (process.platform === "win32" && /^[a-z]:(?![\\/])/i.test(requested))) return { reason: uncertain };
  if (sensitiveInspection({ path: requested })) return { reason: sensitive };
  const root = path.resolve(cwd);
  const relative = path.relative(root, path.resolve(root, requested));
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return { reason: outside };
  if (requested.split(/[\\/]/).includes("..") || path.relative(root, await realpath(root))) return { reason: uncertain };
  if (!inspecting && (root === path.parse(root).root || !path.relative(homedir(), root)))
    return { reason: "Open a project folder to allow automatic changes. This chat is in the home or drive root." };
  if (!relative) return inspecting ? { size: 0 } : { reason: uncertain };
  const parts = relative.split(path.sep);
  if (parts.some(part => /[:\\]|[. ]$|^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(part))) return { reason: uncertain };
  if (!inspecting) {
    const file = parts.at(-1)!;
    if (parts.some(part => protectedName.test(part)) || startupFile.test(file)) return { reason: protectedFile };
    const ordinaryData = action === "create" && (newDataFile.test(file) || !path.extname(file));
    if (!ordinaryData && !sourceFile.test(file)) return { reason: "This file type needs approval in Auto mode." };
  }
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!stat) return action === "create" ? { size: 0 } : { reason: uncertain };
    if (stat.isSymbolicLink() || path.relative(current, await realpath(current))) return { reason: uncertain };
    if (index === parts.length - 1) {
      if (inspecting) return { size: stat.size };
      if (action === "create") return { reason: "This file already exists. Writing would replace its contents." };
      if (stat.isFile() && stat.nlink === 1 && stat.size <= 2 * 1024 * 1024) return { size: stat.size };
    }
    if (!stat.isDirectory()) return { reason: uncertain };
  }
  return { reason: uncertain };
}

export async function inspectionReviewReason(cwd: string, args: Record<string, unknown>) {
  try {
    const targets = Array.isArray(args.paths)
      ? args.paths.map(item => typeof item === "string" ? item : item?.path)
      : [args.path ?? args.cwd ?? "."];
    for (const target of targets) {
      if (typeof target !== "string") return uncertain;
      const check = await projectPath(cwd, target || ".", "inspect");
      if ("reason" in check) return check.reason;
    }
  } catch {
    return uncertain;
  }
}

/** Return a review reason, or undefined for a recognized low-risk built-in call. */
export async function autoReviewReason(
  settings: SettingsManager, cwd: string, name: string, input: Record<string, unknown>,
): Promise<string | undefined> {
  try {
    if (!settings.isProjectTrusted()) return "This project is not trusted for automatic changes or commands.";
    if (name === "bash" || name === "powershell") {
      if (settings.getShellCommandPrefix() || settings.getShellPath()) {
        return "A custom shell or command prefix can change how this command runs.";
      }
      const command = input.command;
      if (typeof command !== "string" || !command || command.length > 1024 || /[^\x20-\x7e]/.test(command)) {
        return "Auto couldn’t verify this as a single inspection command.";
      }
      const line = command.trim().replace(/ +/g, " ");
      const ps = name === "powershell";
      if (gitInspection.test(line) || (ps ? powershellInspection : bashInspection).test(line)) return;
      const file = (ps ? powershellFile : bashFile).exec(line)?.[1];
      if (file && "size" in await projectPath(cwd, file, "edit")) return;
      return "Auto couldn’t verify this command as a read-only project check.";
    }
    if (typeof input.path === "string") {
      if (name === "write") {
        if (typeof input.content !== "string" || input.content.length > maxChange) return "This write exceeds the automatic change limit.";
        const check = await projectPath(cwd, input.path, "create");
        return "reason" in check ? check.reason : undefined;
      }
      if (name === "edit") {
        const check = await projectPath(cwd, input.path, "edit");
        if ("reason" in check) return check.reason;
        if (isSmallEdit(input, check.size)) return;
        return "This edit could remove substantial content or exceeds the automatic change limit.";
      }
    }
    return "Auto couldn't verify the effects of this tool.";
  } catch {
    return "Auto couldn’t verify the tool input or its target path.";
  }
}
