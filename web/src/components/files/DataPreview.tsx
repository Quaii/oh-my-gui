import { useMemo, useState } from "react";
import { tr } from "@/lib/language";
import { Input } from "../ui/input";

function parseRows(source: string, separator: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let cells = 0;
  let truncated = false;
  for (let i = 0; i <= source.length; i++) {
    if (rows.length >= 500 || cells >= 12000 || row.length >= 128) {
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
      if (ch === undefined && !field && !row.length) break;
      row.push(field);
      field = "";
      cells++;
      if (ch === separator) continue;
      if (ch === "\r" && source[i+1] === "\n") i++;
      rows.push(row);
      row = [];
    } else field += ch;
  }
  return { rows, truncated };
}

function parse(source: string, format: string) {
  if (source.length > 1024 * 1024) return;
  const input = source.replace(/^\uFEFF/, "");
  try {
    if (format === "json") {
      // Validate before applying whitespace. Keep original numeric literals,
      // escape sequences and duplicate keys instead of serializing JS values.
      JSON.parse(input);
      let depth = 0;
      const pretty = input.replace(/"(?:[^"\\]|\\.)*"|\s+|[\[\]{}:,]/g, token => {
        if (token[0] === '"') return token;
        if (token === ":") return ": ";
        if (token === ",") return ",\n" + "  ".repeat(depth);
        if (token === "]" || token === "}") return "\n" + "  ".repeat(--depth) + token;
        if (token !== "[" && token !== "{") return "";
        if (++depth > 48) throw Error("Nested too deeply");
        return token + "\n" + "  ".repeat(depth);
      });
      return {pretty};
    }
    return parseRows(input, format === "tsv" ? "\t" : ",");
  } catch { return; }
}

export function DataPreview({ source, format }: {source: string; format: string}) {
  const data = useMemo(() => parse(source, format), [source, format]);
  const [filter, setFilter] = useState("");
  if (!data) return <p role="status" className="p-4 text-sm">
    {tr("Preview unavailable. Check the source format or choose a file under one million characters.")}
  </p>;
  if ("pretty" in data) return <pre className="min-h-0 flex-1 select-text overflow-auto p-4 text-xs">{data.pretty}</pre>;
  return <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
    <Input value={filter} onChange={e => setFilter(e.target.value)} aria-label={tr("Filter preview rows")} placeholder={tr("Filter preview rows…")}/>
    {data.truncated && <p className="text-xs text-muted-foreground">{tr("Showing a sample. Switch to Source for the full file.")}</p>}
    <div className="min-h-0 flex-1 select-text overflow-auto">
      <table className="w-full text-xs"><tbody>{data.rows.map((row, i) =>
        (!filter || row.some(cell => cell.toLowerCase().includes(filter.toLowerCase()))) &&
        <tr key={i} className="odd:bg-muted/60">
          <th className="px-2 py-1 text-right text-muted-foreground" scope="row">{i+1}</th>
          {row.map((cell,j) => <td key={j} className="max-w-96 whitespace-pre-wrap break-words px-3 py-1 align-top">{cell}</td>)}
        </tr>)}</tbody></table>
    </div>
  </div>;
}
