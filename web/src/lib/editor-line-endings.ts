export const normalizedEditorText = (text: string) => text.replace(/\r\n?/g, "\n");

type Edit = { from: number; to: number; insert: string };

/** CodeMirror's offsets count every line break as one character. Preserve bytes of untouched lines. */
export function applyEditorEdits(source: string, edits: Edit[]) {
  if (!edits.length) return source;
  const preferred = /\r\n|\r|\n/.exec(source)?.[0] ?? "\n";
  const extraOffsets: number[] = [];
  if (source.includes("\r\n")) {
    let extra = 0;
    for (const match of source.matchAll(/\r\n/g)) extraOffsets.push(match.index! - extra++);
  }
  let end = 0, extra = 0, output = "";
  const rawIndex = (normalized: number) => {
    while (extra < extraOffsets.length && extraOffsets[extra] < normalized) extra++;
    return normalized + extra;
  };
  const append = (piece: string) => {
    // Two logical breaks must not fuse into a single CRLF at a splice boundary.
    if (output.endsWith("\r") && piece.startsWith("\n")) output += "\n";
    output += piece;
  };
  for (const { from, to, insert } of edits) {
    append(source.slice(end, rawIndex(from)));
    append(normalizedEditorText(insert).replace(/\n/g, preferred));
    end = rawIndex(to);
  }
  append(source.slice(end));
  return output;
}
