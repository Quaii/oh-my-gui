// Performance harness for the desktop audit. See docs/desktop-0.2-audit.md.
// Uses synthetic sessions and a loopback streaming fixture. No provider keys are required.
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, basename, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import http from "node:http";
import { monitorEventLoopDelay } from "node:perf_hooks";

if (process.argv[2] === "host" && process.send) {
  const { startServer } = await import("../server/src/index.ts");
  const server = http.createServer();
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  startServer(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.send(server.address().port);
  process.on("message", () => {
    const { rss, heapUsed } = process.memoryUsage();
    process.send({
      rss: Math.round(rss / 1048576),
      heap: Math.round(heapUsed / 1048576),
      loopMax: Math.round(loop.max / 1e6),
    });
    loop.reset();
  });
} else {
  if (![undefined, "stream", "live-ui", "ui", "paint"].includes(process.argv[2]))
    throw Error("Use stream, live-ui, ui, paint or no mode");
  const root = await mkdtemp(join(tmpdir(), "omg-profile-"));
  const cwd = join(root, "project"),
    agent = join(root, "agent"),
    sessions = join(agent, "sessions");
  await mkdir(sessions, { recursive: true });
  await mkdir(cwd);
  await writeFile(join(agent, "settings.json"), JSON.stringify({ defaultProjectTrust: "never" }));
  const env = {
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    PI_CODING_AGENT_DIR: agent,
    PI_CODING_AGENT_SESSION_DIR: sessions,
    OMP_WORKSPACE_CWD: cwd,
    PI_OFFLINE: "1",
    HOST: "127.0.0.1",
    PORT: "0",
  };
  for (const key of [
    "PATH",
    "SystemRoot",
    "COMSPEC",
    "PATHEXT",
    "TEMP",
    "TMP",
    "WINDIR",
    "ProgramFiles",
    "ProgramFiles(x86)",
  ])
    if (process.env[key]) env[key] = process.env[key];
  let bytes = 0;
  async function seed(i, count) {
    const id = randomUUID(),
      stamp = Date.now() - count * 1000;
    const lines = [
      JSON.stringify({ type: "session", version: 3, id, cwd, timestamp: new Date(stamp).toISOString() }),
    ];
    let parentId = null;
    for (let n = 0; n < count; n++) {
      const timestamp = stamp + 1000 * n;
      const message =
        n % 2
          ? {
              role: "assistant",
              content: [
                {
                  type: "text",
                  text:
                    "Response " +
                    i +
                    " item " +
                    n +
                    "\n\n" +
                    "Review the **component** and its layout. Check the spacing and update the code in `src/view.ts`. ".repeat(
                      5,
                    ),
                },
              ],
              provider: "synthetic",
              api: "openai-completions",
              model: "fixture",
              timestamp,
              stopReason: "stop",
              usage: {
                input: 80,
                output: 110,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 190,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              },
            }
          : {
              role: "user",
              timestamp,
              content: [{ type: "text", text: n ? "Review view " + n : "Profile chat " + i }],
            };
      const entry = {
        type: "message",
        id: n.toString(16).padStart(8, "0"),
        parentId,
        message,
        timestamp: new Date(timestamp).toISOString(),
      };
      parentId = entry.id;
      lines.push(JSON.stringify(entry));
    }
    const file = join(sessions, id + ".jsonl"),
      data = lines.join("\n") + "\n";
    await writeFile(file, data);
    bytes += Buffer.byteLength(data);
    return file;
  }
  const proc = fork(fileURLToPath(import.meta.url), ["host"], { cwd, env, silent: true });
  proc.stdout.resume();
  proc.stderr.on("data", (d) => process.stderr.write(d));
  const receive = async () => {
    const controller = new AbortController();
    const { signal } = controller;
    try {
      return await Promise.race([
        once(proc, "message", { signal }).then(([data]) => data),
        once(proc, "exit", { signal }).then(() => {
          throw Error("Profile host stopped");
        }),
        wait(60000, null, { signal }).then(() => {
          throw Error("Profile host timed out");
        }),
      ]);
    } finally {
      controller.abort();
    }
  };
  const mem = async () => {
    proc.send("stats");
    return receive();
  };
  try {
    const base = "http://127.0.0.1:" + (await receive());
    const call = async (path, data, method = data ? "POST" : "GET") => {
      const r = await fetch(base + "/api/" + path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(60000),
      });
      const text = await r.text();
      if (!r.ok) throw Error(text.slice(0, 200));
      return JSON.parse(text);
    };
    if (process.argv[2] === "paint") {
      const { chromium } = await import("playwright-core");
      const host = await chromium.launchServer({ channel: "msedge", headless: true });
      const browser = await chromium.connect(host.wsEndpoint());
      try {
        for (const [bg, motion] of [
          ["off", "0"],
          ["rb-ghost-fibers", "0"],
          ["rb-ghost-fibers", "1"],
          ["off", "0"],
        ]) {
          const page = await browser.newPage({
            reducedMotion: process.argv.includes("--reduced") ? "reduce" : "no-preference",
            viewport: { width: 1440, height: 900 },
          });
          await page.route("**/*", (route) =>
            route
              .request()
              .url()
              .startsWith(base + "/")
              ? route.continue()
              : route.abort(),
          );
          await page.addInitScript(
            ([bg, motion]) => {
              localStorage.setItem("ompfe.ambience", bg);
              localStorage.setItem("ompfe.ambience.motion", motion);
            },
            [bg, motion],
          );
          await page.goto(base);
          await wait(3000);
          const { execFileSync } = await import("node:child_process");
          const sample = execFileSync(
            "powershell.exe",
            [
              "-NoProfile",
              "-Command",
              `
            $processes=Get-CimInstance Win32_Process
            $ids=@(${host.process().pid})
            do {$old=$ids.Count;$ids+=@($processes|Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids }|ForEach-Object ProcessId)}while($ids.Count -gt $old)
            function Get-BrowserCpuSeconds {(Get-Process -Id $ids -ErrorAction SilentlyContinue|Measure-Object -Property CPU -Sum).Sum}
            $start=Get-BrowserCpuSeconds
            Start-Sleep -Seconds 8
            [math]::Round(((Get-BrowserCpuSeconds)-$start)/8*100,1)
          `,
            ],
            { windowsHide: true, encoding: "utf8" },
          );
          console.log(
            bg,
            motion,
            await page.locator(".workspace-ambience canvas").count(),
            "canvases, CPU % of 1 core:",
            sample.trim(),
          );
          await page.close();
        }
      } finally {
        await browser.close();
        await host.close();
      }
    } else if (["stream", "live-ui"].includes(process.argv[2])) {
      const fixture = http.createServer(async (req, res) => {
        req.resume();
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
        const emit = (delta, finish_reason = null) =>
          res.write(
            "data: " +
              JSON.stringify({
                id: "local-" + req.socket.remotePort,
                object: "chat.completion.chunk",
                created: Math.floor(Date.now() / 1000),
                model: "fixture",
                choices: [{ index: 0, delta, finish_reason }],
              }) +
              "\n\n",
          );
        emit({ role: "assistant", content: "" });
        for (let i = 0; i < 200 && !res.destroyed; i++) {
          emit({ content: "Synthetic reply segment " + i + ". " });
          await wait(10);
        }
        emit({}, "stop");
        res.end("data: [DONE]\n\n");
      });
      fixture.listen(0, "127.0.0.1");
      await once(fixture, "listening");
      try {
        await writeFile(
          join(agent, "models.json"),
          JSON.stringify({
            providers: {
              synthetic: {
                baseUrl: "http://127.0.0.1:" + fixture.address().port + "/v1",
                api: "openai-completions",
                apiKey: "fixture-only",
                models: [
                  {
                    id: "fixture",
                    name: "Fixture",
                    reasoning: false,
                    contextWindow: 128000,
                    maxTokens: 8192,
                    input: ["text"],
                  },
                ],
              },
            },
          }),
        );
        if (process.argv[2] === "live-ui") {
          const { chromium } = await import("playwright-core");
          for (const [id, n] of [
            [3, 1000],
            [2, 350],
            [1, 40],
          ])
            await seed(id, n);
          const browser = await chromium.launch({ channel: "msedge", headless: true });
          try {
            const page = await browser.newPage({
              reducedMotion: process.argv.includes("--reduced") ? "reduce" : "no-preference",
              viewport: { width: 1440, height: 900 },
            });
            await page.route("**/*", (route) =>
              route
                .request()
                .url()
                .startsWith(base + "/")
                ? route.continue()
                : route.abort(),
            );
            await page.addInitScript(() => {
              window.lags = [];
              new PerformanceObserver((batch) =>
                window.lags.push(...batch.getEntries().map((e) => [e.startTime, e.duration])),
              ).observe({ type: "longtask" });
            });
            await page.goto(base);
            await page.waitForSelector(".session-open", { timeout: 15000 });
            const { sessions: records } = await call("sessions");
            for (const [id, n] of [
              [1, 40],
              [2, 350],
              [3, 1000],
            ]) {
              const key = "s:" + records.find((s) => s.preview === "Profile chat " + id).path;
              await page
                .locator(".session-open")
                .filter({ hasText: "Profile chat " + id })
                .first()
                .click();
              await page
                .getByText("Response " + id + " item " + (n - 1), { exact: false })
                .first()
                .waitFor({ state: "attached", timeout: 60000 });
              await wait(1800);
              const state = await call("cmd", { key, cmd: { type: "get_state" } });
              if (state.data?.model?.provider !== "synthetic") throw Error("Local model required");
              const start = await page.evaluate(() => performance.now());
              const t = performance.now();
              const reply = await call("cmd", {
                key,
                cmd: { type: "prompt", message: "Return the synthetic stream." },
              });
              if (!reply.ok) throw Error(reply.error);
              const read = async () => {
                let elapsed;
                do {
                  await wait(125);
                  const { data } = await call("cmd", { key, cmd: { type: "get_state" } });
                  elapsed = performance.now() - t;
                  if (!data.isStreaming && data.messageCount > n) return Math.round(elapsed);
                } while (elapsed < 90000);
                throw Error("No settlement");
              };
              const [server] = await Promise.all([
                read(),
                page
                  .getByText("Synthetic reply segment 199.", { exact: false })
                  .first()
                  .waitFor({ state: "attached", timeout: 90000 }),
              ]);
              const end = await page.evaluate(
                () =>
                  new Promise((r) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now()))),
                  ),
              );
              await wait(1500);
              const tasks = await page.evaluate(
                (start) => window.lags.filter(([t]) => t >= start).map(([, d]) => d),
                start,
              );
              console.log({
                n,
                server,
                ui: Math.round(end - start),
                worst: Math.max(0, ...tasks),
                longTasks: tasks.length,
              });
            }
          } finally {
            await browser.close();
          }
        } else {
          let active = 0;
          for (const count of [1, 4, 8]) {
            while (active < count) {
              const key = "live" + active++;
              await call("bridge", {
                key,
                cwd,
                args: ["--offline", "--no-approve", "--model", "synthetic/fixture"],
              });
              const state = await call("cmd", { key, cmd: { type: "get_state" } });
              if (state.data?.model?.provider !== "synthetic")
                throw Error("Missing local model " + JSON.stringify(state).slice(0, 200));
            }
            const readers = await Promise.all(
              Array.from({ length: count }, async (_, i) => {
                const r = await fetch(base + "/api/events?key=live" + i, {
                  signal: AbortSignal.timeout(30000),
                });
                const iter = r.body.pipeThrough(new TextDecoderStream()).getReader();
                let pending = "",
                  bytes = 0;
                async function next() {
                  while (!pending.includes("\n\n")) {
                    const { done, value } = await iter.read();
                    if (done) throw Error("No more data");
                    pending += value;
                    bytes += Buffer.byteLength(value);
                  }
                  const pos = pending.indexOf("\n\n"),
                    raw = pending.slice(0, pos);
                  pending = pending.slice(pos + 2);
                  return raw.startsWith("data: ") ? JSON.parse(raw.slice(6)) : {};
                }
                while ((await next()).type !== "snapshot") {}
                bytes = 0;
                return async () => {
                  const start = performance.now();
                  const ack = await call("cmd", {
                    key: "live" + i,
                    cmd: { type: "prompt", message: "Return the synthetic stream." },
                  });
                  if (!ack.ok) throw Error(ack.error);
                  let deltas = 0,
                    first;
                  try {
                    while (true) {
                      const e = await next();
                      if (e.type === "message_update") {
                        deltas++;
                        first ??= performance.now();
                      }
                      if (e.type === "message_end" && e.message?.stopReason === "error")
                        throw Error(e.message.errorMessage);
                      if (e.type === "agent_end")
                        return {
                          first: Math.round(first - start),
                          ms: Math.round(performance.now() - start),
                          deltas,
                          bytes,
                        };
                    }
                  } finally {
                    await iter.cancel();
                  }
                };
              }),
            );
            await mem();
            const results = await Promise.all(readers.map((read) => read()));
            console.log(count, results, await mem());
          }
        }
      } finally {
        fixture.close();
        fixture.closeAllConnections();
      }
    } else if (process.argv[2] === "ui") {
      const { chromium } = await import("playwright-core");
      for (const [id, n] of [
        [3, 1000],
        [2, 350],
        [1, 40],
      ])
        await seed(id, n);
      const browser = await chromium.launch({ channel: "msedge", headless: true });
      try {
        const page = await browser.newPage({
          reducedMotion: process.argv.includes("--reduced") ? "reduce" : "no-preference",
          viewport: { width: 1440, height: 900 },
        });
        await page.route("**/*", (route) =>
          route
            .request()
            .url()
            .startsWith(base + "/")
            ? route.continue()
            : route.abort(),
        );
        page.on("pageerror", (e) => console.error(e.message.slice(0, 130)));
        await page.addInitScript(() => {
          window.lags = [];
          new PerformanceObserver((batch) =>
            window.lags.push(...batch.getEntries().map((e) => [e.startTime, e.duration])),
          ).observe({ type: "longtask" });
        });
        await page.goto(base);
        console.log("Edge", browser.version());
        await page.waitForSelector(".session-open", { timeout: 15000 });
        await wait(2000);
        for (const [id, n] of [
          [1, 40],
          [2, 350],
          [3, 1000],
          [1, 40],
          [2, 350],
          [3, 1000],
        ]) {
          const button = page
            .locator(".session-open")
            .filter({ hasText: "Profile chat " + id })
            .first();
          await button.scrollIntoViewIfNeeded();
          const start = await page.evaluate(() => performance.now());
          await button.click({ timeout: 15000 });
          await page
            .getByText("Response " + id + " item " + (n - 1), { exact: false })
            .first()
            .waitFor({ state: "attached", timeout: 60000 });
          const ms = await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now()))),
              ),
          );
          await wait(1500);
          console.log(
            JSON.stringify({
              n,
              ms: Math.round(ms - start),
              ...(await page.evaluate((start) => {
                const tasks = window.lags.filter(([t]) => t >= start).map(([, d]) => d);
                return {
                  nodes: document.querySelectorAll(".transcript-list *").length,
                  heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576),
                  longTasks: tasks.length,
                  worst: Math.round(Math.max(0, ...tasks)),
                };
              }, start)),
            }),
          );
        }
      } finally {
        await browser.close();
      }
    } else {
      console.log("baseline", await mem());
      const files = [];
      for (let i = 0; i < 16; i++) files.push(await seed(i, 350));
      const time = async (fn) => {
        const t = performance.now();
        await fn();
        return Math.round(performance.now() - t);
      };
      const repeat = async (fn) => {
        const result = [];
        for (let i = 0; i < 5; i++) result.push(await time(fn));
        return result;
      };
      let active = 0;
      for (const count of [1, 4, 8, 16]) {
        const times = [];
        while (active < count) {
          const key = "chat" + active,
            sessionPath = files[active++];
          times.push(
            await time(async () => {
              await call("bridge", { key, cwd, sessionPath, args: ["--offline", "--no-approve"] });
              const state = await call("cmd", { key, cmd: { type: "get_messages" } });
              if (state.data?.messages?.length !== 350)
                throw Error("Transcript missing " + JSON.stringify(state).slice(0, 90));
            }),
          );
        }
        await wait(500);
        console.log("sessions", count, "open", times, await mem());
        console.log(
          "concurrent reads",
          await repeat(() =>
            Promise.all(
              Array.from({ length: count }, (_, i) =>
                call("cmd", { key: "chat" + i, cmd: { type: "get_messages" } }),
              ),
            ),
          ),
          await mem(),
        );
      }
      for (let i = 0; i < active; i++) await call("bridge?key=chat" + i, undefined, "DELETE");
      await wait(2000);
      console.log("released", await mem());
      for (let i = 16; i < 256; i++) {
        if ([16, 64].includes(i))
          console.log("list", i, bytes, await repeat(() => call("sessions")), await mem());
        await seed(i, 350);
      }
      console.log("list", 256, bytes, await repeat(() => call("sessions")), await mem());
      console.log("usage", await time(() => call("usage")), await time(() => call("usage")), await mem());
    }
  } finally {
    if (proc.exitCode === null && proc.signalCode === null) {
      const exited = once(proc, "exit");
      proc.kill();
      await exited;
    }
    if (dirname(resolve(root)) === resolve(tmpdir()) && basename(root).startsWith("omg-profile-"))
      await rm(root, { recursive: true, force: true, maxRetries: 4 });
  }
}
