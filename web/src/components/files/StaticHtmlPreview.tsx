import { useMemo } from "react";
import { tr } from "@/lib/language";

const elements = new Set((
  "a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup data dd " +
  "del details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i ins kbd label li " +
  "main mark nav ol p pre q s samp section small span strong sub summary sup table tbody td tfoot th " +
  "thead time tr u ul var wbr"
).split(" "));
const attributes = ["class", "id", "style", "dir", "lang", "colspan", "rowspan", "open", "start"];
const policy = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

// Parse into an inert template. Never insert an original node into the app or frame.
// Build only static markup, with no links, resource attributes, SVG, inputs or active content.
function renderStatic(source: string) {
  if (source.length > 512 * 1024) return;
  try {
    const template = document.createElement("template");
    template.innerHTML = source;
    let count = 0;
    function serialize(node: Node, depth: number): string {
      if (++count > 16000 || depth > 80) throw Error("Preview exceeds display limits");
      if (node.nodeType === Node.TEXT_NODE) return escape(node.textContent || "");
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      const element = node as Element;
      if (element.namespaceURI !== "http://www.w3.org/1999/xhtml") return "";
      const name = element.localName;
      if (name === "style") {
        // CSS is raw text in HTML. A literal '<' could terminate the style element.
        return "<style>" + (element.textContent || "").replaceAll("<", "\\3c ") + "</style>";
      }
      if (name === "img") return escape(element.getAttribute("alt") || "");
      if (!elements.has(name)) return "";
      let html = "<" + name;
      for (const attr of attributes) {
        const value = element.getAttribute(attr);
        if (value !== null) html += " " + attr + '="' + escape(value) + '"';
      }
      html += name === "button" ? " disabled>" : ">";
      if (["br", "hr", "col", "wbr"].includes(name)) return html;
      for (const child of node.childNodes) html += serialize(child, depth + 1);
      return html + "</" + name + ">";
    }
    const body = Array.from(template.content.childNodes, node => serialize(node, 0)).join("");
    if (!body.trim()) return;
    return '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
      '<meta name="referrer" content="no-referrer"><style>body{overflow-wrap:anywhere}*{animation:none!important;transition:none!important}</style>' + body;
  } catch { return; }
}

export function StaticHtmlPreview({ source }: { source: string }) {
  const page = useMemo(() => renderStatic(source), [source]);
  if (!page) return <p role="status" className="p-4 text-sm">
    {tr("No static preview available. Switch to Source to inspect this file. Previews support simple HTML up to 512K characters.")}
  </p>;
  return <div className="flex min-h-0 flex-1 flex-col">
    <p className="px-3 py-2 text-xs text-muted-foreground">
      {tr("Static HTML preview. Scripts, links, forms, images and network access are disabled.")}
    </p>
    <iframe sandbox="" referrerPolicy="no-referrer" srcDoc={page} title={tr("Static HTML preview")}
      className="min-h-0 w-full flex-1 border-0 bg-white" />
  </div>;
}
