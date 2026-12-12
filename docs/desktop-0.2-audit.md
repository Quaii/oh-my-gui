# Oh My GUI 0.2.0 · Desktop audit

12 December 2026 · Windows x64 · Pi SDK 1.9.1 · [application snapshot 5a44990](https://github.com/Quaii/oh-my-gui/commit/5a44990)

## Implementation follow-up · 0.2.0 development build

The measurements and findings below describe the **earlier snapshot**. [The follow-up changes](https://github.com/Quaii/oh-my-gui/compare/ee0e9cf...f5165c3) address the following paths. The original measurements remain a baseline. No performance rerun or desktop soak has been performed on the new code.

| Area | Behavior in the new build |
| --- | --- |
| Skills | Visibility uses the same local command-menu preference as Commands. It does not disable a skill in Pi. Global writes refuse legacy nested skill keys and incompatible parent types. If an earlier build lost custom paths, inspect a preserved backup before editing settings. There is no automatic backup restore. |
| Long chats | Only nearby messages and the recent tail mount their full contents. Turn anchors retain measured heights. Ctrl/Cmd+F searches message text even for offscreen turns. Streaming displays incoming text in ordered batches without an additional word timer. Linear history uses a compact entry index. Edited branches still request alternate messages. |
| Saved history | Summaries and usage share an in-memory index, with up to eight file readers per listing and limits of 4,096 files and 100,000 usage records. The index handles appended lines and rebuilds on truncation or changed boundaries. It does not cache full transcripts. |
| Sessions | Home defers starting a chat. Persisted sessions with no viewers can retire after ten quiet minutes. Jobs, questions, queued work and open file workspaces have retention guards. Pi settlement drives completion. Local drafts can dispatch to their original chat while another is visible. The queue lives in the running app and does not survive a quit. |
| Updates and settings | The host clears its startup guard. Update controls check pending work and unsaved editor changes. Writes are serialized. Choice editors use schema values and numeric alternatives. Session actions show loaded defaults, trusted project overrides and live values for selected settings. |
| Pricing and effects | Session totals distinguish estimates, reported rates and missing coverage. The background workbench uses a static sample alongside the active renderer. Ghost Fibers targets 30 fps while focused and 10 fps while unfocused. |
| Session actions | The branch button opens history, fork, clone, export, execution controls and Git review. A new worktree starts a fresh chat from committed HEAD in a sibling folder. Review requires a trusted registered Git root, lists untracked files by name and limits diff output to 4 MiB. Line notes stay local to the dialog. File restore offers a preview and checks disk state again before writing. |

**Remaining boundaries.** The GUI warns about unsupported terminal-only extension interfaces. It does not emulate a full Pi terminal. Recurring automations remain a separate product proposal. Worktree creation does not copy an existing conversation or uncommitted changes. Performance budgets below remain targets pending fresh measurements on native hosts.

## Original findings

**Release recommendation — hold for the skill-path write and long-chat stalls.** A visibility toggle can overwrite saved skill directories. In a 1,000-message chat the host finished a synthetic reply in 3.17 seconds, but the last text took 25.04 seconds to reach the screen measurement. Eight simultaneous streams reached the host successfully in about 3.2 seconds. Prioritize the transcript and configuration path before changing the agent runtime.

The only application change in this audit is the card fix. [Files changed](../web/src/components/FilesChanged.tsx) and [Compaction summary](../web/src/components/Message.tsx) now use the same [floating surface](../web/src/index.css#L1414) as [GitHub and Session](../web/src/components/RightRail.tsx). A later CSS rule had overridden the material. The Windows installer built successfully. Visual confirmation over a moving background is outstanding.

## What needs attention before release

These findings follow from the source paths below. The profile used temporary data and did not exercise writes to an existing user profile.

| Priority | User impact and evidence | Recommended change |
| --- | --- | --- |
| Blocker | [SkillsPanel](../web/src/components/settings/SkillsPanel.tsx#L92) writes `skills.ignoredSkills`. Pi stores [skills](../server/data/settings-ui.json#L376) as an array of paths. [setNested](../server/src/settings.ts#L62) replaces an array with an empty object to descend into it. Pi 1.9.1's settings manager migrates legacy directories and command flags but drops the ignore list. A click can discard directory configuration while leaving the files intact. | Avoid toggling visibility with custom directories in this build. Separate hiding a row from disabling a skill for Pi. Keep display preferences in app state, preserve the array and reject incompatible child writes. Preserve any existing backup before attempting recovery. Also point [Commands](../web/src/components/settings/CommandsPanel.tsx#L38) at top-level `enableSkillCommands`. |
| High | The [bridge startup promise](../server/src/index.ts#L230) stays assigned after resolution. The [update gate](../server/src/index.ts#L886) checks whether that promise exists. A ready, idle bridge can keep installation blocked. The same guard reads `queuedMessageCount` while the SDK state exposes `pendingMessageCount`. | Track pending initialization explicitly and clear it on success and failure. Check live work, recovery, pending input and unsaved editor state independently before updating. |
| High | [Host events](../server/src/index.ts#L179) clear streaming at both agent end and settlement. [Client state](../web/src/lib/store.ts#L193) has a separate guard. Pi can still be recovering or compacting after a turn ends. An early idle signal can affect queuing, notifications and quit decisions. | Use a shared lifecycle for streaming, recovering, waiting for input and settled. Make the [Pi SDK](https://docs.pi.dev/latest/sdk) settlement signal authoritative for completed work. |
| High | [Controls](../web/src/components/settings/Controls.tsx#L130) looks for an enum type. The catalog describes 22 restricted fields as strings with allowed values. The general editor can offer free text. Three also allow numbers, including `httpIdleTimeoutMs`, `websocketConnectTimeoutMs` and `fullscreenWheelScrollLines`. [Validation](../server/src/settings.ts#L172) requires actual numbers for those numeric choices. [Optimistic saves](../web/src/pages/SettingsPage.tsx#L209) can leave a rejected value on screen. | Build the control from allowed values, parse the optional numeric branch, restore the last saved value on failure, and show the effective source. |
| Medium | The [session rail](../web/src/components/RightRail.tsx#L24) formats the SDK total directly. Zero is ambiguous for a subscription or an unpriced model. The [usage aggregator](../server/src/usage-details.ts) has a separate estimation path. | Distinguish reported cost, estimated API equivalent, explicit zero and unavailable pricing. Show how many requests have a known rate. Avoid treating missing prices as savings. |

## Pi capability map

I compared the installed `@earendil-works/pi-coding-agent` declarations, including `dist/modes/rpc/rpc-types.d.ts`, against the [generated command catalog](../server/data/rpc-commands.json), [SDK bridge](../server/src/sdk-bridge.ts#L593), mounted screens and settings write path. The historical [OMP checklist](../CAPABILITIES.md) describes a different runtime. The [Pi SDK](https://docs.pi.dev/latest/sdk) includes programming interfaces beyond the RPC catalog.

### Commands and actual reachability

All **33** catalog commands have a handler. The distinction below matters when a user expects an action to survive changing chats. A handler or an unmounted component alone does not establish a working user flow.

| Route | Catalog commands | What a user gets |
| --- | --- | --- |
| Primary controls and their data | `prompt`, `abort`, `get_state`, `set_model`, `get_available_models`, `set_thinking_level`, `get_available_thinking_levels`, `get_session_stats`, `set_session_name`, `get_commands`, `get_entries` | Composer, stop, session state, provider/model picker, supported reasoning choices, session information, rename, slash commands and history. When a provider exposes no selectable levels, show a noninteractive capability description only if the underlying capability is known. |
| Equivalent app workflows | `new_session`, `switch_session`, `get_messages` | New chat and resume generally attach a keyed bridge and consume its snapshot. The user can reach the outcome without invoking the corresponding command directly. |
| Distinct queue semantics | `steer`, `follow_up`, `clear_queue` | The [composer queue](../web/src/lib/composer-queue.ts) is local. Steer interrupts and resubmits. Its [drain hook](../web/src/lib/use-composer-queue.ts) waits for the owning chat to be active. A queued chat can wait while another chat is in view. Show which messages are awaiting local dispatch and which Pi accepted. |
| Primarily raw or covered by a different control | `cycle_model`, `cycle_thinking_level`, `set_steering_mode`, `set_follow_up_mode`, `compact`, `set_auto_compaction`, `set_auto_retry`, `abort_retry`, `bash`, `abort_bash` | Pickers, saved defaults, context actions and jobs cover parts of this. Live queue mode, canceling retry and direct shell execution have different semantics. Make current overrides and saved defaults distinguishable. |
| History and portability | `export_html`, `fork`, `clone`, `get_fork_messages`, `get_tree`, `get_last_assistant_text` | [SessionWorkflows](../web/src/components/settings/SessionWorkflows.tsx) is defined but unmounted. Edit and restore use tree navigation. A user still needs a discoverable way to fork while retaining the original conversation, inspect branches, and export. |

[Advanced capabilities](../web/src/components/settings/CapabilitiesPanel.tsx) offers raw JSON. The capabilities probe samples ten reads. Neither establishes that every mutation behaves correctly. I did not run a mutation suite.

### Settings and extension scope

The installed schema has **62 top-level keys**. The [generated settings](../server/data/settings-ui.json) represent 53 of them, including 11 grouped parents. Expanding those groups yields 90 entries across models (20), appearance (22), interaction (6), context (10), network (14), resources (6), shell (4), tools (4) and updates (4). These counts measure metadata coverage. Some controls are terminal-specific, nested or superseded by custom desktop panels.

- Six omitted entries are schema, identity or changelog bookkeeping. Review the remaining `queueMode`, `websockets` and `showCacheMissNotices` against the pinned version before exposing legacy or redundant switches.
- [Global settings](../server/src/settings.ts#L122) flatten object values into leaves and retain unknown entries. This can hide the effective value of an object represented at its parent key. [Pi settings](https://docs.pi.dev/latest/settings) allow project overrides. A useful inspector would show global, trusted project and live values together, with an explicit target and reload requirement.
- [Extension UI](../server/src/sdk-bridge.ts#L440) adapts common dialogs, status and text widgets. Some custom terminal hooks do nothing and editor reads can return empty text. Tell users when a package needs terminal-only UI before installation. Give extensions explicit supported capabilities.
- The desktop adds provider setup, compatible endpoints and model discovery, routing and fallbacks, project and file views, prompt management, skills, MCP discovery, [packages and presets](../PACKAGES.md), notifications, backgrounds and usage. [Session controls](../web/src/components/SessionControls.tsx) add guarded restores, checks and job controls. Label which features require a package and which work in a clean profile. Distinguish tool selection and project trust from process isolation.

## Commercial desktop comparison

These are documented product workflows. I did not run competitors or measure their resource use. A gap means I could not trace an equivalent primary workflow in this build. A package or manual Git operation can still cover parts of it.

| User goal | Reference behavior | Oh My GUI today and next decision |
| --- | --- | --- |
| Run parallel changes without collisions | [Codex worktrees](https://developers.openai.com/codex/app/worktrees/) isolate work and support handoff. [ZCode agents](https://zcode.z.ai/en/docs/agents) can fork in the current directory or another worktree, including local changes. | Chat bridges are independent, but two chats in one directory can edit the same files. Add a visible shared-directory indicator and an option to fork into a worktree. Explain how uncommitted changes will be handled. |
| Review and hand back a result | [Codex review](https://developers.openai.com/codex/app/review/) connects diffs, comments and findings. [ZCode tasks](https://zcode.z.ai/en/docs/task-management) include file previews and checkpoints. | Turn reports track successful tool calls. Shell edits can be missing and subsequent edits can supersede them. Combine the report with a current Git diff, line comments and a preview of what restore will overwrite. |
| Define persistent preferences | [Codex settings](https://developers.openai.com/codex/app/settings/) include personal instructions and visual preferences. [ZCode agents](https://zcode.z.ai/en/docs/agents) document global and project instructions. | Keep the detailed theme, icon and shader controls. Give users a single view of the instructions, model, tools and resources currently in effect, with their sources and override order. |
| Run recurring work | [Codex automations](https://developers.openai.com/codex/app/automations/) support scheduled work. [ZCode automations](https://zcode.z.ai/en/docs/automations) combine instructions, schedule, workspace and run history. | Jobs, queues and saved tasks do not provide a complete scheduling workflow. Defer scheduling until background completion, recovery, permissions, cancellation and retention are reliable. |

**Product priority.** Start with reliable completion and visible queue ownership. Follow with branch and worktree actions tied to review. These changes let people trust several parallel chats without adding more settings to navigate.

## Windows performance measurements

Windows 11 Pro, Ryzen 5 3600 (6 cores, 12 threads), about 32 GiB RAM, Node 24.18.1, Pi 1.9.1. Browser runs used production web assets in headless Edge 159.0.4402.55 at 1440 × 900. Server runs used the real local HTTP and SDK bridge. Temporary directories contained synthetic history and an offline profile with project trust set to never. No remote model, paid inference, real user history or tool execution was used in those workloads.

### Installed desktop memory

The pre-existing installed desktop was observed separately before the CSS change. It had ten processes including the Tauri shell, seven WebView2 processes, Node and a console. Six Windows process-counter samples over 18.41 seconds gave the following ranges.

| Metric across the process tree | Observed | Interpretation |
| --- | ---: | --- |
| Private working set | **464.41–468.65 MiB** | Resident memory private to the app processes. This is the most useful RAM figure here. |
| Summed working sets | 935.58–940.49 MiB | Shared pages can be counted several times. |
| Private committed memory | 945.32–950.96 MiB | Includes memory that may be outside physical RAM. |

The tree consumed 21.05 CPU seconds over 18.41 seconds, about 114% of one logical CPU. During a separate 15-second sample two WebView2 processes used 47.3% and 87.9% of one logical CPU, Node used 0.7% and the shell was near zero. The active view, agent state and animation settings were uncontrolled. This is a snapshot, not an idle baseline. The separate Node and Edge numbers below must not be added to desktop RAM.

### One visible chat receiving a reply

A local OpenAI-compatible fixture sent 200 numbered text chunks. Each contained four words and a period. The requested 10 ms interval took about 3.1 seconds in practice. A fresh browser per motion mode opened the three histories in sequence. Both times start at prompt dispatch. The host column samples `get_state` every 125 ms until streaming stops and message count increases. The UI column waits for both that signal and the final text marker in the DOM, then two animation frames. It includes driver overhead and approximates visibility. Each cell represents one run.

| Existing messages | Host · default | UI · default | Longest browser task | Host · reduced motion | UI · reduced motion | Longest browser task |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 40 | 3.597 s | 12.579 s | 56 ms | 3.504 s | 3.586 s | 66 ms |
| 350 | 3.152 s | 14.078 s | 344 ms | 3.164 s | 5.120 s | 1,063 ms |
| 1,000 | 3.168 s | 25.042 s | 927 ms | 3.280 s | 31.425 s | 8,741 ms |

**Two sources of delay need different fixes.** The [streaming renderer](../web/src/components/ui/streaming-response.tsx#L470) reveals words in randomized chunks with punctuation pauses and backlog catch-up. It can keep draining after generation ends. This fixture has many sentence breaks, which emphasizes that behavior. Flush the authoritative text at completion and cap the amount of time text can sit unseen during streaming. Preserve stopped and regenerated responses.

Reduced motion removes pacing. It nearly eliminated the delay at 40 messages, yet the 1,000-message case produced an 8.74-second main-thread task. A global animation switch alone cannot address the long-chat issue. Batch display updates, keep all authoritative events and isolate the changing response from historical rows. Capture a browser trace before assigning exact shares of the delay to individual functions.

### Opening and revisiting a conversation

The same page opened 40, 350, 1,000, then 40, 350 and 1,000 alternating short user and Markdown assistant messages. Timings start before the sidebar click and end after the final assistant marker attaches plus two frames. Long-task observation includes the following 1.5 seconds.

| Messages | Open / revisit | Transcript DOM elements | Longest task on open / revisit |
| ---: | ---: | ---: | ---: |
| 40 | 586 / 518 ms | 2,666 | 191 / 190 ms |
| 350 | 1,557 / 1,313 ms | 23,281 | 555 / 532 ms |
| 1,000 | 4,267 / 3,778 ms | 66,506 | 1,618 / 1,566 ms |

Approximate browser JS heap across those six steps was 18, 75, 267, 287, 352 and 160 MiB. Collection timing affects these figures. They do not establish a leak.

[App rendering](../web/src/App.tsx#L725) walks the transcript. [Reply versions](../web/src/lib/message-versions.ts#L3) builds ID and child maps for each assistant lookup. [Restore targets](../web/src/lib/conversation-actions.ts#L13) filters all entries per message. These nested scans can grow quadratically. Build one index per history revision, retain ambiguity checks for duplicate timestamps, and render a window of measured rows around the viewport. Keep scroll anchors, turn navigation, edited versions, copy, file reports and search functional for unmounted rows.

### Parallel sessions and local streams

The isolated Node process started at 139 MiB resident memory (RSS) and 55 MiB JS heap. Each bridge loaded a different 350-message history. The first open through `get_messages` took 547 ms, subsequent opens 383–420 ms, including a 300 ms startup grace period. Each concurrent batch issued one full message read per live bridge.

| Live bridges | RSS after opening | RSS after reads | Five batch times (ms) | Median |
| ---: | ---: | ---: | --- | ---: |
| 1 | 157 MiB | 158 MiB | 18, 20, 11, 7, 10 | 11 ms |
| 4 | 177 MiB | 182 MiB | 10, 11, 9, 27, 14 | 11 ms |
| 8 | 182 MiB | 195 MiB | 16, 19, 18, 22, 18 | 18 ms |
| 16 | 215 MiB | 241 MiB | 34, 31, 36, 28, 35 | 34 ms |

Two seconds after explicit bridge deletion the process still showed 241 MiB RSS and 77 MiB heap. Allocator retention and garbage collection can explain short-term residency. Repeat open, close and quiet cycles over a longer period before deciding whether objects are leaking.

A separate run used the same local stream fixture with concurrent event readers and no browser. Every stream produced 202 message updates and reached agent end.

| Streams | First update | End | Node RSS | Peak event-loop delay |
| ---: | ---: | ---: | ---: | ---: |
| 1, cold | 507 ms | 3,599 ms | 168 MiB | 483 ms |
| 4, warm | 44–47 ms | 3,097–3,147 ms | 187 MiB | 29 ms |
| 8, warm | 70–79 ms | 3,111–3,175 ms | 197 MiB | 43 ms |

The warm host kept pace with this fixture. Cold and warm results include different startup costs. This does not predict eight visible WebViews, large tool results, real network latency, rate limits, long-running extensions or provider capacity.

### Saved chats and usage

After releasing the 16 bridges, the same host listed increasing numbers of session files. Every file contained 350 messages. RSS reflects the full preceding sequence. Event-loop delay uses a 10 ms sampler and can include fixture preparation within each phase.

| Files | Data | Five list times (ms) | Median | Peak loop delay | RSS after phase |
| ---: | ---: | --- | ---: | ---: | ---: |
| 16 | 3.04 MiB | 40, 30, 29, 31, 33 | 31 ms | 16 ms | 274 MiB |
| 64 | 12.17 MiB | 103, 121, 112, 107, 111 | 111 ms | 78 ms | 294 MiB |
| 256 | 48.70 MiB | 409, 389, 387, 381, 383 | 387 ms | 252 ms | 357 MiB |

At 256 histories the first usage request took 875 ms and the cached request took 19 ms. The [runtime cache](../server/src/runtime.ts) lasts 20 seconds. The fixture has no billable costs.

[Session discovery](../server/src/sessions.ts#L45) reads whole files in parallel and parses only the first 4,000 lines. This both spends memory and risks missing later title or message updates. Store summaries keyed by path, size and modification time. Reuse unchanged entries, process appended data incrementally, rebuild on truncation or replacement, and limit concurrent reads. Share the index across startup, sidebar, tray and usage requests.

### Background rendering

In a separate headless browser, an 8-second process-tree CPU sample followed a 3-second warmup for each state. Solid background used **7.0%** of one logical CPU, paused Ghost Fibers **8.8%**, animated Ghost Fibers **80.9%**, then solid **8.6%**. This measures CPU on the headless rendering path. It does not measure native GPU load or identify the shader in the installed app.

[Ghost Fibers](../web/src/components/backgrounds/react-bits/GhostFibers.tsx#L1040) already checks visibility and motion preferences. Profile a 30 fps cap, pause on battery or loss of focus where appropriate, and ensure the [Appearance preview](../web/src/components/Appearance.tsx) does not run a redundant animation alongside the live background. Confirm gains on hardware-accelerated WebView2 before changing defaults.

## Engineering sequence and proposed targets

1. **Protect preferences and completion.** Preserve custom paths and unknown fields. Align update readiness, queue state and notifications with actual settlement. Show failed writes immediately.
2. **Make active chats responsive.** Index history once, isolate the streaming row, limit mounted history and flush final text. Aim for under 250 ms between observed completion and final text, under one second for a warm 1,000-message switch, and no main-thread task above 100 ms in that workload.
3. **Keep background costs bounded.** Target under 50 ms for an unchanged 256-chat listing. The [bridge registry](../server/src/index.ts#L142) retains sessions after a subscriber detaches. Retire only safely persisted idle bridges, preserving queued work, unsaved chats, dialogs, compaction and jobs. Defer unnecessary Home attachments and replace the fixed grace period with explicit readiness while preserving trust prompts.
4. **Reduce repeated transmission.** [Snapshots](../server/src/snapshot.ts) include full history and the app also fetches entries. Load branch detail on demand and coalesce redundant stats requests. [Broadcast](../server/src/index.ts#L87) serializes even without consumers and ignores write backpressure. Keep the [bounded replay](../server/src/ui-replay.ts) and dialog semantics, bound slow-client buffers and resynchronize from a snapshot when needed.
5. **Confirm durability before raising concurrency.** Repeat with native desktop counters, several warm and cold runs, long diffs and tool logs, a disconnected reader, and a 30-minute open/close cycle. Track dropped events, input delay, CPU and post-quiet memory trends. Repeat on macOS and Linux. These are future acceptance targets, not results from this audit.

## Reproducing the workload

From a checkout with dependencies installed, use Node 24, production assets and Microsoft Edge for browser modes. The [profiler](../scripts/profile-workspace.mjs) creates a disposable agent directory and a temporary project. The streaming modes use a loopback model. The paint sampler requires Windows PowerShell. Capture console output with the commit, OS and browser version. Timings vary with collection, scheduling, sentence pacing and rendering hardware.

```sh
npm run build
node scripts/profile-workspace.mjs
node scripts/profile-workspace.mjs stream
node scripts/profile-workspace.mjs ui
node scripts/profile-workspace.mjs live-ui
node scripts/profile-workspace.mjs live-ui --reduced
node scripts/profile-workspace.mjs paint
```

For the separate native sample, enumerate descendants of the installed OhMyGUI process by parent PID. Sum Windows private working set, working set and private bytes separately for those PIDs. Sample cumulative process CPU time twice and divide its delta by wall time to report logical cores used. Keep the window state and background fixed for future comparisons.

The checked-in harness includes cleanup, IPC handling and synthetic ID refinements after collection. The figures come from the original capture. No regular test suite was run.

