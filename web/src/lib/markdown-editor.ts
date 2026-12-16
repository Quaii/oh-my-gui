/** Keep source-only syntax intact rather than silently stripping it in a rich editor. */
export function visualMarkdownIssue(source: string): string | null {
  if (/^\uFEFF?---\r?\n/.test(source)) return "This file contains frontmatter. Use Source to preserve it.";
  if (/<!--|<\/?[a-z][\w-]*(?:\s|>|\/)/i.test(source)) return "This file contains HTML. Use Source to preserve it.";
  if (/\[\^[^\]\r\n]+\]/.test(source)) return "This file contains footnotes. Use Source to preserve them.";
  return null;
}
export function hasMixedMarkdownEol(source: string) {
  return source.includes("\r\n") && /(^|[^\r])\n/.test(source);
}
export function preserveMarkdownEol(value: string, original: string) {
  const lf = value.replace(/\r\n/g, "\n");
  return original.includes("\r\n") ? lf.replace(/\n/g, "\r\n") : lf;
}
