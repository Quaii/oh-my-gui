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
 let user=current;const seen=new Set();while(user?.message?.role!=='user'){if(!user||seen.has(user.id))return [];seen.add(user.id);user=byId.get(user.parentId);}
 const siblings=(children.get(user.parentId)||[]).filter(e=>e.type==='message'&&e.message?.role==='user');if(siblings.length<2)return [];
 const versions:ReplyVersion[]=[];
 for(const sibling of siblings){const walk=(entry:any,path:any[],depth:number)=>{if(depth>2000||versions.length>=12)return;const next=(children.get(entry.id)||[]).filter(e=>e.message?.role!=='user');const messages=[...path,...(entry.type==='message'?[entry.message]:[])];if(!next.length){const last=messages.findLast(m=>m.role==='assistant');if(last){const leaf=entries.find(e=>e.message===last);versions.push({id:leaf.id,message:{...last,turnMessages:messages.filter(m=>m.role==='assistant')},messages,userText:typeof sibling.message.content==='string'?sibling.message.content:(sibling.message.content||[]).filter((b:any)=>b.type==='text').map((b:any)=>b.text).join('\n')});}}else for(const child of next)walk(child,messages,depth+1);};walk(sibling,[],0);}
 return [...new Map(versions.map(v=>[v.id,v])).values()];
}
