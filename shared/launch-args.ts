import { trustLaunchOverride } from "./permissions.ts";
/** Parse an argv list, never a shell program. Backslashes in Windows paths stay literal. */
export function parseLaunchArgs(text: string): string[] {
  const args: string[] = [];
  let word = "",
    quote = "",
    started = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (
      char === "\\" &&
      quote !== "'" &&
      i + 1 < text.length &&
      (text[i + 1] === quote ||
        (quote === '"' && text[i + 1] === "\\") ||
        (!quote && /[\s"']/.test(text[i + 1])))
    ) {
      word += text[++i];
      started = true;
    } else if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(word);
      word = "";
      started = false;
    } else {
      word += char;
      started = true;
    }
  }
  if (quote) throw new Error("Close the quoted launch argument before saving.");
  if (started) args.push(word);
  return args;
}

export function formatLaunchArgs(args: string[]) {
  return args
    .map((arg) =>
      !arg || /[\s"']/.test(arg) || arg.endsWith("\\")
        ? '"' + arg.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"'
        : arg,
    )
    .join(" ");
}

export function validateGuiLaunchArgs(args: string[]) {
  if (
    !Array.isArray(args) ||
    args.some((arg) => typeof arg !== "string" || arg.includes("\0"))
  )
    throw new Error("Launch flags must be text arguments.");
  const incompatible = new Set([
    "--mode",
    "--cwd",
    "--print",
    "-p",
    "--export",
    "--help",
    "-h",
    "--version",
    "--continue",
    "-c",
    "--resume",
    "-r",
    "--session",
    "--session-id",
    "--session-dir",
    "--fork",
    "--agent-dir",
  ]);
  for (const arg of args) {
    const flag = arg.split("=")[0];
    if (incompatible.has(flag))
      throw new Error(
        `${flag} needs a native CLI workflow or the session controls; it cannot override the GUI bridge.`,
      );
    if (flag === "--api-key")
      throw new Error(
        "Use provider settings for API keys. Launch flags are saved in browser storage.",
      );
  }
  parseSdkLaunchArgs(args);
  return args;
}

export interface SdkLaunchOptions {
  noSession?: boolean;
  model?: string;
  provider?: string;
  thinking?: string;
  name?: string;
  tools?: string[];
  excludeTools?: string[];
  noTools?: boolean;
  noBuiltinTools?: boolean;
  noExtensions?: boolean;
  noSkills?: boolean;
  noPromptTemplates?: boolean;
  noThemes?: boolean;
  noContextFiles?: boolean;
  noMcp?: boolean;
  /** true = --approve, false = --no-approve, undefined = stored/default trust. */
  approve?: boolean;
  systemPrompt?: string;
  appendSystemPrompt?: string[];
  sessionDir?: string;
  offline?: boolean;
}

export const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const VALUE_FLAGS = new Map<string, string>([
  ["--model", "model"], ["--provider", "provider"], ["--thinking", "thinking"],
  ["--name", "name"], ["-n", "name"], ["--tools", "tools"], ["-t", "tools"],
  ["--exclude-tools", "excludeTools"], ["-xt", "excludeTools"],
  ["--system-prompt", "systemPrompt"], ["--session-dir", "sessionDir"],
]);
const BOOL_FLAGS = new Map<string, string>([
  ["--no-session", "noSession"], ["--no-tools", "noTools"], ["-nt", "noTools"],
  ["--no-builtin-tools", "noBuiltinTools"], ["-nbt", "noBuiltinTools"],
  ["--no-extensions", "noExtensions"], ["-ne", "noExtensions"],
  ["--no-skills", "noSkills"], ["-ns", "noSkills"],
  ["--no-prompt-templates", "noPromptTemplates"], ["-np", "noPromptTemplates"],
  ["--no-themes", "noThemes"], ["--no-context-files", "noContextFiles"], ["-nc", "noContextFiles"],
  ["--no-mcp", "noMcp"], ["--offline", "offline"],
]);

/** Parse the Pi launch flags the GUI bridge supports. Unknown flags fail explicitly. */
export function parseSdkLaunchArgs(args: string[]): SdkLaunchOptions {
  const options: SdkLaunchOptions = {};
  const append: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = arg.indexOf("=");
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const inlineValue = eq === -1 ? undefined : arg.slice(eq + 1);
    const takeValue = () => {
      if (inlineValue !== undefined) return inlineValue;
      const next = args[i + 1];
      const nextFlag = next?.split("=")[0];
      if (next === undefined || next.startsWith("--") || (nextFlag &&
          (VALUE_FLAGS.has(nextFlag) || BOOL_FLAGS.has(nextFlag) || trustLaunchOverride([next]) !== undefined))) {
        throw new Error(`${flag} requires a value`);
      }
      i++;
      return next;
    };
    const trust = trustLaunchOverride([arg]);
    if (trust !== undefined) { options.approve = trust; continue; }
    if (flag === "--append-system-prompt") {
      const value = takeValue();
      append.push(value);
      continue;
    }
    const valueKey = VALUE_FLAGS.get(flag);
    if (valueKey) {
      const value = takeValue();
      if (valueKey === "tools" || valueKey === "excludeTools") {
        (options[valueKey] ??= []).push(...value.split(",").map(part => part.trim()).filter(Boolean));
      } else {
        (options as any)[valueKey] = value;
      }
      continue;
    }
    const boolKey = BOOL_FLAGS.get(flag);
    if (boolKey) {
      if (inlineValue !== undefined) throw Error(`${flag} does not accept a value.`);
      (options as any)[boolKey] = true;
      continue;
    }
    throw new Error(`The SDK bridge does not support the launch flag ${flag}. Remove it from Launch flags.`);
  }
  if (append.length) options.appendSystemPrompt = append;
  if (options.thinking && !THINKING_LEVELS.has(options.thinking)) throw new Error(`Unknown thinking level: ${options.thinking}`);
  return options;
}

