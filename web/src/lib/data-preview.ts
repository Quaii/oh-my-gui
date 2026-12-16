/** Parse a bounded CSV/TSV preview while retaining earlier rows and columns. */
export function parsePreviewRows(source: string, separator: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let columns = 0;
  let quoted = false;
  let cells = 0;
  let truncated = false;
  for (let i = 0; i <= source.length; i++) {
    if (!columns && !field && (rows.length >= 500 || cells >= 12000)) {
      truncated = true;
      break;
    }
    const ch = source[i];
    if (quoted) {
      if (ch === undefined) throw Error("Unclosed quote");
      if (ch !== '"') field += ch;
      else if (source[i+1] === '"') {field += ch; i++;}
      else quoted = false;
    } else if (ch === '"' && !field) quoted = true;
    else if (ch === separator || ch === "\r" || ch === "\n" || ch === undefined) {
      if (ch === undefined && !field && !columns) break;
      if (columns < 128 && cells < 12000) {
        row.push(field);
        cells++;
      } else truncated = true;
      columns++;
      field = "";
      if (ch === separator) continue;
      if (ch === "\r" && source[i+1] === "\n") i++;
      if (row.length) rows.push(row);
      row = [];
      columns = 0;
    } else field += ch;
  }
  return { rows, truncated };
}
