export type NativeFlag = {
  name: string;
  description: string;
  value: boolean;
  repeatable: boolean;
  required: boolean;
  choices: string[];
};
export type NativeHelp = {
  description: string;
  usage: string;
  arguments: {
    name: string;
    description: string;
    required: boolean;
    multiple: boolean;
    choices: string[];
  }[];
  flags: NativeFlag[];
  commands: { name: string; description: string }[];
  text: string;
};

/**
 * Pi publishes its command tree through plain-text help ("Usage:", "Commands:",
 * "Options…:" sections). Help text is parsed, never executed.
 */
export function parseNativeHelp(text: string): NativeHelp {
  text = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\r/g, "");
  const lines = text.split("\n");
  const isHeading = (line: string) => /^[A-Z][\w ,()'-]*:\s*$/.test(line) && !/^\s/.test(line);

  const usage: string[] = [];
  const commands: NativeHelp["commands"] = [];
  const flags: NativeFlag[] = [];
  const argTokens = new Map<string, { required: boolean; multiple: boolean }>();
  let section = "";
  let lastFlag: NativeFlag | null = null;
  let usageDone = false;
  let description = "";

  for (const line of lines) {
    if (isHeading(line)) {
      section = line.trim().replace(/:\s*$/, "");
      lastFlag = null;
      if (section === "Usage") usageDone = false;
      continue;
    }
    if (section === "Usage") {
      if (line.trim()) {
        usage.push(line.trim()); usageDone = true;
        for (const token of line.matchAll(/<([^>]+)>|\[([^\]]+)\]/g)) {
          const name = (token[1] ?? token[2]).replace(/^\.\.\.|\.\.\.$/g, "");
          if (!name || name.startsWith("-") || name === "options" || name === "@files" || /[|\s]/.test(name)) continue;
          if (!argTokens.has(name)) argTokens.set(name, { required: !!token[1], multiple: /\.\.\./.test(token[0]) });
        }
      }
      else if (usageDone) section = "";
      continue;
    }
    if (!description && line.trim() && !/^\s/.test(line) && !/^pi\b/.test(line)) {
      description = line.trim();
      continue;
    }
    if (!description && /^pi - (.+)$/.test(line)) {
      description = /^pi - (.+)$/.exec(line)![1];
      continue;
    }
    if (section === "Commands") {
      const match = /^\s+(?:pi\s+)?([a-z][a-z0-9-]*)((?:\s+(?:<[^>]+>|\[[^\]]+\]))*)\s{2,}(.+)$/.exec(line);
      if (match) {
        commands.push({ name: match[1], description: match[3] });
        for (const token of match[2].matchAll(/<([^>]+)>|\[([^\]]+)\]/g)) {
          const name = (token[1] ?? token[2]).replace(/^\.\.\.|\.\.\.$/g, "");
          if (!name || name.startsWith("-") || name === "options" || /[|\s]/.test(name)) continue;
          argTokens.set(name, { required: !!token[1], multiple: /\.\.\./.test(token[0]) });
        }
      }
      continue;
    }
    if (/options/i.test(section)) {
      const match = /^\s+(?:-[\w-]+,\s*)?(--[\w-]+)(?:,\s*-[\w-]+)?(\s+(?:<[^>]+>|\[[^\]]+\]))?(?:\s+(.+))?$/.exec(line);
      if (match) {
        lastFlag = {
          name: match[1],
          description: match[3] ?? "",
          value: !!match[2],
          repeatable: /repeatable|multiple times|can be used multiple/i.test(match[3] ?? ""),
          required: /\(required\)/i.test(match[3] ?? ""),
          choices: [],
        };
        flags.push(lastFlag);
      } else if (lastFlag && /^\s{2,}\S/.test(line) && !/^\s*--/.test(line)) {
        lastFlag.description = (lastFlag.description ? lastFlag.description + " " : "") + line.trim();
        lastFlag.repeatable ||= /repeatable|multiple times|can be used multiple/i.test(line);
      }
      continue;
    }
    // Usage lines also carry the positional argument shape for this command.
    if (/^\s*pi\b/.test(line) || usage.includes(line.trim())) {
      for (const token of line.matchAll(/<([^>]+)>|\[([^\]]+)\]/g)) {
        const name = (token[1] ?? token[2]).replace(/^\.\.\.|\.\.\.$/g, "");
        if (!name || name.startsWith("-") || name === "options" || name === "@files" || /[|\s]/.test(name)) continue;
        if (!argTokens.has(name)) argTokens.set(name, { required: !!token[1], multiple: /\.\.\./.test(token[0]) });
      }
    }
  }

  const args: NativeHelp["arguments"] = [...argTokens].map(([name, shape]) => ({
    name,
    description: shape.required ? "Required argument" : "Optional argument",
    required: shape.required,
    multiple: shape.multiple,
    choices: [],
  }));

  return {
    description,
    usage: usage.join("\n"),
    arguments: args,
    flags,
    commands,
    text,
  };
}

export function nativeArguments(
  help: NativeHelp,
  values: Record<string, unknown>,
  positionals: string[],
) {
  if (
    !Array.isArray(positionals) ||
    positionals.some(
      (value) => typeof value !== "string" || value.includes("\0"),
    )
  )
    throw Error("Invalid command arguments");
  const known = new Map(help.flags.map((flag) => [flag.name, flag]));
  const args: string[] = [];
  for (const [name, value] of Object.entries(values)) {
    const flag = known.get(name);
    if (!flag) throw Error("This Pi version does not advertise " + name);
    if (/api-key|token|password|secret/i.test(name))
      throw Error("Use the native terminal workflow for credential arguments.");
    if (!flag.value) {
      if (value === true) args.push(name);
      else if (value !== false && value !== "")
        throw Error(name + " is a checkbox");
      continue;
    }
    const entries = flag.repeatable && Array.isArray(value) ? value : [value];
    for (const entry of entries) {
      if (typeof entry !== "string" || entry.includes("\0"))
        throw Error("Invalid value for " + name);
      if (!entry && !flag.required) continue;
      if (flag.choices.length && !flag.choices.includes(entry))
        throw Error("Choose an advertised value for " + name);
      // Pi parses space-separated values; "--flag=value" is rejected.
      args.push(name, entry);
    }
  }
  for (const flag of help.flags)
    if (flag.required && !args.includes(flag.name))
      throw Error(flag.name + " is required");
  // Positionals pass through verbatim (argv, never a shell). A literal "--"
  // line is allowed for commands like "pi mcp add <server> -- <command>".
  for (const value of positionals) {
    if (value !== "--" && value.startsWith("-"))
      throw Error("Arguments cannot look like flags. Use the options fields instead.");
    args.push(value);
  }
  return args;
}

/** Flows that must stay in pi's own terminal: interactive TUI and credentials. */
export function needsNativeTerminal(path: string[]) {
  if (!path.length) return true;
  if (path[0] === "config" || path[0] === "auth") return true;
  if (path[0] === "mcp" && path[1] === "login") return true;
  return false;
}
export function powershellLiteral(value: string) {
  return "'" + value.replace(/'/g, "''") + "'";
}
export function posixLiteral(value: string) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}
