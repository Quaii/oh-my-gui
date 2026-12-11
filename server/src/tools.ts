import {
  createReadTool, createBashTool, createPowerShellTool, createEditTool,
  createWriteTool, createGrepTool, createFindTool, createLsTool,
} from "@earendil-works/pi-coding-agent";
import { DEFAULT_TOOLS } from "../../shared/permissions.ts";

export interface BuiltinTool {
  name: string;
  description: string;
  defaultEnabled: boolean;
}

let cache: { at: number; tools: BuiltinTool[] } | null = null;

/** Enumerate Pi's built-in tools from the SDK definitions (authoritative names/descriptions). */
export function builtinTools(cwd = process.cwd()): BuiltinTool[] {
  const defaults = new Set<string>(DEFAULT_TOOLS);
  const definitions = [
    createReadTool(cwd), createBashTool(cwd), createPowerShellTool(cwd), createEditTool(cwd),
    createWriteTool(cwd), createGrepTool(cwd), createFindTool(cwd), createLsTool(cwd),
  ];
  return definitions.map(tool => ({
    name: tool.name,
    description: String(tool.description ?? "").split("\n")[0],
    defaultEnabled: defaults.has(tool.name),
  }));
}

export async function listBuiltinTools(): Promise<BuiltinTool[]> {
  if (cache && Date.now() - cache.at < 60000) return cache.tools;
  const tools = builtinTools();
  cache = { at: Date.now(), tools };
  return tools;
}
