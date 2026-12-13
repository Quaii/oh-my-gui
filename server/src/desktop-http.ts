import type http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST = path.resolve(__dirname, "../../web/dist");

export function json(res: http.ServerResponse, code: number, body: unknown) {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "content-length": buf.length, "cache-control": "no-store" });
  res.end(buf);
}

export async function readBody(req: http.IncomingMessage, limit = 64 * 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".map": "application/json",
};

export async function serveStatic(res: http.ServerResponse, pathname: string) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let file = path.resolve(WEB_DIST, rel);
  if (!file.startsWith(WEB_DIST + path.sep)) return json(res, 403, { error: "forbidden" });
  let data: Buffer;
  try {
    data = await fs.readFile(file);
  } catch {
    try {
      file = path.join(WEB_DIST, "index.html");
      data = await fs.readFile(file);
    } catch {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("web/dist not built. Run: npm run build");
      return;
    }
  }
  res.writeHead(200, {
    "content-type": MIME[path.extname(file)] || "application/octet-stream",
    "cache-control": file.endsWith("index.html") ? "no-store" : "public, max-age=31536000, immutable",
  });
  res.end(data);
}

export function desktopWindowRequest(req: http.IncomingMessage, res: http.ServerResponse, url: URL, hasActiveWork?: () => boolean) {
  if(process.env.OMP_DESKTOP_TOKEN && url.pathname==="/api/desktop/appearance" && req.method==="POST"){
    void readBody(req,1024).then(async ({accent, palette}) => {
      const valid = (color: unknown) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color);
      if (!valid(accent) || (palette !== undefined && (!Array.isArray(palette) || palette.length !== 5 || !palette.every(valid)))) {
        json(res,400,{error:"Invalid appearance"}); return;
      }
      process.stdout.write("OMP_DESKTOP_APPEARANCE "+JSON.stringify({accent})+"\n");
      const directory = process.env.OMP_DESKTOP_DATA;
      if (process.platform === "win32" && directory && palette && !process.env.OMP_INSTALLER_PAYLOAD) {
        // The recovery window may need these colors before the web app can start.
        await fs.mkdir(directory, { recursive: true })
          .then(() => fs.writeFile(path.join(directory, "startup-colors.json"), JSON.stringify(palette)))
          .catch(() => {});
      }
      res.writeHead(204); res.end();
    }).catch(()=>json(res,400,{error:"Invalid appearance request"}));return true;
  }
  if(process.env.OMP_DESKTOP_TOKEN && url.pathname==="/api/desktop/window" && req.method==="POST"){
    void readBody(req,1024).then(body=>{
      if(!["hide","drag","minimize","toggle-maximize","close","close-confirmed","sync-state","ready","backdrop-clear","backdrop-blur","backdrop-acrylic"].includes(body.action) ||
        (body.action === 'ready' && !['installer','setup','workspace'].includes(body.mode))) {
        json(res,400,{error:"Invalid window action"});return;
      }
      if (body.action === "close-confirmed" && !body.explicitQuit && hasActiveWork?.()) {
        json(res,409,{error:"New work started. Confirm quit to interrupt it."});
        return;
      }
      process.stdout.write("OMP_DESKTOP_WINDOW "+JSON.stringify({action:body.action,...(body.action === 'ready' ? {mode:body.mode} : {})})+"\n");res.writeHead(204);res.end();
    }).catch(()=>json(res,400,{error:"Invalid window request"}));return true;
  }
  return false;
}
