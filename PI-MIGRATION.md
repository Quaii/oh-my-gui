# Pi migration audit and plan

Branch `tauri-pi` retargets this frontend from Oh My Pi (OMP) to Pi
(`@earendil-works/pi-coding-agent`). The interface and design stay as they are; the backend
changes runtime, and controls adjust to what Pi actually supports. `tauri` remains the OMP
branch; `web-baseline` refs stay untouched.

Status: **All phases landed (1–6): SDK bridge, config/data, control surface, packages/marketplace, desktop, docs + overview-image pipeline.** Decisions resolved.
Everything below was verified against the locally installed runtimes and live sources on
2026-12-11, not assumed.

## Verified runtime facts

| | OMP (current target) | Pi (new target) |
| --- | --- | --- |
| Installed version | `omp/19.4.6` (`%LOCALAPPDATA%\omp\omp.exe`) | `1.9.1` (`@earendil-works/pi-coding-agent`, npm global) |
| Agent directory | `~/.omp/agent` | `~/.pi/agent` |
| Directory override | `PI_CODING_AGENT_DIR` (already honored in `server/src/sessions.ts`) | `PI_CODING_AGENT_DIR`, `--agent-dir` |
| Global config | `config.yml` (YAML, 615 audited fields) | `settings.json` (JSON, 62 top-level schema properties) |
| Model config | `models.yml` | `models.json` + pi.dev model catalog overlay |
| MCP config | `mcp.json` | `mcp.json` (same `mcpServers` shape, plus `exposure`/`toolExposure`/`auth`) |
| Auth | RPC `login`/`logout` commands | `auth.json`; `pi auth login/logout/check` CLI (login needs an interactive terminal) |
| Sessions | JSONL tree under `agent/sessions` | JSONL tree v3, `sessions/--<path>--/<timestamp>_<id>.jsonl` — same lineage |
| RPC modes | `rpc`, `rpc-ui` | `rpc` only (plus `text`, `json`) |
| Startup handshake | `ready` record, `negotiate_protocol` → v2 lossless frames | **No `ready` record, no negotiation** (verified in `dist/modes/rpc/rpc-mode.js`) |
| Working dir flag | `--cwd` | none — use the spawned process `cwd` |
| Permissions | approval modes (`--approval-mode`, `--yolo`) | **No approval modes.** OS-level permissions + project trust (`--approve`/`--no-approve`, `trust.json`, `defaultProjectTrust`) |
| Packages | `omp plugin …` + marketplaces | `pi install/remove/list/update`, npm/git/local sources, pi.dev gallery |
| Extension UI | `extension_ui_request` (rich) | `extension_ui_request`: `confirm`, `select`, `input`, `editor`, `notify` |

Pi RPC reference: installed `docs/rpc.md`, `docs/rpc-commands.md`, `docs/json.md`,
`docs/settings.md`, `docs/packages.md`, `docs/security.md`, and
`https://pi.dev/schemas/settings.schema.json` (cached copy in `.tmp/pi-audit/`).
A comparative study of three existing Pi GUIs (connection patterns, marketplace,
extension adapters, routing) is in [PI-LANDSCAPE.md](PI-LANDSCAPE.md); it validates the
RPC-subprocess approach and the npm-search marketplace choice.

## RPC command mapping

Commands the GUI/server actually uses today (from `CAPABILITIES.md` and `server/src`,
`web/src` call sites). "Same" means the command exists in Pi with compatible semantics;
deltas are noted.

### Works on Pi (same or near-same)

| Command | Notes for Pi |
| --- | --- |
| `prompt` | Adds `disposition` (`started`/`queued`/`handled`) and `streamingBehavior` (`steer`/`followUp`). Prompt during streaming without `streamingBehavior` is an error. |
| `steer`, `follow_up` | Same; images supported; extension commands not allowed here. |
| `abort`, `clear_queue` | `clear_queue` returns queued texts — use for Esc/stop-and-restore flows. |
| `new_session` | Supports `parentSession`; returns `cancelled`. |
| `get_state` | No fast/slow mode, no goal/todo fields. `sessionName` present. |
| `get_messages` | Full history only (no paging command). |
| `get_entries` | Durable `since` cursor + `leafId` — replaces OMP paging for stable history. |
| `get_tree` | Same tree shape; no `navigate_tree`/`set_label`/`branch` RPC (below). |
| `set_model`, `cycle_model`, `get_available_models` | Full Model objects; costs per million tokens. |
| `set_thinking_level`, `cycle_thinking_level`, `get_available_thinking_levels` | Levels `off…max`; `xhigh`/`max` only when the model supports them. |
| `set_steering_mode`, `set_follow_up_mode` | Same. |
| `compact`, `set_auto_compaction` | `compact` accepts `customInstructions`; returns usage/estimate. |
| `set_auto_retry`, `abort_retry` | Same. |
| `bash`, `abort_bash` | Same, incl. `excludeFromContext` and streamed `bash_execution_update`. |
| `get_session_stats` | Same tokens/cost, plus `contextUsage`. |
| `export_html` | Same. |
| `switch_session` | Returns `cancelled`. |
| `fork`, `clone`, `get_fork_messages` | `clone` is new relative to current GUI usage. |
| `get_last_assistant_text` | Same. |
| `set_session_name` | Same; `--name` at launch. |
| `set_editor_text` | Exists in Pi RPC types. |
| `get_commands` | **Rename** from OMP `get_available_commands`; returns extension/prompt/skill commands with `sourceInfo`. |

### OMP-only — no Pi equivalent (hide or replace the control)

| OMP command(s) | GUI surface today | Pi replacement |
| --- | --- | --- |
| `negotiate_protocol`, `ready` handshake, v2 frames | `server/src/omp.ts`, `rpc-frames.ts` | Drop negotiation; plain JSONL. Keep frame-size guards. |
| `set_ask_dialog`, `rpc-ui` mode | bridge startup, native questions | Pi `extension_ui_request` (`confirm`/`select`/`input`) covers questions; no opt-in flag. |
| `set_event_filter`, `set_subagent_subscription` | Settings → Transport controls | Remove panel; Pi streams full events. |
| `set_host_tools`, `set_host_uri_schemes` | Settings → GUI host integration | Remove; no host-tool registration in Pi RPC. |
| `get_subagents`, `get_subagent_messages`, `steer_subagent`, `cancel_subagent` | Workspace agent roster/cards | Remove (subagents exist only as third-party Pi packages). |
| `live_start/connect/stop/mute`, `dictation_start/stop` | Composer voice controls | Remove native voice; host-side dictation could stay as a pure frontend feature later. |
| `predict_word`, `predict_word_feedback` | Composer ghost text | Remove. |
| `btw`, `btw_cancel`, `get_btw_history` | Session workflows → side questions | Remove. |
| `set_fast_mode`, `set_slow_mode` | Composer + Settings → Session | Remove; fast mode concept does not exist in Pi. |
| `goal`, `set_todos`, `todo_update` events | Session workflows, task plan | Remove native goal/todo controls; agent task lists remain whatever the transcript shows. |
| `set_interrupt_mode`, `set_cache_warming`, `get_session_lease` | Session workflows → execution | Remove RPC controls; `cacheWarming` is a Pi *setting*, not an RPC command. |
| `open_session` | Session workflows | Use `switch_session`. |
| `branch`, `navigate_tree`, `set_label`, `abort_branch_summary`, `get_branch_messages` | Session workflows → branches/checkpoints | Pi RPC exposes tree reads + `fork`/`clone`; the SDK also has `navigateTree`/`appendLabelChange`, so the bridge implements `navigate_tree`/`set_label` on top (used by regenerate/edit/restore). No branch-summary abort command. |
| `get_messages_page` | snapshot paging | Use `get_messages` / `get_entries?since`. |
| `abort_and_prompt`, `abort_and_restore_queue`, `remove_queued_message`, `promote_queued_message` | Composer queue | Compose from `clear_queue` + `abort` + `prompt`/`steer`. |
| `get_login_providers`, `login`, `get_logout_accounts`, `logout` | Settings → Provider accounts | In-GUI API-key entry writing `auth.json`; `pi auth check/logout` CLI for verification/removal. No OAuth/Radius flows. |
| `routing_decision`, `session_info_changed`, subagent events | transcript/runtime reducers | Ignore unknown events gracefully; verify Pi event set against `docs/json.md`. |

## CLI mapping (server shell-outs)

| OMP CLI used today | Pi equivalent |
| --- | --- |
| `omp plugin list/discover --json` | `pi list` (no `--json` today; parse or read `settings.json` `packages`) |
| `omp plugin install/uninstall/enable/disable/upgrade` | `pi install <source> [-l]`, `pi remove <source> [-l]`, `pi update [source]`; enable/disable via `pi config` TUI or settings resource filters (`extensions`/`skills` arrays with `!`/`+`/`-` patterns) |
| `omp plugin marketplace list/add/remove/update`, `install-from-marketplace` | No marketplace CLI. Catalog comes from the Pi package gallery / npm (below); install is `pi install npm:<name>` |
| `omp … --help` native operations tree (`native-operations.ts`) | Pi CLI is much smaller: `install/remove/uninstall/update/list/config/auth/mcp`. The generic help-driven native operations runner can stay but advertises far fewer commands. |
| `omp --version` | `pi --version` |
| `--profile`, `--approval-mode`, `--yolo`, `--cwd` launch flags | None. Trust: `--approve`/`--no-approve`; tools: `--tools`/`--exclude-tools`; dir: spawn `cwd`. `shared/launch-args.ts` validation and `shared/permissions.ts` need rework. |

## Settings, data and permissions

- **Settings UI**: `server/data/settings-ui.json` is generated by parsing the OMP binary
  (`scripts/gen-settings-ui.mjs`). For Pi, generate from
  `https://pi.dev/schemas/settings.schema.json` (62 top-level properties; nested objects like
  `compaction`, `retry`, `terminal`, `notices`, `codemode`). Exclude internal keys
  (`trackingId`, `deviceId`, `lastChangelogVersion`, …). Many OMP tabs (memory, tasks, files,
  most of interaction/appearance) simply do not exist; Pi terminal/TUI settings are
  terminal-only and should be marked as such, not exposed as live GUI controls.
- **Settings writes**: `server/src/settings.ts` currently reads/writes `config.yml` via the
  OMP CLI. Pi: read/write `settings.json` directly, preserving unrelated keys and `.bak`
  backups; project scope is `.pi/settings.json` (trust-gated).
- **Models**: `server/src/model-config.ts` (YAML `models.yml`) → `models.json`
  (`docs/models-configuration.md`). Provider API list differs; Pi bundles a model catalog
  refreshed from pi.dev (`pi update --models`).
- **MCP**: `mcp.json` shape is close enough that `McpPanel` mostly carries over; OAuth
  sign-in is `pi mcp login <server>` (terminal). Respect Pi's `exposure`/`toolExposure`.
- **Skills**: Pi discovers `skills/` dirs and `skills` settings entries; no `skills.lock.json`
  or skillshare. `server/src/skills.ts` and the skills panel need retargeting; `/skill:name`
  commands come from `get_commands`.
- **Sessions**: same JSONL tree lineage (v3). `sessions.ts` parser should work against
  `~/.pi/agent/sessions`; verify header/entry fixtures. `--no-session` rejection logic stays.
- **Permissions**: Pi does not ask per tool call. The authoritative display becomes project
  trust state (`trust.json`, `defaultProjectTrust`) + enabled tool selection
  (`defaultTools`, `--tools`/`--exclude-tools`). `shared/permissions.ts` approval modes and
  the permissions panel must be replaced, not faked. Loading a screen still must not change
  trust or permissions.
- **Context files**: `AGENTS.md`/`CLAUDE.md` discovery matches; project dirs become `.pi/`
  (prompts, settings, mcp) instead of `.omp/`. `SYSTEM.md`/`SYSTEM_TEMPLATE.md` are OMP
  concepts — Pi uses `--system-prompt`/`--append-system-prompt`.
- **Personas / persona extension**: OMP-only; remove from the management UI.

## Marketplace (Pi packages)

Verified facts:

- The Pi package gallery at `https://pi.dev/packages` lists **5,441 packages**
  ("1-50 / 5441", 109 pages × 50). This matches the ~5,438 figure motivating this task.
- Gallery supports `?sort=downloads|recent|name`, `?type=extension|skill|theme|prompt`,
  text search, and `?page=N`. Cards carry structured `data-package-*` attributes (name,
  downloads, date, types, search text, preview status). **No public JSON API**; sequential
  page fetches hit a WAF (403 on `?page=2` during probing). Scraping all 109 pages live
  from the app server is fragile.
- npm registry search `keywords:pi-package` is a stable public JSON API: **15,190** matches
  (superset of the curated gallery), with versions, dates, descriptions, repo links, and
  download counts via `api.npmjs.org/downloads`. No star counts; GitHub stars need the
  GitHub API (rate-limited without a token).
- Install target is always `pi install npm:<name>` (or git/local). The gallery's `pi-package`
  keyword + `pi` manifest is what makes a package loadable.

Options for the in-app marketplace catalog:

| Option | Source | Pros | Cons |
| --- | --- | --- | --- |
| A. Mirror pi.dev gallery | server-side scrape of 109 pages, cached | Exactly the curated gallery incl. types/previews | WAF 403s, HTML drift, slow refresh |
| B. npm registry search | `keywords:pi-package` + downloads API | Stable JSON, live sorting by downloads/recent/name, no infra | Superset (uncurated), no type split without fetching manifests, no stars |
| C. Own registry repo (owner's suggestion) | scheduled GitHub Action builds `packages.json` from npm (+ optional gallery/GitHub enrichment), app fetches raw JSON | Fast, stable, can add stars/types/rankings; app stays simple | New repo + Action to own; freshness depends on schedule |

Recommendation: **B first** (works immediately, honest data), with **C as the enrichment
path** later for stars/curated types — the Action can merge npm search, gallery
metadata, and GitHub stars into one cached `packages.json`. Owner chose B now, C later.
"Recently published" = npm `date`/gallery `recent`; "filter by stars" only exists via C
(or live GitHub API for a visible page of results).

## Desktop impact

- `desktop-setup.ts` no longer downloads a runtime binary: the Pi SDK is bundled in-process and
  always available. Setup verifies the SDK and probes the optional Pi CLI (`PI_BIN` override,
  Homebrew/Linuxbrew/system/per-user paths). The old `build.stencil.so` fetch, `ompTarget`,
  `validateOmpBuild`, `needsStableOmp` and `installDesktopOmp` are removed.
- `desktop-installer.ts` runtime step is `"pi"` (verify bundled SDK + optional CLI); legacy `omp`
  install-folder detection is kept only for migrating old copies. Internal `OMP_DESKTOP_*` env
  names and the tray id are app plumbing shared with the Rust shell and stay to avoid breaking the
  native contract.
- `scripts/prepare-desktop.mjs` externalizes npm packages (`packages:'external'`, no createRequire
  banner) and ships the real production `node_modules` closure so the SDK's quickjs-wasi/photon
  assets, jiti extension loader and `import.meta.url` resolution work. Single-file bundling broke
  the SDK (duplicate `createRequire`, unresolved wasm); shipping node_modules fixes it.
- Tray, notifications, updates, custom chrome are runtime-agnostic and stay.
- Release checks (`desktop-release-check.mjs`) carry no OMP runtime references; installer progress
  stages are `checks → package → pi → dependencies → files → verify → complete`.

## Phased plan

Each phase: `npm run typecheck`, focused tests, `npm run build` for UI changes; live checks
against the installed Pi with disposable test sessions (adapt `scripts/check-chat.mjs` etc.).

1. **Bridge retarget** — done: `server/src/pi.ts` (spawn `pi --mode rpc`, process `cwd`,
   no negotiation; readiness = first successful `get_state` probe, emitted as `ready`),
   npm/binary runtime discovery (`PI_BIN`, managed desktop path, npm global CLI via node),
   `piArgs()` for node-form installs, startup flow without OMP-only setup commands,
   persona extension removed from startup, host integration and RPC login refused with
   honest errors, `btw` history calls removed, agent dir `~/.pi/agent`, Pi launch-arg
   validation. Verified: typecheck, 142 tests, live smoke (ready/state/commands/stats/
   new_session/shutdown) and server boot against real Pi sessions. Remaining: streaming
   event verification with a live chat (Phase 3), desktop runtime candidates (Phase 5).
2. **Config/data layer** — done: `settings.json` read/write with key preservation, backups
   and prototype-pollution guards; settings UI regenerated from the installed Pi schema
   (90 controls, descriptions/defaults merged from pi's settings reference); `models.json`
   providers with credential-preserving writes (discovery rejected honestly); skills
   discovered through the SDK (`loadSkillsFromDir`, Agent Skills locations, settings paths,
   package skills managed via packages); MCP retargeted to `.pi/mcp.json` with root
   `.mcp.json` kept as a Claude Code import source; permissions replaced by the trust +
   tool-selection surface (`/api/permissions`, rewritten PermissionControl/ToolsPanel);
   built-in tools enumerated from SDK definitions; context files retargeted (AGENTS.md/
   CLAUDE.md/AGENTS.override.md, `.pi/prompts`). Verified: typecheck, 150 tests, live
   settings/config API against the real `~/.pi/agent`.
3. **Control surface** — done: OMP-only surfaces removed (subagents, voice/dictation,
   ghost text, btw side questions, fast/slow mode, goals/todos, personas, host
   integration, transport controls); store/reducer pruned to real Pi events plus
   `queue_update`; Session workflows reduced to Pi tree/fork/clone/label/compact/bash
   with SDK-backed `navigate_tree`/`set_label` added to the bridge; composer queue uses
   `abort`+`prompt` (no `abort_and_prompt`); Provider accounts rewritten as in-GUI
   API-key entry (`auth.json`, literal/$ENV/!command) with authoritative status from the
   live session registry (`get_providers`, includes extension-registered providers);
   usage aggregated from Pi session transcripts (no stats.db), plan usage honestly
   unavailable; overview shows running chats only; native maintenance parses real
   `pi --help` (space-separated flag values, no profiles); RPC catalog regenerated from
   the installed SDK (`scripts/gen-rpc-catalog.mjs`, 33 commands); settings copy/nav
   retargeted (network panel added; tasks/memory/files panels removed); user-facing
   OMP copy replaced with Pi. Verified: typecheck, 145 tests, build, docs:check, live
   `/api/providers` (45 providers incl. extension provider), usage (416 real requests),
   native catalog, capabilities, and disposable-session `set_label`/`navigate_tree`.
   Remaining: rendered dark/light/narrow-pane visual pass (with Phase 6 docs).
4. **Packages/marketplace** — done: `server/src/packages.ts` runs the SDK
   `DefaultPackageManager` in-process (install/remove/update/check-updates with progress
   events, serialized writes, trust gate for project scope); gallery is live npm search
   `keywords:pi-package` with defensive parsing, 15s timeout and best-effort weekly
   downloads (bulk for unscoped, individual for scoped); ExtensionsPanel rewritten
   (search/install/scope dialog, installed list with metadata + per-package update/remove,
   guarded package config.json editor with JSON validation and .bak backup, extension-owned
   settings keys surfaced via ConfigList); OMP marketplace CLI parsing removed. Verified:
   typecheck, 147 tests, build, docs:check, live isolated-agent-dir install → list →
   check-updates → config write/read → remove lifecycle and npm search with downloads.
5. **Desktop** — landed. `desktop-setup.ts` rewritten (bundled SDK always available; optional Pi
   CLI probe; no binary download). `desktop-installer.ts` runtime step `"pi"` via
   `verifyDesktopRuntime`; `shared/install-progress.ts` step `pi`. `prepare-desktop.mjs`
   externalizes packages and ships the production `node_modules` closure (155 MB) plus an SDK
   license notice; removed the deleted persona-extension copy. `DesktopSetup.tsx` step 1 shows
   the bundled SDK version + optional CLI status and drops the download/install flow. DESKTOP.md
   runtime-boundary/setup/installer sections retargeted. desktop-setup tests rewritten for the
   verification flow. Verified: typecheck, 144 tests, build, docs:check, and
   `desktop:prepare` + `desktop:check` (prepared bundle boots the Pi SDK: readiness, private
   session, health, UI assets, clean shutdown). A full live model session inside the native
   WebView and native installer/upgrade acceptance remain unverified per DESKTOP.md limits.
6. **Docs + overview image** — landed. README/DESIGN/AGENTS/DESKTOP/CAPABILITIES runtime
   references retargeted to Pi (removed personas/voice/fast-mode/goals/subagents/subscription-quota
   design paragraphs; composer controls, context cards, plan-usage, installer step and skills
   updated). `omp-runtime` skill (canonical + Claude adapter) retargeted to the SDK bridge.
   `site/index.html` copy retargeted to Pi. CAPABILITIES gained a current-Pi-surface summary
   (33 commands / 90 controls) above the historical OMP audit. New overview-image pipeline
   `scripts/overview-capture/` (seed → gather → render) adapted from pi-app's readme-capture
   overview step: isolated demo git repo + real Pi sessions via SDK `SessionManager` with genuine
   read/edit/bash tool results, real repository facts, `renders/overview.html` + Carbon `base.css`
   reading `window.__DATA__`, offscreen render through system Edge (`playwright-core`) + ImageMagick
   → `site/assets/overview.webp`; `npm run overview:capture`; credited in ASSET-CREDITS. Verified:
   typecheck, 144 tests, build, site:build (overview asset included), docs:check, the pipeline
   end-to-end (rendered image inspected), and a rendered visual pass on the real built app served
   by the Pi SDK server — Providers (real Pi provider list), Appearance light (Paper) and dark
   (Carbon), 700px narrow collapse, and Home with honest empty states + real recent chats.
   Still unverified: a live model turn inside the native desktop WebView and native
   installer/upgrade acceptance (DESKTOP.md limits).

## Adapted web-host workflows (routing extras + context catalog)

- Routing (`shared/control.ts`, `server/src/control.ts`, `index.ts`, RoutingPanel) gained
  pi-app-style extras on top of Pi's native `set_model`: `classifyEachMessage` (default
  true; off classifies only the first prompt), `fallback` target used when classification
  fails, `afterEdit` (switch model after a successful edit/write tool) and `retryOn`
  (switch model on `auto_retry_start`). Event-driven switches are best effort and never
  block a running turn; every decision broadcasts `routing_decision` + a status line.
- Context catalog: bridge command `get_context_catalog` reads the live session's SDK
  resource loader (`getAgentsFiles`, `getSystemPromptSource`, `getAppendSystemPromptSources`,
  `getPrompts`) — the authoritative ancestor chain and prompt templates, including
  package-injected ones, with scope/origin and "in system context" flags. ContextFilesPanel
  shows it read-only below the guarded editor. Verified live: repo AGENTS.md + ancestor
  AGENTS.md + a project prompt template all reported correctly.

## Resolved decisions (owner, 2026-12-11)

1. **Marketplace**: option B now (npm registry live search); stars/curation (option C,
   own registry repo) later.
2. **Hard switch**: this branch is Pi-only. No OMP runtime toggle.
3. **Branding**: keep "Oh My GUI", site and copy as they are.
4. **Auth**: in-GUI API-key entry only. No Radius, no OAuth terminal-handoff flows.
5. **OMP-only features**: remove the native controls. Missing capabilities (subagents,
   permissions, …) are supplied by third-party Pi packages the user installs from the
   marketplace — no auto-install toggles in the installer. The user decides what to run.
6. **Extension settings are a first-class feature**: installing a package must expose its
   configuration properly in the GUI (see below).

## SDK switch (owner decision, supersedes the RPC-only plan)

The server now embeds `@earendil-works/pi-coding-agent` 1.9.1 (MIT) in-process:
`server/src/sdk-bridge.ts` adapts Pi's RPC-mode command handlers, extension UI context and
dialog machinery (attributed in ASSET-CREDITS.md) and builds the runtime like pi's own
`main.js` RPC path: `SessionManager` + `SettingsManager` + `createAgentSessionRuntime`,
project trust resolved through a GUI confirm dialog and persisted in `ProjectTrustStore`,
CLI built-in extensions (codemode, tool-search, MCP) supplied as extension factories.
The external contract (`start/send/write/stop`, record/event/ui_request/ready/exit) is
unchanged, so `index.ts` and the web interface keep working. `server/src/pi.ts` remains
for CLI operations (`pi install/list/auth/--version`) and the auxiliary classifier,
suggestion and slash subprocesses, which migrate to the SDK next.

Verified: typecheck, 144 tests (new SDK launch-flag parser tests), in-process smoke
(ready/state/models/commands/stats/new_session/unknown-command/dispose) and a full server
boot: POST /api/bridge → real model state, SSE snapshot, DELETE → clean exit.
Not yet verified: a live streaming turn (model request), trust dialog round-trip in the
rendered GUI, saved-chat switching under the SDK.

Notes:
- The `llama.cpp` built-in extension is not exported from the SDK root; SDK sessions load
  codemode/tool-search/MCP only. Local llama.cpp support returns if upstream exports it.
- Launch flags are parsed by `parseSdkLaunchArgs`; unsupported flags fail explicitly
  instead of being silently ignored.
- Per-session `env` overrides no longer exist (one process); persona env was already removed.

### Orchestration: package first

`pi-subagents` (nicobailon) covers in-session delegation and scripted multi-agent
workflows (subagent tool, spawn budgets, `config.json`). vastsa's Session Orchestrator is
a different, app-level thing: parallel full worker sessions. Our server already runs
multiple independent bridges/slots, so cross-session orchestration can coordinate existing
sessions later without a custom plugin platform. Decision: use the official package for
subagents; keep app-built orchestration as a later, optional feature.

### Overview image recipe (pi-app, worth copying for our site/README)

pi-app's clean "at a glance" overview is **not a screenshot collage by hand**: their
`scripts/readme-capture` pipeline seeds an isolated HOME with a demo git repo and sessions
written through the SDK `SessionManager`, runs scripted turns against a local
OpenAI-compatible mock endpoint, captures real app screenshots with Playwright
(1440×900 @2x), then composes `renders/overview.html` (+ `base.css`) from screenshot crops
and copy injected as `window.__DATA__`, rendered offscreen to PNG. GIFs come from
timestamped frames + ffmpeg. We can replicate this with our existing site demo and a
headless capture step in the docs/site phase.

## Bridge readiness without a handshake

> Historical: this contract governed the RPC subprocess bridge. The SDK bridge emits
> `ready` once the in-process runtime is created and extensions are bound; trust dialogs
> can still gate initialization and are answered through the same GUI channel.

Pi emits no `ready` record. Its own maintained `RpcClient.start()`
(`dist/modes/rpc/rpc-client.js`) spawns, attaches the JSONL reader, sleeps 100 ms and checks
the process has not exited — there is no handshake to wait for. Commands written to stdin
before Pi finishes startup are buffered by the pipe and processed once its command loop
attaches (`rpc-mode.js` binds the stdin reader at the end of startup).

Our readiness contract (stronger than the upstream sleep):

1. Spawn `pi --mode rpc` with the workspace as the process `cwd` (no `--cwd` flag).
2. Attach the stdout JSONL reader, then immediately send `get_state` with a generous
   timeout. The first successful response proves the runtime initialized: session bound,
   extensions loaded, model resolved. Resolve the bridge's `ready` promise from it.
3. Failure paths: process `exit`/`error` before the response rejects readiness with the
   stderr tail; a timeout surfaces a startup error instead of a silent hang.
4. Project trust: with `defaultProjectTrust: "ask"`, an unresolved trusted-resource prompt
   can arrive as an `extension_ui_request` during startup. The existing GUI dialog handling
   answers it; `get_state` completes after the decision. Launch flags `--approve` /
   `--no-approve` remain available for explicit user choice.
5. Keep the frame-size guards, stderr tail, id correlation and orderly shutdown
   (stdin EOF → grace → kill). Drop `negotiate_protocol`/v2 chunk reassembly; Pi frames
   are plain JSONL.

## Extension and package settings handling

Pi has no unified extension-settings RPC. Verified mechanisms:

- Extensions read the merged `settings.json` via `pi.getSettings()`; many add their own
  keys there. The regenerated settings UI must preserve and display unknown/extension
  keys, grouped by package where identifiable, never silently dropping them on write.
- Some extensions keep their own config file (e.g. `pi-subagents` documents a `config.json`
  with every key). The GUI should detect an installed package's config file and open it in
  the existing file editor with the usual real-path scope checks, guarded saves and
  conflict detection — reuse, not a second editor.
- Package lifecycle: `pi install/remove/list/update`, plus `settings.json` `packages`
  entries with per-resource filters (`extensions`/`skills`/`prompts`/`themes` with
  `!`/`+`/`-` patterns) for enable/disable without uninstalling.
- Extension commands surface through `get_commands`; extension dialogs through
  `extension_ui_request` (`confirm`/`select`/`input`/`editor`/`notify`), which the GUI
  already renders.

Reference packages for the capabilities we remove natively (user-installed, never bundled):
`pi-subagents` (nicobailon, delegation/workflows), `pi-permissions` variants
(NicoAvanzDev allow/deny rules, @rhedbull approval modes, @thurstonsand hooks). The
marketplace should make these discoverable; the GUI must not assume they are present.
