/** Routine device catalog chatter is retained in history, but has no chat UI. */
export function isDeviceMountNotice(text: string, kind = "info"): boolean {
  if (!["info", "notice", "success"].includes(kind)) return false;
  return /^xd:\/\/:\s+(?:mounted|unmounted)\s+[\w./:-]+(?:\s*,\s*[\w./:-]+)*\s*$/i.test(text.trim());
}

/** Match the advisor pause notice without discarding adjacent runtime diagnostics. */
export function pausedAdvisor(text: string): string | undefined {
  return /^Advisor "([^"\r\n]+)" quota exhausted\s*[—–-]\s*pausing until reset\.?$/i.exec(text.trim())?.[1];
}

/** Match native entries without changing transcript indices or guessing a branch. */
export function conversationRestoreTargets(messages: any[], entries: any[]): Map<number, string> {
  const targets = new Map<number, string>();
  const lookup = new Map<string, string | null>();
  for (const entry of entries) {
    if (entry.type !== "message" || entry.message?.timestamp == null) continue;
    const key = `${entry.message.role}:${entry.message.timestamp}`;
    lookup.set(key, lookup.has(key) ? null : entry.id);
  }
  messages.forEach((message, index) => {
    if (message.role !== "user" && message.role !== "assistant") return;
    const id = lookup.get(`${message.role}:${message.timestamp}`);
    if (typeof id === "string") targets.set(index, id);
  });
  return targets;
}
