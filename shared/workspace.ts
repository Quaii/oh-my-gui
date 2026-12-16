/** Drive-qualified paths and backslash UNC are unambiguously Windows.
 * A backslash inside a slash-rooted POSIX filename is a literal character. */
export function isWindowsPath(value: string) {
  return /^[a-z]:[\\/]/i.test(value) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(value);
}
export function workspacePath(value: string) {
  const windows = isWindowsPath(value);
  const normalized = (windows ? value.replace(/\\/g, "/") : value).replace(/\/+$/, "");
  // Retain the existing UNC project-policy keys without silently changing
  // their case. Drive-qualified paths already use a folded identity.
  return /^[a-z]:/i.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function projectForSession<T extends {path:string}>(session:{cwd?:string},projects:T[]):T|undefined {
 const cwd=workspacePath(session.cwd||"");return [...projects].sort((a,b)=>b.path.length-a.path.length).find(p=>{const root=workspacePath(p.path);return cwd===root||cwd.startsWith(root+"/");});
}
