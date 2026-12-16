import { isWindowsPath } from '../../../shared/workspace.ts';
import type { FileChange } from './file-changes.ts';

export type FileChangeNode = {
  name: string;
  path: string;
  children: Map<string, FileChangeNode>;
  file?: FileChange;
};

function windowsContext(cwd: string, value: string) {
  return cwd ? isWindowsPath(cwd) || /^\/\/[^/]+\/[^/]+(?:\/|$)/.test(cwd) : isWindowsPath(value);
}

function splitNative(value: string, windows: boolean) {
  const path = windows ? value.replaceAll('\\', '/') : value;
  if (windows) {
    // A share is a single root; ".." cannot step above it into the host.
    const unc = path.match(/^\/{2}([^/]+)\/+([^/]+)(?:\/+|$)/);
    if (unc) return { root: `//${unc[1]}/${unc[2]}/`, drive: '', parts: path.slice(unc[0].length).split('/') };
    const drive = path.match(/^([a-z]:)(\/+)?/i);
    if (drive) return { root: drive[2] ? drive[1] + '/' : '', drive: drive[1], parts: path.slice(drive[0].length).split('/') };
  }
  return { root: path.startsWith('/') ? '/' : '', drive: '', parts: path.split('/') };
}

function collapse(parts: string[], rooted: boolean) {
  const result: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part !== '..') result.push(part);
    else if (result.length && result.at(-1) !== '..') result.pop();
    else if (!rooted) result.push(part);
  }
  return result;
}

const comparison = (value: string, windows: boolean) => windows ? value.toLowerCase() : value;

function resolveReportPath(value: string, cwd: string, windows = windowsContext(cwd, value)) {
  const source = splitNative(value, windows);
  const base = splitNative(cwd, windows);
  // A different drive's current directory is not available in the browser.
  // Keep this spelling separate instead of guessing it is on the cwd drive.
  const unknownDrive = !source.root && source.drive &&
    comparison(source.drive, windows) !== comparison(base.drive, windows) ? source.drive : '';
  const root = unknownDrive || (source.root === '/' && windows ? base.root || '/' : source.root || base.root);
  const parts = collapse(source.root || unknownDrive ? source.parts : [...base.parts, ...source.parts], !!root && !unknownDrive);
  return { root, parts, windows, unknownDrive };
}

/** Lexical identity for grouping, never the path passed to the native editor. */
export function fileChangeIdentity(path: string, cwd = '') {
  const { root, parts, windows } = resolveReportPath(path, cwd);
  return comparison(root + parts.join('/'), windows);
}

/** Display project-relative paths without changing the native path used to open a file. */
export function fileChangeTree(files: FileChange[], cwd: string, projectRoot = cwd) {
  const root: FileChangeNode = { name: '', path: '', children: new Map() };
  const windows = windowsContext(cwd, projectRoot);
  const base = resolveReportPath(projectRoot, cwd, windows);
  const nodes = new Map<string, FileChangeNode>();
  for (const file of files) {
    const resolved = resolveReportPath(file.path, cwd, windows);
    const keyOf = (value: string) => comparison(value, windows);
    const inside = !!projectRoot && !resolved.unknownDrive && keyOf(resolved.root) === keyOf(base.root) &&
      resolved.parts.length > base.parts.length && base.parts.every((part, i) => keyOf(part) === keyOf(resolved.parts[i]));
    // Keep genuine out-of-project changes visible without building an ancestor tree.
    const names = inside ? resolved.parts.slice(base.parts.length) :
      ['Outside project', resolved.parts.at(-1) || file.path];
    let parent = root;
    for (const [index, name] of names.entries()) {
      const key = inside ? keyOf(name) : index === 0 ? '\0outside' : keyOf(resolved.root + resolved.parts.join('/'));
      const id = parent.path + '/' + key;
      let node = nodes.get(id);
      if (!node) {
        node = { name, path: id, children: new Map() };
        nodes.set(id, node);
        // Keep the first display spelling, even if later Windows tools vary it.
        parent.children.set(inside ? name : key, node);
      }
      parent = node;
    }
    parent.file = file;
  }
  return root.children;
}
