import { fileChangeIdentity } from "./file-change-tree.ts";

export type FileChange={path:string;added:number|null;removed:number|null;diff:string;calls:number};
const lines=(s:string)=>s ? s.replace(/\n$/," ").split("\n").length : 0;
function diffCounts(diff: string) {
 const rows = diff.split("\n");
 const hasHunks = rows.some(row => /^@@[	 ]/.test(row));
 let inHunk = !hasHunks, added = 0, removed = 0;
 for (const row of rows) {
   if (row.startsWith("diff --git ")) { inHunk = !hasHunks; continue; }
   if (/^@@[	 ]/.test(row)) { inHunk = true; continue; }
   if (!inHunk || (!hasHunks && /^(?:---|\+\+\+)[	 ]/.test(row))) continue;
   if (row.startsWith("+")) added++;
   else if (row.startsWith("-")) removed++;
 }
 return { added, removed };
}
export function turnFileChanges(messages:any[],end:number,results:Record<string,any>,cwd=""):FileChange[]{
 let start=end;while(start>0&&messages[start]?.role!=="user")start--;
 const files=new Map<string,FileChange>();
 for(const message of messages.slice(start,end+1))for(const call of Array.isArray(message.content)?message.content:[]){
   if(call.type!=="toolCall"||!["edit","write","ast_edit","write_file","str_replace"].includes(call.name))continue;
   const result=results[call.id];if(!result||result.isError)continue;
   let args=call.arguments;try{if(typeof args==="string")args=JSON.parse(args)}catch{continue}
   const path=args?.path??args?.file_path??args?.file;if(typeof path!=="string")continue;
   const key=fileChangeIdentity(path,cwd);
   const previous=files.get(key);let added:number|null=null,removed:number|null=null;
   const patch=result.details?.patch??result.result?.details?.patch;
   const displayed=result.details?.diff??result.result?.details?.diff;
   const diff=typeof displayed==="string"&&displayed.trim()?displayed:patch;
   // Prefer the full unified patch Pi writes, then its numbered display diff.
   const counted=typeof patch==="string"&&/^@@[\t ]/m.test(patch)?patch:diff;
   if(typeof counted==="string"&&/^[-+]/m.test(counted)){({added, removed} = diffCounts(counted));}
   else {
     const raw: unknown[]=Array.isArray(args.edits)?[...args.edits]:[];
     if(typeof (args.oldText??args.old_text)==="string"&&typeof (args.newText??args.new_text)==="string") raw.push(args);
     const edits=raw.map(value=>{
       const e=value&&typeof value==="object"?value as Record<string,unknown>:{};
       const before=e.oldText??e.old_text,after=e.newText??e.new_text;
       return typeof before==="string"&&typeof after==="string"?{before,after}:null;
     });
     if(edits.length&&edits.every(edit=>edit!==null)){
       added=edits.reduce((n,e)=>n+lines(e.after),0);
       removed=edits.reduce((n,e)=>n+lines(e.before),0);
     }
   }
   files.set(key,{path,added:added===null||previous?.added===null?null:added+(previous?.added||0),removed:removed===null||previous?.removed===null?null:removed+(previous?.removed||0),diff:typeof diff==="string"&&diff.trim()?diff:previous?.diff??"",calls:(previous?.calls||0)+1});
 }
 return [...files.values()];
}
export function fileChangeSummaries(messages:any[],results:Record<string,any>,cwd=""){
 const summaries=new Map<number,FileChange[]>();let last=-1,start=0;
 const finish=()=>{if(last>=0){const changes=turnFileChanges(messages.slice(start,last+1),last-start,results,cwd);if(changes.length)summaries.set(last,changes);}};
 messages.forEach((m,i)=>{if(m.role==="user"){finish();start=i;last=-1;}else if(m.role==="assistant")last=i;});finish();return summaries;
}
