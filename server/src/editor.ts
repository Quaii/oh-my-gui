import {constants, promises as fs} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {withFileMutationQueue, type SessionManager} from '@earendil-works/pi-coding-agent';
const MAX_BYTES=2*1024*1024;
const git = promisify(execFile);
// Share the file-name scan between keystrokes, never across workspaces.
let catalog: { cwd: string; expires: number; paths: Promise<string[]> } | undefined;
function nestedPaths(cwd: string) {
  if (catalog?.cwd === cwd && catalog.expires > Date.now()) return catalog.paths;
  const paths = git("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "ls-files",
    "--cached", "--others", "--exclude-standard", "-z", "--", "."],
    { cwd, windowsHide: true, timeout: 1500, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" })
    .then(({ stdout }) => stdout.split("\0").filter(name =>
      name.includes("/") && !/(?:^|\/)(?:\.|node_modules\/)|[\r\n"\\]/.test(name)))
    .catch(() => [] as string[]);
  catalog = { cwd, expires: Date.now() + 5000, paths };
  return paths;
}

export async function mentionFiles(cwd: string, requested: string, query: string, nested: boolean) {
  const { entries } = await listEditorFiles([cwd], requested, query);
  const term = query.toLowerCase();
  const rank = (name: string) => {
    const leaf = path.basename(name).toLowerCase();
    return leaf === term ? 0 : leaf.startsWith(term) ? 1 : 2;
  };
  const direct = entries.filter(entry => !/[\r\n"\\]/.test(entry.name));
  if (nested && term.length >= 2 && term.length <= 160 && requested === path.resolve(cwd)) {
    const paths = await nestedPaths(cwd);
    const candidates = paths.filter(name => path.basename(name).toLowerCase().includes(term))
      .sort((a, b) => rank(a) - rank(b) || a.length - b.length).slice(0, 20);
    const files = await Promise.all(candidates.map(async name => {
      try {
        const file = path.resolve(cwd, name);
        const resolved = await resolveEditorPath([cwd], file);
        if (resolved === file && (await fs.lstat(file)).isFile()) return { name, path: file, directory: false };
      } catch { /* Skip deleted or inaccessible index entries. */ }
    }));
    for (const file of files) if (file) direct.push(file);
  }
  if (term) direct.sort((a, b) => rank(a.name) - rank(b.name) || a.name.length - b.name.length);
  return { entries: direct.slice(0, 24).map(({ name, directory }) => ({ name, directory })) };
}
const hash=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
const inside=(root:string,file:string)=>{const rel=path.relative(root,file);return !rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
export async function resolveEditorPath(roots:string[],requested:string){
 const file=await fs.realpath(path.resolve(requested));
 const realRoots=await Promise.all(roots.map(r=>fs.realpath(r).catch(()=>null)));
 if(!realRoots.some(root=>root&&inside(root,file)))throw new Error('File is outside the selected workspace and reported changes.');
 return file;
}
export async function readEditorFile(roots:string[],requested:string){
 const file=await resolveEditorPath(roots,requested),stat=await fs.stat(file);
 if(!stat.isFile())throw new Error('Select a file to open.');if(stat.size>MAX_BYTES)throw new Error('This editor supports text files up to 2 MB.');
 const data=await fs.readFile(file);if(data.length>MAX_BYTES)throw new Error('This editor supports text files up to 2 MB.');if(data.includes(0))throw new Error('Binary files cannot be edited here.');
 const content=data.toString('utf8');if(!Buffer.from(content,'utf8').equals(data))throw new Error('This file is not UTF-8 text.');
 return {path:file,content,version:hash(data),size:data.length};
}
// Only serve recognized raster images as inert data to the existing, scoped editor.
export async function previewEditorImage(roots: string[], requested: string) {
  const file = await resolveEditorPath(roots, requested);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 6 * 1024 * 1024) throw Error("Image previews support files up to 6 MB.");
  const data = await fs.readFile(file);
  if (data.length > 6 * 1024 * 1024) throw Error("Image changed during preview.");
  const mime = data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png" :
    data.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg" :
    /^GIF8[79]a$/.test(data.subarray(0, 6).toString("ascii")) ? "image/gif" :
    data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP" ? "image/webp" : null;
  if (!mime) throw Error("Choose a PNG, JPEG, GIF or WebP image to preview.");
  return { path: file, data: "data:" + mime + ";base64," + data.toString("base64"), size: data.length };
}
export async function saveEditorFile(roots:string[],requested:string,content:string,version:string){
 if(content.includes('\0'))throw new Error('Binary content cannot be saved by the text editor.');
 if(Buffer.byteLength(content,'utf8')>MAX_BYTES)throw new Error('This editor supports text files up to 2 MB.');
 const target=await resolveEditorPath(roots,requested);
 // Pi's own edit and write tools share this queue with the desktop editor.
 // Check the version only after any earlier admitted write has completed.
 return withFileMutationQueue(target,async()=>{
   const current=await readEditorFile(roots,requested);
   if(current.path!==target||current.version!==version)throw new Error('The file changed on disk. Reload it before saving your edits.');
   const original = await fs.lstat(target);
   const hardLinks = () => new Error('This file has multiple hard links. Save it in your system editor to review which copies will change.');
   const changed = () => new Error('The file changed on disk. Reload it before saving your edits.');
   if (original.nlink > 1) throw hardLinks();
   if (!original.isFile()) throw changed();
   await fs.access(target, constants.W_OK);
   const bytes = Buffer.from(content, 'utf8');
   const staging = path.join(path.dirname(target), '.omp-edit-' + randomUUID() + '.tmp');
   const temp = await fs.open(staging, 'wx', 0o600);
   try {
     try {
       await temp.writeFile(bytes);
       if (process.platform !== 'win32') {
         const created = await temp.stat();
         if (created.uid !== original.uid || created.gid !== original.gid) await temp.chown(original.uid, original.gid);
         // Like a normal write, do not preserve elevated execution bits.
         await temp.chmod(original.mode & 0o1777);
       }
       await temp.sync();
     } finally { await temp.close(); }
     const latest = await readEditorFile(roots, requested);
     const stat = await fs.lstat(target);
     if (stat.nlink > 1) throw hardLinks();
     if (latest.path !== target || latest.version !== version || !stat.isFile() ||
       stat.dev !== original.dev || stat.ino !== original.ino || stat.mode !== original.mode ||
       stat.uid !== original.uid || stat.gid !== original.gid) throw changed();
     await fs.rename(staging, target);
     return { path: target, content, version: hash(bytes), size: bytes.length };
   } finally { await fs.unlink(staging).catch(() => {}); }
 });
}
export async function listEditorFiles(roots:string[],requested:string,query='',offset=0){
 const directory=await resolveEditorPath(roots,requested),entries=await fs.readdir(directory,{withFileTypes:true});
 const filtered=entries.filter(e=>!e.isSymbolicLink()&&!['.git','node_modules'].includes(e.name)&&e.name.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory())||a.name.localeCompare(b.name));
 const start=Number.isSafeInteger(offset)&&offset>=0?Math.min(offset,filtered.length):0;
 const parent=path.dirname(directory);let parentPath:string|null=null;try{parentPath=parent!==directory?await resolveEditorPath(roots,parent):null;}catch{}
 return {path:directory,parent:parentPath,total:filtered.length,nextOffset:start+200<filtered.length?start+200:null,entries:filtered.slice(start,start+200).map(e=>({name:e.name,path:path.join(directory,e.name),directory:e.isDirectory()}))};
}
export function reportedFileRoots(cwd: string, messages: readonly any[]) {
  const roots = new Set([cwd]);
  const tools = new Set(['read', 'write', 'edit', 'ast_edit']);
  const pending = new Map<string, { name: string; directory: string } | null>();
  for (const message of messages) {
    if (message.role === 'user') { pending.clear(); continue; }
    if (message.role === 'assistant') {
      pending.clear();
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block?.type !== 'toolCall' || typeof block.id !== 'string' || !block.id) continue;
        if (pending.has(block.id)) { pending.set(block.id, null); continue; }
        pending.set(block.id, null); // Unknown, malformed or repeated IDs cannot be attributed.
        if (!tools.has(block.name)) continue;
        let args = block.arguments;
        try { if (typeof args === 'string') args = JSON.parse(args); } catch { continue; }
        const file = args?.path ?? args?.file_path ?? args?.file;
        if (typeof file === 'string') pending.set(block.id, { name: block.name, directory: path.dirname(path.resolve(cwd, file)) });
      }
    } else if (message.role === 'toolResult') {
      const id = message.toolCallId ?? message.tool_use_id ?? message.id;
      const call = pending.get(id);
      pending.delete(id);
      if (call && !message.isError && (message.toolName === undefined || message.toolName === call.name)) roots.add(call.directory);
    }
  }
  return [...roots];
}

const branchReports = new WeakMap<SessionManager, { session: string; leaf: string | null; cwd: string; roots: string[] }>();
/** File reports refer to the displayed branch, not the compacted model context. */
export function branchReportedFileRoots(cwd: string, manager: SessionManager) {
  const leaf = manager.getLeafId(), session = manager.getSessionId();
  const cached = branchReports.get(manager);
  if (cached?.session === session && cached.leaf === leaf && cached.cwd === cwd) return cached.roots;
  const messages = manager.getBranch().flatMap(entry => entry.type === 'message' ? [entry.message] : []);
  const roots = reportedFileRoots(cwd, messages);
  branchReports.set(manager, { session, leaf, cwd, roots });
  return roots;
}
