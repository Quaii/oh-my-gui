import http from "node:http";
import { enableCompileCache, isBuiltin, registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { desktopAccess } from "./desktop.ts";
import { desktopWindowRequest, json, readBody, serveStatic } from "./desktop-http.ts";
import { desktopInstallerStatus, installDesktopApplication, launchInstalledDesktop } from "./desktop-installer.ts";
import { updatePi, selectedPi, revertPi, piCli, piInstallation, piReady } from "./desktop-pi.ts";
import { loopbackApiRequest } from "./request-origin.ts";

// The installer and repair screen must work before Pi exists. No SDK imports here.
const installer = !!process.env.OMP_INSTALLER_PAYLOAD;
const token = process.env.OMP_DESKTOP_TOKEN;
if (!token) throw Error("Desktop session required.");
const base = await piInstallation();
let plan = installer ? base : await selectedPi(base);
const server = http.createServer();
let startup: Promise<void> | undefined;
let startupError: Error | undefined;
let handler: http.RequestListener | undefined;

async function loadBackend() {
  const entry = new URL("./backend.mjs", import.meta.url);
  const parentURL = pathToFileURL(path.join(plan.directory, "package.json")).href;
  // Only redirect package imports made by our own compiled backend. Pi, user
  // extensions and their dependencies retain normal Node resolution.
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === entry.href && !isBuiltin(specifier) &&
          Object.keys(plan.manifest.dependencies).some(name => specifier === name || specifier.startsWith(name + "/"))) {
        return next(specifier, { ...context, parentURL });
      }
      return next(specifier, context);
    },
  });
  process.env.OMP_MANAGED_PI = "1";
  process.env.PI_BIN ||= piCli(plan.directory);
  try {
    const backend = await import(entry.href);
    server.off("request", bootstrap);
    process.stdin.off("data", stop).off("end", stop);
    handler = backend.startServer(server);
  } catch (error) {
    hooks.deregister();
    throw error;
  }
}

let repair: Promise<void> | undefined;
async function request(req: http.IncomingMessage, res: http.ServerResponse) {
  const port = (server.address() as import("node:net").AddressInfo).port;
  const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
  if (!loopbackApiRequest(req.headers.host, req.headers.origin) || url.host !== "127.0.0.1:" + port) {
    return json(res, 403, { error: "Desktop session required." });
  }
  if (!desktopAccess(req, res, url, token) || desktopWindowRequest(req, res, url)) return;
  // Static assets and window controls work while the SDK is loading. Keep
  // early API requests intact until the real server can take ownership.
  if (!installer && url.pathname.startsWith("/api/") && startup) {
    await startup;
    if (res.destroyed || res.writableEnded) return;
    if (handler) return handler(req, res);
    if (startupError) return json(res, 503, { error: startupError.message });
  }
  if (installer && url.pathname === "/api/desktop/installer") {
    if (req.method === "GET") return json(res, 200, await desktopInstallerStatus());
    if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });
    const body = await readBody(req, 1024);
    if (body.action === "install") {
      const result = await installDesktopApplication(body.closeRunningApp === true);
      return json(res, 200, { ...await desktopInstallerStatus(), requiresAppClose: result === "app-close-required" });
    }
    if (body.action === "launch") {
      await launchInstalledDesktop();
      return json(res, 200, await desktopInstallerStatus());
    }
    return json(res, 400, { error: "Invalid installer action." });
  }
  if (!installer && url.pathname === "/api/desktop/setup" && req.method === "GET") {
    return json(res, 200, { completed: false, available: false, version: plan.version, installSupported: true });
  }
  if (!installer && url.pathname === "/api/desktop/setup/install" && req.method === "POST") {
    repair ??= updatePi(() => {}, { setup: true }).then(async () => {
      plan = await selectedPi(base);
      await loadBackend();
    }).finally(() => { repair = undefined; });
    await repair;
    return json(res, 200, { installed: true });
  }
  if (url.pathname.startsWith("/api/")) return json(res, 404, { error: "Setup is required." });
  return serveStatic(res, url.pathname);
}

function bootstrap(req: http.IncomingMessage, res: http.ServerResponse) {
  void request(req, res).catch(error => json(res, 500, { error: error.message }));
}

function stop(chunk?: Buffer) {
  if (!chunk || chunk.toString().trim() === "shutdown") server.close(() => process.exit(0));
}

server.on("request", bootstrap);
process.stdin.on("data", stop).on("end", stop);
server.listen(Number(process.env.PORT), "127.0.0.1", () => {
  const port = (server.address() as import("node:net").AddressInfo).port;
  process.stdout.write("OMP_DESKTOP_READY " + JSON.stringify({ port }) + "\n");
  if (!installer) {
    startup = piReady(plan).then(async ready => {
      if (!ready) return;
      // Cache compiled modules per user across launches. A cache miss or
      // read-only profile is fine, Node falls back to normal compilation.
      if (process.env.OMP_DESKTOP_DATA) enableCompileCache(path.join(process.env.OMP_DESKTOP_DATA, "compile-cache"));
      await loadBackend();
    }).catch(async error => {
      const restored = await revertPi(base, plan).catch(() => false);
      startupError = new Error(restored ? "The Pi update couldn’t start. Quit and reopen Oh My GUI to use the previous version."
        : "Pi could not start. Reopen Oh My GUI or run the installer to repair it.");
      console.error("Could not load the desktop backend:", error);
    });
  }
});
