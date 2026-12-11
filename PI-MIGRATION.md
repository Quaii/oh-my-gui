# Pi migration audit and plan

Branch `tauri-pi` retargets this frontend from Oh My Pi (OMP) to Pi
(`@earendil-works/pi-coding-agent`). The interface and design stay as they are; the backend
changes runtime, and controls adjust to what Pi actually supports. `tauri` remains the OMP
branch; `web-baseline` refs stay untouched.

Status: **audit complete, implementation not started.** Everything below was verified against
the locally installed runtimes and live sources on 2026-12-11, not assumed.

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
| `branch`, `navigate_tree`, `set_label`, `abort_branch_summary`, `get_branch_messages` | Session workflows → branches/checkpoints | Pi RPC exposes tree reads + `fork`/`clone` only. Reduce panel to reads, fork, clone, compaction. |
| `get_messages_page` | snapshot paging | Use `get_messages` / `get_entries?since`. |
| `abort_and_prompt`, `abort_and_restore_queue`, `remove_queued_message`, `promote_queued_message` | Composer queue | Compose from `clear_queue` + `abort` + `prompt`/`steer`. |
| `get_login_providers`, `login`, `get_logout_accounts`, `logout` | Settings → Provider accounts | `pi auth check/logout` CLI; login via terminal handoff (needs TTY) or API-key entry writing `auth.json`. |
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
path** if stars/curated types are wanted — the Action can merge npm search, gallery
metadata, and GitHub stars into one cached `packages.json`. Decide before Phase 4.
"Recently published" = npm `date`/gallery `recent`; "filter by stars" only exists via C
(or live GitHub API for a visible page of results).

## Desktop impact

- `desktop-installer.ts` / `desktop-setup.ts` install and detect the OMP runtime; retarget to
  Pi (npm global install or bundled binary), including the Windows installer runtime step.
- Managed runtime path `OMP_DESKTOP_DATA/runtime/omp.exe` → Pi equivalent; `OMP_BIN` →
  `PI_BIN` (keep an alias during transition).
- Tray, notifications, updates, custom chrome are runtime-agnostic and stay.
- Release checks (`desktop-release-check.mjs`, installer progress tests) reference OMP
  versions/paths and need updating.

## Phased plan

Each phase: `npm run typecheck`, focused tests, `npm run build` for UI changes; live checks
against the installed Pi with disposable test sessions (adapt `scripts/check-chat.mjs` etc.).

1. **Bridge retarget** — `omp.ts` (spawn `pi --mode rpc`, no `--cwd`, no `ready` wait, no
   negotiation), binary discovery, env vars, launch-arg validation, startup `get_state`,
   snapshot via `get_messages`/`get_entries`, event-name verification against `docs/json.md`.
   Tests: rpc-transport, streaming, snapshot, launch-args.
2. **Config/data layer** — agent dir `~/.pi/agent`, `settings.json` read/write + regenerated
   settings UI from the Pi schema, `models.json`, `mcp.json`, skills, sessions fixtures,
   trust-based permissions module. Tests: settings, editor-adjacent persistence, permissions.
3. **Control surface** — capability-gate the UI: hide/remove OMP-only panels (subagents,
   voice, ghost text, btw, fast/slow, goals/todos, personas, host integration, transport),
   reduce Session workflows to Pi's tree/fork/clone/compact, adapt composer queue to
   `clear_queue`/`abort`/`prompt`, Provider accounts via `pi auth` + terminal handoff.
   Design unchanged; verify dark/light, narrow panes, drafts survive, open/close cycles.
4. **Packages/marketplace** — `pi install/remove/list/update` backend, catalog per chosen
   option, reuse the existing marketplace panel layout for browse/search/sort/install.
5. **Desktop** — installer/setup/release checks retargeted; package and verify per
   `DESKTOP.md` limits.
6. **Docs** — README/DESIGN runtime references, CAPABILITIES re-audit against Pi, DESKTOP,
   site copy. Deliberate design-affecting decisions get `DESIGN.md` updates in the same
   change.

## Open decisions for the owner

1. Marketplace catalog source: A (gallery mirror), B (npm live), or C (own registry repo
   with stars)? Recommendation: B now, C later.
2. Hard switch on this branch (assumed) vs. runtime toggle keeping OMP support?
3. Branding: keep the "Oh My GUI" name and site, or rebrand copy/links for Pi?
4. Provider OAuth login: accept the terminal-handoff workflow (Pi requires a TTY), plus
   in-GUI API-key entry?
5. OMP-only features: hide via capability flags (recommended, keeps components intact) or
   delete code on this branch?
6. Pi version policy: pin to installed 1.9.1 for tests; installer ships latest npm release?
