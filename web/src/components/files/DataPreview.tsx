import { useMemo, useState } from "react";
import { tr } from "@/lib/language";
import { Input } from "../ui/input";
import { parsePreviewRows } from "../../lib/data-preview";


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
    return parsePreviewRows(input, format === "tsv" ? "\t" : ",");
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
