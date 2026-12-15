import {execFile} from'node:child_process';
const cache=new Map<string,{expires:number;value:Promise<any>}>();
function githubCredential(cwd:string):Promise<string>{return new Promise((resolve,reject)=>{const child=execFile('git',['credential','fill'],{cwd,windowsHide:true,timeout:8000,maxBuffer:65536,env:{...process.env,GCM_INTERACTIVE:'Never',GIT_TERMINAL_PROMPT:'0',GCM_GUI_PROMPT:'0'}},(error,stdout)=>{if(error)return reject(Error('GitHub login unavailable'));const values=Object.fromEntries(String(stdout).trim().split(/\r?\n/).map(line=>{const n=line.indexOf('=');return [line.slice(0,n),line.slice(n+1)];}));if(!values.password||values.host&&values.host.toLowerCase()!=='github.com')return reject(Error('GitHub login unavailable'));resolve(values.password);});child.stdin?.end('protocol=https\nhost=github.com\n\n');});}
/** The credential stays in memory and is sent only to GitHub's API, never to the frontend. */
export async function gitLoginActivity(repository:string,branch:string,cwd:string){
 if(!/^[\w.-]+\/[\w.-]+$/.test(repository))throw Error('Invalid GitHub repository');
 const key=cwd+'|'+repository+'|'+branch,hit=cache.get(key);if(hit&&hit.expires>Date.now())return hit.value;
 const value=(async()=>{const credential=await githubCredential(cwd),headers={Authorization:'Bearer '+credential,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'omp-frontend'};
  const request=async(path:string)=>{const response=await fetch('https://api.github.com/'+path,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error('GitHub request failed ('+response.status+')');return response.json();};
  const [repo,issues,contributors]=await Promise.all([request('repos/'+repository),request('repos/'+repository+'/issues?state=open&per_page=8'),request('repos/'+repository+'/contributors?per_page=100')]);
  return {repository,branch,owner:{login:repo.owner.login,avatar_url:repo.owner.avatar_url,url:repo.owner.html_url},authenticated:true,issues:issues.map((i:any)=>({id:i.id,number:i.number,title:i.title,url:i.html_url,pullRequest:!!i.pull_request})),contributors:contributors.map((c:any)=>({login:c.login,avatar_url:c.avatar_url,url:c.html_url,contributions:c.contributions}))};
 })();cache.set(key,{expires:Date.now()+15000,value});try{return await value;}catch(error){cache.delete(key);throw error;}
}


// Explicit, read-only review of the local HEAD. Only the validated GitHub
// repository and commit go over the wire. Never forward a raw remote URL.
export function githubOrigin(remote: string) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(remote.trim());
  return match && ![".",".."].includes(match[2]) ? match[1] + "/" + match[2] : undefined;
}

export async function commitActivity(cwd: string, remote: string, commit: string) {
  const repo = githubOrigin(remote);
  if (!repo || !/^[a-f0-9]{40,64}$/.test(commit))
    throw Error("Set a GitHub origin and select a local commit to load review status.");
  const credential = await githubCredential(cwd).catch(() => undefined);
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "Oh-My-GUI" };
  if (credential) headers.Authorization = "Bearer " + credential;
  const request = async (suffix: string) => {
    const response = await fetch("https://api.github.com/repos/" + repo + "/commits/" + commit + suffix, {
      headers, redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error("GitHub could not read this commit (" + response.status +
      "). Check repository access and whether the commit has been pushed.");
    return response.json();
  };
  const [pulls, checks] = await Promise.all([request("/pulls?per_page=10"), request("/check-runs?per_page=50")]);
  return {
    repo, commit,
    pulls: (pulls as any[]).map((pr: any) => ({ number: Number(pr.number), title: String(pr.title),
      state: pr.merged_at ? "merged" : pr.draft ? "draft" : String(pr.state) })),
    checks: (checks.check_runs as any[]).map((item: any) => ({ id: Number(item.id), name: String(item.name),
      status: String(item.conclusion || item.status) })),
    totalChecks: Number(checks.total_count),
  };
}

export type ReviewAnchor = { path: string; side: "RIGHT" | "LEFT"; line: number; base?: string };
export type Publication = {
  repository: string;
  body: string;
  confirm: boolean;
} & ({ kind: "pull"; title: string; base: string; draft: boolean }
  | { kind: "review"; number: number; anchor?: ReviewAnchor });

// Verify the remote head again immediately before the single write.
// Never push a branch or retry a lost response.
export async function publishReview(cwd: string, remote: string, branch: string, commit: string, item: Publication) {
  const repo = githubOrigin(remote);
  if (!repo || repo !== item.repository || item.confirm !== true || !/^[a-f0-9]{40,64}$/.test(commit))
    throw Error("Refresh the repository and confirm the GitHub destination.");
  if (typeof item.body !== "string" || item.body.length > 12000 || item.body.includes("\0"))
    throw Error("Enter up to 12,000 characters for this GitHub message.");
  const credential = await githubCredential(cwd);
  const api = async (endpoint: string, payload?: object) => {
    const response = await fetch("https://api.github.com/repos/" + repo + endpoint, {
      method: payload ? "POST" : "GET",
      headers: { Authorization: "Bearer " + credential, Accept: "application/vnd.github+json",
        "Content-Type": "application/json", "User-Agent": "Oh-My-GUI" },
      redirect: "error", signal: AbortSignal.timeout(15000), body: payload && JSON.stringify(payload),
    }).catch(() => { throw Error("GitHub did not respond. Check the pull request before retrying."); });
    if (response.status === 422 && endpoint.endsWith("/comments"))
      throw Error("GitHub could not place the comment on this diff. Refresh the comparison or choose a general comment.");
    if (!response.ok) throw Error("GitHub request failed (" + response.status +
      "). Check the branch, existing pull requests and account permissions.");
    return response.json();
  };
  if (item.kind === "pull") {
    if (!branch || typeof item.base !== "string" || !item.base.trim() || item.base === branch ||
        item.base.length > 255 || typeof item.title !== "string" || !item.title.trim() ||
        item.title.length > 256 || typeof item.draft !== "boolean")
      throw Error("Choose a different base branch and enter a pull request title.");
    const head = await api("/branches/" + encodeURIComponent(branch));
    if (head.name !== branch || head.commit?.sha !== commit)
      throw Error("Push this branch to origin first, then refresh the review.");
    const pr = await api("/pulls", { title: item.title.trim(), base: item.base, head: branch,
      draft: item.draft, body: item.body });
    return { url: "https://github.com/" + repo + "/pull/" + Number(pr.number) };
  }
  if (item.kind !== "review" || !Number.isSafeInteger(item.number) || item.number < 1 || !item.body.trim())
    throw Error("Choose a pull request and enter a review comment.");
  const target = "/pulls/" + item.number;
  const pr = await api(target);
  if (pr.state !== "open" || pr.head?.sha !== commit || pr.base?.repo?.full_name?.toLowerCase() !== repo.toLowerCase())
    throw Error("Choose an open pull request whose latest commit matches this review.");
  if (item.anchor !== undefined) {
    const anchor = item.anchor;
    if (!anchor || typeof anchor.path !== "string" || !anchor.path || anchor.path.length > 4096 ||
        /[\x00-\x1f\\]/.test(anchor.path) || anchor.path.split("/").some(part => !part || part === "." || part === "..") ||
        !["LEFT", "RIGHT"].includes(anchor.side) || !Number.isSafeInteger(anchor.line) || anchor.line < 1)
      throw Error("Choose a valid line in a committed diff.");
    // Deleted line numbers refer to the old file. A changed base can move
    // them even when the PR head is identical.
    if (anchor.side === "LEFT" && (!anchor.base || pr.base?.sha !== anchor.base))
      throw Error("The pull request base differs from this comparison. Refresh the branch or use a general comment.");
    const comment = await api(target + "/comments", { body: item.body, commit_id: commit,
      path: anchor.path, line: anchor.line, side: anchor.side });
    return { url: "https://github.com/" + repo + "/pull/" + item.number + "#discussion_r" + Number(comment.id) };
  }
  const review = await api(target + "/reviews", { event: "COMMENT", commit_id: commit, body: item.body });
  return { url: "https://github.com/" + repo + "/pull/" + item.number + "#pullrequestreview-" + Number(review.id) };
}
