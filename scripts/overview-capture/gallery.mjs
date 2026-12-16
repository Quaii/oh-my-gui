// Local, fictional project data for screenshots of the built web app.
// No Pi process, personal workspace, provider login or network requests are needed.
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";

const atlas = "C:/Work/Atlas";
const projects = ["Atlas", "Workbench"].map(name => ({
  id: name.toLowerCase(), name, path: "C:/Work/" + name,
}));
const sessions = [
  ["Import CSV files", atlas, "Review the CSV parser and cover edge cases."],
  ["Prepare the next release", atlas, "Draft release notes for the new importer."],
  ["Keyboard shortcuts", projects[1].path, "Check the shortcuts for conflicts."],
  ["Review settings copy", atlas, "Tighten the labels on the settings page."],
  ["Activity panel", projects[1].path, "Show which conversations are running."],
  ["Sprint notes", "C:/Work", "Collect the decisions from planning."],
].map(([name, cwd, preview], i) => ({
  path: name, name, cwd, preview, messageCount: 4, updatedAt: new Date(Date.now() - i * 60000).toISOString(),
}));
const models = [{ provider: "openai", id: "gpt-5.4", name: "GPT-5.4", reasoning: true, contextWindow: 272000 }];
const source = `import { parseCsv } from "./parser";

export function loadRows(csv: string) {
  const rows = parseCsv(csv);
  return rows.filter(hasContent);
}

function hasContent(row: string[]) {
  return row.some(cell => cell.trim());
}
`;

const read = (file, id, text) => [
  { role: "assistant", content: [{ type: "toolCall", id, name: "read", arguments: { path: file } }] },
  { role: "toolResult", toolCallId: id, toolName: "read", content: [{ type: "text", text }] },
];
function conversation(scene) {
  const importer = read("src/import.ts", "import", source);
  const spec = read("tests/import.test.ts", "spec", 'it("reads the header", () => {\n  expect(loadRows("a,b")).toEqual([["a", "b"]]);\n});');
  const user = content => ({ role: "user", content });
  const reply = content => ({ role: "assistant", content });
  if (scene === "project-activity") return [
    user("Where do we skip blank rows?"),
    ...importer,
    reply("`hasContent` drops rows with no text."),
  ];
  if (scene === "project-files") return [
    user("How do we keep empty cells but drop blank rows?"),
    ...importer,
    reply("Filter the rows, leaving the cells in each row untouched. That’s what `loadRows` does in `src/import.ts`.\n\n| CSV row | Result |\n| --- | --- |\n| `Paris,,France` | Keep all three cells |\n| `,,France` | Keep both leading blanks |\n| `,,` | Skip the row |\n\n**Why this matters**\n\nRemoving empty cells would put France in the wrong column. A row with no values at all can safely be skipped."),
  ];
  return [
    user("Which CSV cases should we cover before we ship?"),
    ...importer, ...spec,
    reply("I’d add these cases to `tests/import.test.ts`.\n\n| Case | Expected result |\n| --- | --- |\n| Quoted commas | Keep the comma inside the field |\n| Empty cells | Preserve column positions |\n| Trailing blank line | Skip the empty row |\n| Escaped quotes | Read a pair of quotes as one |\n\nStart with **empty cells**. A missing value can silently shift the rest of the row."),
  ];
}

function sample(url) {
  switch (url.pathname) {
    case "/api/model-config": return { providers: [], apis: [] };
    case "/api/providers": return { providers: [
      ["openai-codex", "OpenAI Codex", "ChatGPT"],
      ["openai", "OpenAI"],
      ["github-copilot", "GitHub Copilot", "GitHub"],
      ["anthropic", "Anthropic"],
      ["google", "Google"],
      ["openrouter", "OpenRouter"],
    ].map(([id, name, login]) => ({
      id, name, authenticated: false, oauth: !!login, apiKey: !login,
      usingOAuth: false, loginLabel: login || name, extension: false,
    })) };
    case "/api/permissions": return { trust: { stored: true, default: "ask", requiresDecision: false } };
    case "/api/activity": return { schedules: [], objectives: [], events: [], runs: [] };
    case "/api/bootstrap": return { cwd: atlas, sessions, allSessions: sessions, control: { projects } };
    case "/api/sessions/running": return { paths: [sessions[1].path] };
    case "/api/overview": return { work: sessions.slice(0, 2).map((session, i) => ({ session, running: i === 1 })) };
    case "/api/runtime": return { bridges: [], maxConcurrency: 3 };
    case "/api/file": return { path: atlas + "/src/import.ts", roots: [atlas], version: "sample", content: source };
    case "/api/files": {
      const dir = url.searchParams.get("path") || atlas;
      const names = dir.endsWith("/src") ? ["import.ts", "parser.ts", "types.ts"] : ["src", "tests", "package.json", "README.md"];
      const entries = names.map(name => ({ name, path: dir + "/" + name, directory: !name.includes(".") }));
      return { path: dir, roots: [atlas], entries, total: entries.length, nextOffset: null };
    }
    default: return { ok: true, data: { models, levels: ["low", "medium", "high"] }, paths: [], accounts: [] };
  }
}

const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml",
  ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2",
};

export async function startGallery(dist) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/api/events") {
      const state = {
        model: models[0], sessionId: "atlas-import", toolPolicy: { mode: "ask", planning: false }, thinkingLevel: "medium", sessionName: sessions[0].name, sessionFile: sessions[0].path,
        contextUsage: { percent: 12, tokens: 32640, contextWindow: 272000 },
      };
      const messages = conversation(req.headers["x-scene"]).map((message, i) => ({ ...message, timestamp: i + 1 }));
      const snapshot = JSON.stringify({ type: "snapshot", state, messages });
      res.writeHead(200, { "Content-Type": "text/event-stream" }).write("data: " + snapshot + "\n\n");
    } else if (url.pathname.startsWith("/api/")) {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(sample(url)));
    } else {
      const asset = ["/", "/settings"].includes(url.pathname) ? "/index.html" : url.pathname;
      const type = mime[path.extname(asset)];
      const bytes = type && await readFile(path.join(dist, asset)).catch(() => null);
      if (bytes) res.writeHead(200, { "Content-Type": type }).end(bytes);
      else res.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { origin: "http://127.0.0.1:" + server.address().port, close: () => server.close() };
}
