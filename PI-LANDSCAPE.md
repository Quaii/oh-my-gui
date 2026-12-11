# Pi desktop landscape — how three existing GUIs connect to Pi

Read-only analysis of three public projects (2026-12-11), to sanity-check the `tauri-pi`
migration approach and find features worth adopting. Sources: READMEs, file trees and
key source files fetched from GitHub; nothing was executed. License note at the end.

| Project | Stars | Stack | How it runs Pi |
| --- | --- | --- | --- |
| [justhil/pi-app](https://github.com/justhil/pi-app) ("pi Desktop") | 430 | Electron 43 + React + Zustand | **Pi SDK in one utility-process worker per session**; bundles its own SDK, can switch to a globally installed pi; optional WSL worker |
| [vastsa/PI-Desktop](https://github.com/vastsa/PI-Desktop) | 8,544 | Electron + Rust host-core + pnpm monorepo | **Pi SDK (pinned `@earendil-works/pi-*` 1.8.0) inside a bundled Node sidecar** (`ELECTRON_RUN_AS_NODE`), speaking a **custom stdio host protocol**, not pi RPC |
| [abcwyc/pi-agent-desktop](https://github.com/abcwyc/pi-agent-desktop) ("Pi Agent") | 976 | **Tauri + Next.js server + bundled Node** — a fork of [agegr/pi-web](https://github.com/agegr/pi-web) | **Pi SDK in-process** in the Next.js server (`createAgentSessionFromServices`, `SessionManager`, `SettingsManager`); `startRpcSession` is their wrapper name, the browser talks HTTP/SSE with RPC-shaped commands |
| **ours (tauri-pi)** | — | Tauri + Vite/React + Node server | **Pi CLI as an RPC subprocess** (`pi --mode rpc`, JSONL), the pattern documented in pi's `docs/rpc.md` |

## What this means for our architecture

All three embed the SDK; we are the only RPC-subprocess design. Both are legitimate —
pi's docs recommend SDK for in-process Node hosts and RPC for isolated clients. Honest
trade-offs:

**SDK buys things RPC does not expose:**
- Tool-call hooks → their own Allow/Ask/Deny **permission layers** (pi itself has no
  approval modes; vastsa's `turn-permissions.ts` and pi-app's guards are app-built).
- `navigateTree` with labels/summaries, `SessionManager` tree surgery (pi RPC only
  exposes reads + fork/clone).
- `pi.registerProvider()` → pi-app's **virtual `router/<id>` models**.
- Custom extension UI contexts, subagent extensions loaded into the session
  (abcwyc ships `createSubagentExtension`; vastsa has SDK-level subagent definitions).

**RPC buys:**
- Process isolation: a pi crash cannot take down the server; no SDK version lock-in —
  we work with whatever pi the user installed (they must bundle and version-lock the
  SDK; abcwyc even ships daily sync automation and whole-build signed updates to keep
  `pi + pi-web + desktop` consistent).
- A much smaller host surface: no `SessionManager`/`SettingsManager` internals to track.
- The ecosystem fills the gaps: a user-installed `pi-permissions` package implements
  approval rules as an extension, and its questions reach us as `extension_ui_request`
  dialogs we already render. Same for subagents (`pi-subagents`). This matches the
  owner's decision: capabilities come from packages the user chooses.

**Verdict (superseded by owner decision, 2026-12-11): switch to the Pi SDK in-process.**
The trade-offs below remain the honest record: RPC is the loosest coupling, but the owner
chose SDK parity with the reference apps — deeper control (tree navigation, extension
hooks, future orchestration) and one shared codebase with the pi ecosystem. The SDK runs
inside our existing Node server (`server/src/sdk-bridge.ts`), keeping the command-shaped
contract so the web interface is unchanged. Auxiliary classifier/suggestion/slash calls
still use the RPC subprocess (`server/src/pi.ts`) and migrate next.

## Feature-by-feature findings

### Model routing (pi-app `model-routers.ts`) — we already have the core
Virtual models `router/<id>` registered via the SDK; a classifier model picks a branch
per request. Extras beyond our current routing (`server/src/classifier.ts` + control
routing): `classifyEachMessage` toggle (they note switching models loses the prompt
cache), `afterEdit` (switch model once after the first edit/write), `retryOn` (retry a
failed request on a different model), fallback target. Stored in
`<agentDir>/pi-desktop-routers.json`. **Adoptable server-side over RPC** — our router
already classifies before `prompt` and calls `set_model`; afterEdit/retryOn are honest
extensions of that. No SDK needed.

### "Persona purge" (pi-app `agent-purge.ts`) — do not adopt
Despite the name this is not persona management. It is a **refusal-evasion toolkit**:
scrubbing prior soft-refusal turns and "compaction safety clauses" from history before
send, a "red-line lexicon" cipher tier, synthetic history wrapping, relaying assistant
text through a virtual tool to unwrap filters, and automatic escalated retries on
policy errors/empty output. We will not recreate this feature. (Our persona feature
from OMP is simply removed in the migration; pi has no native personas.)

### Prompt/content system (pi-app `pi-prompt-catalog.ts`) — worth adopting
A **context transparency catalog**: everything that can enter the system context,
categorized (`pi_builtin`, `agents_context`, `prompt_template`, `plugin_inject`), with
path, editability and an "in system context" flag. Context files are collected from the
global agent dir **and the cwd ancestor chain** (AGENTS.md/CLAUDE.md), matching pi's
loader. We already have `contextFiles()` for project/user scopes; extending it to the
ancestor chain and showing templates/plugin-injected prompts would give the same
"what does the model actually see" panel. Good Phase 3/4 candidate.

### Package marketplace (pi-app `pi-package-search.ts`) — validates our option B
They search **exactly** `https://registry.npmjs.org/-/v1/search?text=keywords:pi-package <query>`
with weekly downloads, defensive parsing (drop malformed entries), 15 s timeout, and
"only the query text leaves the machine". Install remains `pi install npm:<name>`.
Our planned marketplace backend is the same design; their parse/timeout discipline is
worth copying. Stars/curation stay a later enrichment (owner decision).

### Extension settings & UI adapters (pi-app adapter system) — the pattern to adopt
Declarative `adapter.json` per npm package, **no per-plugin code in the app**:
- `match.names` claims packages; `config.configFile` + a **generic form** renders the
  extension's own config file (e.g. pi-subagents' `config.json`).
- `toolCard` templates render tool output/details; a shared dialog host maps extension
  UI; slash semantics (`notify`, `config-page`, …); optional side panels.
- Three override layers: built-in < `~/.pi/desktop/adapters/` < project
  `.pi/desktop/adapters/`, whole-file replacement by package name — extension authors
  can fix adapters without an app release.
This is precisely our "properly handle installed package settings" work item. Over RPC
we can implement the same idea: package detection (`pi list`/settings.json), config-file
forms through the guarded editor, tool cards from tool events, dialogs from
`extension_ui_request`, commands from `get_commands`. Phase 4 should follow this
declarative pattern instead of hardcoding per-package panels.

### Repository at a glance (pi-app status bar + Review + `github-status.ts`)
The "glance" is composed of: status bar **branch + uncommitted count + ahead/behind**,
a branch picker (search/switch/create, stash-when-overwritten, warns if a session is
running), **Review scoped to turn / session / whole working tree** with per-hunk
staging and line comments fed back to the composer, and **GitHub PR state** for the
branch (checks passing/failing/pending, review decision, mergeable state, labels,
discussion) via a token. We already have repo activity (issues/contributors via `gh`)
and file-change trees; the adoptable deltas are git status counts + ahead/behind in the
header, turn/session-scoped review, and PR checks via `gh api`. Hunk staging is a
larger editor feature — optional later.

### vastsa/PI-Desktop specifics (owner questions)
- **Plugins: custom platform, not pi packages.** `.piplug` packages / marketplace extend
  the *desktop* (commands, panels, floating widgets, work-panel views, themes, resident
  services, message bus) *and* the agent (tools, skills, completion, MCP). "pi
  Extensions" are one capability type among many. Plugin consent gates exist
  (`plugin-fs-consent`, `plugin-desktop-consent`), i.e. third-party code runs with
  granted permissions — the same trust model as pi packages, plus a desktop API.
- **Orchestration:** two app-built levels over the SDK — subagents (own context,
  report back; definitions in `agent-runtime`, role bundles per mode) and a **Session
  Orchestrator** delegating to full parallel Worker Sessions (each a normal inspectable
  session). Agent/Plan/Goal "modes" are policy bundles (tools, subagents, prompts),
  not pi features.
- **Permissions:** their own Allow/Ask/Deny layer around SDK tool hooks
  (`packages/agent-host/src/turn-permissions.ts`); LAN WebUI devices inherit the
  session's mode. pi itself still has none — confirming our trust+tools display is the
  honest native surface.
- The "IO.net" impression: docs live at `pi-docs.aiuo.net`, community is r/AIUO /
  Linux.Do; the README is candid about heavy AI-assisted development. Nothing in the
  repo itself is deceptive, but it is a **platform** play (LGPL-3.0, custom plugin
  runtime, Rust core) far beyond our scope. We take ideas, not code.

### abcwyc/pi-agent-desktop specifics
Architecturally our closest sibling (Tauri + local Node server + web UI, loopback with
per-process token, `~/.pi/agent` shared with the CLI). Notable extras: scheduled
prompt tasks (cron, read-only tools by default, catch-up after sleep), Git worktree
switching, session import, and a disciplined **upstream sync pipeline** (daily pi/pi-web
release checks, fork-ownership boundary intersection, signed whole-build updates only).
Lesson for us: pin and test against a known pi version, and update runtime+UI together
in releases rather than patching components in place.

## Recommendations folded into the migration

1. ~~Keep the RPC subprocess bridge~~ → **SDK in-process bridge landed** (owner decision);
   command contract preserved, auxiliary calls migrate next.
2. Marketplace: npm `keywords:pi-package` search (validated by pi-app), defensive
   parsing + timeout; install via `pi install`. Stars/curation later.
3. Extension settings: declarative adapter-style handling (config-file forms via the
   guarded editor, generic tool cards/dialogs, no per-package hardcoding).
4. Routing: consider `afterEdit` / `retryOn` / per-message-classification toggle as
   server-side enhancements of the existing classifier routing.
5. Context catalog: extend context files to the cwd ancestor chain + templates +
   package-injected prompts, with editability flags.
6. Repo at a glance: branch/dirty/ahead-behind header, turn/session review scopes, PR
   checks via `gh`. Optional later: hunk staging.
7. Do not adopt: agent-purge (refusal evasion), custom desktop plugin platforms,
   app-owned approval modes presented as native policy.

## Licenses (if any code is ever adapted)

pi-app: MIT. abcwyc/pi-agent-desktop: MIT at root, bundled components keep their own
licenses (pi-web upstream). vastsa/PI-Desktop: **LGPL-3.0** — do not copy code into this
repository; ideas only. Any adapted asset/code must be recorded in `ASSET-CREDITS.md`
per project rules.
