export type ReplyVersion={id:string;message:any;messages:any[];userText:string};
/** Native sibling user entries are regenerated/edited versions at the same branch point. */
export function indexVersions(entries: any[]) {
  const byId = new Map<string, any>();
  const assistants = new Map<string, any>();
  const children = new Map<string, any[]>();
  const users = new Set<string>();
  let branched = false;
  for (const entry of entries) {
    byId.set(entry.id, entry);
    const group = children.get(entry.parentId) ?? [];
    group.push(entry);
    children.set(entry.parentId, group);
    if (entry.type !== "message") continue;
    if (entry.message?.role === "user") {
      if (users.has(entry.parentId)) branched = true;
      users.add(entry.parentId);
    } else if (entry.message?.role === "assistant") {
      const key = String(entry.message.timestamp);
      assistants.set(key, assistants.has(key) ? null : entry);
    }
  }
  return { byId, children, assistants, branched };
}

export function replyVersions(entries: any[], timestamp: any, index = indexVersions(entries)): ReplyVersion[] {
  const { byId, children, assistants, branched } = index;
  if (!branched) return [];
  const current = assistants.get(String(timestamp));
  if (!current) return [];
  let user = current;
  const seen = new Set<string>();
  const activePath: any[] = [];
  while (user?.message?.role !== "user") {
    if (!user || seen.has(user.id) || activePath.length >= 2000) return [];
    seen.add(user.id);
    activePath.push(user);
    user = byId.get(user.parentId);
  }
  activePath.push(user);
  const siblings = (children.get(user.parentId) ?? []).filter(entry => entry.type === "message" && entry.message?.role === "user");
  if (siblings.length < 2) return [];
  function version(sibling: any, path: any[]) {
    const leaf = path.findLast(entry => entry.type === "message" && entry.message?.role === "assistant");
    if (!leaf) return null;
    const messages = path.filter(entry => entry.type === "message").map(entry => entry.message);
    const userText = typeof sibling.message.content === "string" ? sibling.message.content :
      (sibling.message.content ?? []).filter((block: any) => block?.type === "text").map((block: any) => block.text).join("\n");
    return { id: leaf.id, message: { ...leaf.message, turnMessages: messages.filter(message => message.role === "assistant") },
      messages, userText };
  }
  const active = version(user, activePath.reverse());
  if (!active) return [];
  const activeId = active.id;
  const alternatives = new Map<string, ReplyVersion>();
  function visit(sibling: any, entry: any, path: any[]) {
    if (path.length >= 2000 || alternatives.size >= 11) return;
    path.push(entry);
    const next = (children.get(entry.id) ?? []).filter(child => child.message?.role !== "user");
    if (!next.length) {
      const row = version(sibling, path);
      if (row && row.id !== activeId) alternatives.set(row.id, row);
    } else for (let i = next.length - 1; i >= 0 && alternatives.size < 11; i--) visit(sibling, next[i], path);
    path.pop();
  }
  for (let i = siblings.length - 1; i >= 0 && alternatives.size < 11; i--) visit(siblings[i], siblings[i], []);
  // Keep the active version even if native history has more entries than the display budget.
  const positions = new Map(entries.map((entry, order) => [entry.id, order]));
  return [...alternatives.values(), active].sort((a, b) => positions.get(a.id)! - positions.get(b.id)!);
}
