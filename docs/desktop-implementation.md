# Oh My GUI 0.2 implementation tracker

This inventory describes source changes in the Windows development build. Runtime and UI behavior
still need hands-on verification. It is separate from the historical performance measurements in
[the earlier audit](desktop-0.2-audit.md).

## Everyday work

| Where | What changed | Limits |
| --- | --- | --- |
| Messages & retries | Choose Queue or Steer. Ctrl/Command+Enter uses the alternate action. Alt+Up edits the most recent queued message. | A command cannot steer a running turn. Recovery pauses for review. |
| Questions | Keep unfinished answers when switching conversations. Review supporting files on compatible requests. | Per-request evidence stays in memory. Restored answers can require reattachment. |
| Permissions | Set project permission ceilings and estimated per-chat budgets. Inspect decisions and revoke approvals. | Project trust, tool policy and exact-match grants remain separate. The host cannot certify arbitrary extension side effects. |
| Composer | Choose recent messages from another saved project chat with @ and edit the excerpt. Workspace slash shortcuts open settings pages. | Registered Pi commands take precedence. An excerpt is a copy. |
| Sidebar | Inbox filters questions, approvals, failed turns and new replies. The workspace warns about active chats in a shared folder. | New-reply markers are local to the running app. Tracked edits cover known file tools. |
| Chat actions | Review plans and worker progress where available. Browse recent job status, filter output and attach selected lines. | The Jobs shell still takes text lines. Use the separate Terminal panel for interactive programs. |
| Integrated terminal | Open a shell in the chat directory, resize it, switch tabs, search scrollback or attach selected text to the draft. The command palette lists running terminals. | Requires trust, a built-in shell and an editable mode. Hiding keeps the shell alive. Closing its tab or quitting ends the shell. Recover eligible tabs as fresh shells or reconnect to a surviving terminal host after a crash. |
| Subagents | Start a linked Pi chat in a saved project conversation. Choose a model, delegate a task, open questions, stop a turn or review a reply before attaching an excerpt. | Four active children per parent at launch. Choose a shared folder or separate Git worktree. Access defaults to read only. Project tools respect the launch policy up to Auto. |
| Git review | Choose a branch comparison, view split diffs and stage eligible hunks. Check before restoring tracked files. | Shell and external edits may be absent from checkpoints. Chat edits leave files on disk intact. |
| Files | Use source selection, line navigation, wrapping, font controls and image previews. Inspect simple HTML in a restricted frame. | HTML preview suppresses active content, navigation and external assets. |
| Models | Choose project starting models and favorite models. Inspect provider registration, credentials and catalog status. | A catalog check does not verify a paid generation. |
| Usage | Filter by provider and date range and export a scoped report. Show recent provider limit readings when available. | Provider-specific headers depend on transport. API rate limits and plan allowances are distinct. |
| General | Customize navigation keys, export or import shortcuts, mute notification categories and set quiet hours. | Desktop alerts still require OS permission. |
| Dictation | Choose a microphone, listen before sending audio and optionally set language and vocabulary. | Offline Whisper ships on Windows x64. Other hosts can use a separate transcription endpoint. |
| Installation | Tune idle release and export server diagnostics. | Memory figures cover the local Node server only. |
| Skills | Manage loading separately from command visibility. Search settings for custom panels as well as schema controls. | Reload session resources to apply loading changes. |

## Storage and recovery

- The delivery ledger in the Pi agent directory stores session IDs, message IDs, timestamps and admission
  status. It keeps up to 10,000 receipts, pruning records older than 30 days when reserving a new ID.
  Admission means Pi accepted a message. The turn may still fail.
- Queue text lives in local web storage. IndexedDB stores queued images within a 96 MiB encoded-data
  budget. Keep the window open if a save fails. Check the original chat before resending uncertain work.
- Request drafts use memory and eligible tab storage with expiry. Temporary chat drafts stay in memory.
  Clearing application data can remove unsent messages and attachments.
- Job history retains up to 40 status records per persisted chat. Output and command text are excluded
  from that log. The runtime diagnostics export excludes prompts, credentials and file paths.
- Provider limit readings stay in memory for up to 15 minutes or until the reported reset. The host
  extracts numeric fields from Pi response events. See the [Codex rate-limit parser](https://github.com/openai/codex/blob/main/codex-rs/codex-api/src/rate_limits.rs)
  and [Claude API rate limits](https://platform.claude.com/docs/en/api/rate-limits).

## Local terminals and linked chats

- Each chat can own four PTYs. There are up to 12 running PTYs per server. The server keeps a rolling
  256 Ki characters per tab in memory and reconnects the view when you return to the chat. The shell
  runs with your OS permissions. Commands are independent of Pi tool approvals. Review output for
  credentials before attaching a selection. Closing a tab may leave separately detached jobs alive.
- Each subagent starts with its task and the usual Pi project context. It has separate model usage and
  its own saved conversation. The local `gui-workers.sqlite` database in the Pi agent directory records
  chat IDs, names, project and session paths, creation time, model, tools and access policy. The name
  defaults to the first 80 characters of the task. Reply previews use up to 12,000 characters from
  loaded sessions. Saved replies and the initial task can also be requested from the chat archive. Attaching a reply leaves the parent message unsent.
- Read-only scope limits the agent's permitted tools. Extensions run in the same process. Use a separate worktree when changing the same files in parallel.

## December desktop follow-up

| Where | Available controls | Limits and storage |
| --- | --- | --- |
| Subagents | Toggle Separate Git worktree when starting a task from an eligible registered Git root. Inspect its branch and starting revision. Open a saved task or reply without restarting the agent. | Starts at committed HEAD. Local edits and untracked files stay in the original folder. Separate checkouts share Git history and OS permissions. Use Review changes to integrate committed work or remove an eligible worktree. |
| Terminal | Open Recover tabs after returning to a saved conversation. Restore a tab or forget its profile. | The local profile database stores shell type, dimensions, time, hashed chat identifiers and reconnect keys. Trust and shell access are checked again. Surviving shells retain recent output for 5, 15, 30 or 60 minutes after a backend crash, as chosen before starting the shell. Explicit quit ends the shells. |
| Permissions → Project limits | Set the maximum mode, blocked tool names and optional per-chat dollar budget. Open sessions receive policy changes while idle. Linked workers inherit the project ceiling. | Policies stay in gui-project-policies.sqlite outside the repository. Relaxing a limit leaves current modes unchanged. Unknown spend pauses budgeted work. Requests already in flight can exceed the estimate. External services can charge separately. |
| Home → Activity | Open recent notifications and manage scheduled tasks. Create a reminder or opt into automatic read-only subagent runs from the conversation menu. | Local event history retains up to 250 recent event records over 30 days. Task prompts and project notes in gui-activity.sqlite are plaintext. Automatic runs can incur charges. |
| Conversation | Keep project notes, attach a copy to a draft, inspect loaded extension event handlers, or transfer selected messages with optional notes. | Notes require a trusted project. Plain-text handoffs require manual review for sensitive data. Importing attaches text to a draft. |
| Settings → Installation | Schedule or create encrypted local snapshots. Extract a copy or select missing files to restore. | Back up the entire snapshot folder. Keep the passphrase separately. No automatic changes to active settings or chats. |
| Providers, Marketplace and MCP | Manage named accounts using Pi login, check credentials or refresh catalogs, review declared dependencies and choose a published npm release, sign in to a supported MCP server and reconnect. | One active credential per provider. A catalog check cannot confirm billable generation. Installing an older release cannot undo external side effects. |
| Git review and Files | Inspect GitHub PR and CI information on request, resolve and stage conflicts, manage worktrees, discover nested repositories and search names or file contents. Review notes persist on this device. Structured file previews supplement HTML and image previews. | The GitHub lookup needs connectivity and access. Notes stay local until you confirm publication. Removing a worktree requires a clean, inactive checkout. |
| Dictation and attachments | Check a local speech endpoint, choose models and use on-device speech if supported. Attach a reviewed URL and excerpt or open a link in the browser. | On-device recognition and language-pack support depend on the host. A URL attachment does not scrape or automate the page. |

### Scheduling and recovery boundaries

Automatic scheduling requires the original loaded parent chat, unchanged model, available permissions and an idle, online session. Only an explicit scheduling action arms a task. Overdue runs outside the short grace period and tasks whose approval expired go to manual review. A restart clears automatic consent. Check the original conversation before repeating an interrupted submission. Recurring runs use local calendar days. Reminders appear in Home.

A snapshot includes eligible Pi session logs, selected interface preferences, routing, user settings, prompt and skill Markdown, worker links, project policies and the activity database. Files stream independently into an authenticated encrypted archive under the agent directory. Backup size is limited to 32 GiB and 50,000 entries. Project files, shell output, separate credential stores, unsent drafts, installed packages and custom provider or MCP configuration are excluded. Settings and chats may still contain secrets. Keep extracted copies private. A recovery folder is for manual inspection and migration.

## Phase 1 reliability changes

- **Subagents.** Commit changes in the child using Git review. Open Subagents in the parent and select Review changes. With a clean parent, confirm a fast-forward or stage a conflict-free result for a separate commit. Resolve conflicts in Git. Removing an inactive clean checkout preserves the branch and transcript. The app declines removal when ignored files, local changes or worktree locks remain.
- **Terminal and jobs.** In a saved chat open Recover tabs. A detached helper can keep the live shell and up to 256 Ki characters of output in memory during the recovery window. When the helper exits, recovery starts a new shell. Commands are never replayed. Freebuff background requests handled by the bundled adapter use Jobs and require the background feature.
- **Queue.** Web Locks give one window at a time control of a saved chat's composer within a browser storage origin. Stored queues wait for image persistence before dispatch. Home → Pending chats lets you recover text and images when the original chat is missing. Temporary chats stay in memory. Review uncertain delivery before resending.
- **Project limits.** Exact tool names apply to the project and linked workers. Blocking a built-in also covers corresponding bundled Freebuff aliases. The application cannot constrain what arbitrary third-party code does outside Pi's tool calls. Each linked chat has an individual budget and can also count toward the shared daily project budget. The main conversation records routing usage, including unsuccessful decisions with reported usage. The live view and usage report use the same local pricing rules. Optional external catalog comparisons remain separate.
- **Configuration.** Typed and raw edits use one writer with a backup and a disk revision check. The form and JSON views share one draft. Copy unsaved edits before choosing to discard changes and reload an externally modified file.
- **Long sessions.** The task panel reads newly appended entries and walks back through history on branch changes. Performance numbers still require measurement on the resulting desktop build.

## Phase 2 everyday productivity

| Area | How to use it | Boundaries |
| --- | --- | --- |
| Subagent profiles | In Subagents, create a named profile with role instructions, model, tools and worktree preference. Choose it again in another project and supply a new task. | Profiles live in this device's interface storage. The server checks availability and permissions at launch. A profile cannot grant access. |
| Objectives | In a saved parent chat, add an objective in the conversation menu. Mark it active, paused or done. Find unfinished work in Home → Activity. | Manual status, up to 100 per chat. Saving an objective never starts a turn. |
| Project memory | In the same panel, add, edit, pin, search or remove project notes. Attach selected text to the draft to share it. | Up to 100 entries per trusted project. The previous note migrates on first open. Saved entries are plaintext in the local activity database. |
| Scheduling | Open Schedule a task in the original conversation. Edit the time, prompt or recurrence and explicitly authorize the current model for automatic runs. | The original loaded chat must be idle and eligible. After restart, review and authorize again. |
| Provider accounts | In Settings → Providers, add and name another login, activate a saved account, rename it or forget an inactive one. | One active account per provider across chats and Pi CLI. Pi uses `auth.json`. Inactive credentials are stored locally in `gui-provider-accounts.json` with user-scoped DPAPI protection on Windows. The other platforms still use local file permissions. Both files are excluded from snapshots. An OAuth refresh can reset the active label when the provider supplies no stable identity. |
| GitHub | In Git review, preview and confirm a draft or ready pull request from an already pushed branch. Publish a saved thread as a general review comment. | Requires GitHub access. Remote head must match the reviewed commit. The app does not push branches. Eligible committed diffs can publish an inline comment after preview and confirmation. Other comments apply to the PR as a whole. |
| Content search | Open Repositories and checks and select Search file contents. Matches include a path, line number and excerpt. | Searches the project and nested repositories. Skips hidden and common build folders. Limits include 100 matches, 4 seconds, 48 MiB per scan and 2 MiB per UTF-8 file. |
| Turn undo | Open Review turn undo. Check tracked files and optionally rewind the conversation when offered. | Stages changes and attempts rollback on failure. Requires hard links. Rewind requires the latest eligible single-request turn in the live chat with its original branch tip. Shell effects and untracked changes remain outside undo. |
| Extension dependencies | In Marketplace → Installed, open Versions or Dependencies. Inspect direct dependency ranges, review a suggested release, reinstall or return to the last recorded npm version. | Uses the Pi package manager. Checks known Pi peer ranges and resolvable local versions. A release must remain available on npm. This does not undo package scripts, repair arbitrary dependency trees or restore settings. |
| Backups | In Settings → Installation, create a snapshot once or repeat hourly, daily or weekly. Select a snapshot to extract or preview restoration. Choose missing chats, settings, instructions, prompts, skills or interface preferences. | The schedule holds the passphrase in memory until stopped or the app exits. It waits for idle chats and keeps existing snapshots. The scheduling window refreshes its preference snapshot each minute when available. The last successful snapshot is retained in memory. Restoration skips existing files and keys. Databases require separate extraction and manual migration. |

## Phase 3 production polish

- Appearance has independent size controls for the sidebar, chat, composer, headings and code. Preview a sample chat while adjusting the background. Side Rays and Light Rays fall back to solid.
- Terminal tabs support two equal panes and local font and cursor preferences. Notification sounds are optional. Windows users can turn off taskbar flashing.
- Settings → Installation shows an estimate of browser storage. Optional age rules hide inactive saved chats on this device. Restore automatically archived conversations together or unarchive one in the sidebar. Archiving never deletes session logs.
- Shared settings requests cancel on navigation and time out after one minute. Skeletons reserve layout and skip short loading flashes. Error notices wrap long messages.
- The Windows x64 package includes whisper.cpp and a quantized multilingual Tiny model. Offline Whisper accepts up to one minute at a time and puts the transcription into the draft. The local endpoint remains available. Microphone and CPU compatibility need hands-on confirmation.
- The five non-English catalogs include machine-translated additions. Review translated copy in context. Provider output, extension text and some dynamically assembled messages can remain in English.

## Phase 4 optional expansion

| Where | What to expect |
| --- | --- |
| Composer → Attach files or a web page | Open a URL in a separate private desktop webview. External links remain available if preview is unavailable. Manage private windows, navigate, reload and copy a page location from the composer. Mark up a manually supplied screenshot with up to nine points. |
| Visual feedback | Paste or choose a screenshot, mark a detail and attach it with the page URL and your comments. Capture is manual. Check the draft before sending. |
| Activity → Workflows | Create reusable prompts with double-brace variables. Fill and preview a template in the composer or scheduled task editor. Saving a template never starts a run. Schedules use a copy and retain the existing authorization rules. |
| Add project → Remote | Choose a mounted network share or SSHFS path. Save a shortcut, recheck access or forget the shortcut. Mounting and authentication belong to the OS. Commands run on this computer. A readable mount point alone cannot prove the remote service is online. |
| Share excerpts → Shared inbox | Choose the same synchronized folder on each device. Review a note or excerpt before publishing. Open the inbox to see the latest 50 messages and reply or attach text to your draft. Refresh runs every 15 seconds while connected. |

The shared inbox writes individual plain JSON files under **Oh My GUI Inbox**. Share only with trusted people. The sync provider handles permissions and transport. Names are self-reported. Disconnecting stops refresh and leaves existing files on disk. Only explicitly published text is shared. Live sessions, credentials, projects and machine settings remain separate.

## Desktop follow-up after the four phases

- The saved queue checks ownership and delivery before retrying. Review any uncertain messages before resuming. Read receipts for recent completed turns are shared by windows on the same origin.
- Projects can require separate worktrees for writable workers. Shared working directories have an in-process overlap guard. These controls do not isolate arbitrary processes. An interrupted worker task can be recovered as a draft.
- Home → Activity has a cross-project objective board, checklists, project filters and recent schedule history. Scheduling still requires the original authorization and a running application.
- On Windows, Desktop notifications → Keep awake during work delays automatic sleep during active turns and background jobs. Terminal appearance includes font selection and in-app bell alerts. Reconnection to surviving shells is opt-in.
- Use Settings → Installation → Measure disk usage to inspect chat, backup, skill, prompt and package file sizes. Large or inaccessible folders can return partial results. The scan skips links and never removes files.
- Read aloud uses local system voices when available. Response language preferences apply through the desktop Pi workspace extension. Light and dark file editor syntax palettes are configured separately.
- Provider configuration includes pricing overrides and catalog diagnostics. Prices are estimates. Billing enforcement and simultaneous credentials for different chats remain open.

## Isolated commands, remote terminals and scheduled workflows

- **Permissions → Project limits → Sandbox agent shell commands** requires a trusted project, a local Docker Linux engine and an existing alpine:3.21 image. The app never pulls images or falls back to a host shell. Enabling isolation closes interactive terminals and blocks background shell jobs and external model tools. Commands run in separate offline containers as an unprivileged user. The read-only snapshot excludes dot entries, links, common credential and build files, and dependency folders. Source files can still contain private data. Limits include 128 MiB of source, 15,000 entries, 512 MiB of container memory and 85 seconds per command. Use Pi file tools for edits. Those tools and extension code run on the host. This setting does not isolate the whole Pi runtime.
- **Terminal → Connect via SSH** opens a user-controlled remote shell for an eligible trusted project. Configure the system OpenSSH client and verify the host key independently first. Select Start Pi on the remote host to review an absolute POSIX directory and launch the installed remote CLI there. The remote environment supplies its own permissions, settings and provider credentials. SSH tabs do not automatically reconnect. Local desktop conversations continue to execute locally.
- **Activity → Workflows** supports an initial prompt plus five more steps within 8,000 characters. Inserting a template into chat combines steps. Use Schedule a task and explicitly authorize automatic execution for a sequence of independent read-only subagents. A successful child completion allows the next step. Outputs remain in their individual chats. Pausing stops future steps. Stop an active child in Subagents. If the original application session ends, review and reauthorize the schedule.
- **Permissions → Project limits → Daily project budget** counts new reported usage from registered chats and workers while enabled. The counter resets at midnight UTC. Unknown pricing or reaching the threshold pauses new model requests. Parallel calls already running can exceed the estimate. Independent SSH and third-party activity is outside the meter.

## Remaining work from the comparison

1. Runtime verification is outstanding. Exercise crashes, interrupted submissions, duplicate windows, cross-chat editing, quota expiration, project isolation, terminal recovery, backups and Git restore. Measure sustained memory, startup, GPU and long-history costs.
2. Terminal continuity beyond the recovery window or across machine restarts, persistent unattended scheduling, automatic cross-device delivery and shared notification read state remain open.
3. Full machine restoration, simultaneous per-chat account selection, hard spending enforcement and bundled speech on macOS and Linux remain open.
4. Arbitrary hook editing, automatic transitive dependency repair and autonomous pursuit of saved objectives remain outside this build.
5. Native remote project and session management, full runtime isolation, browser automation, hosted account sync and live multi-user editing remain outside this build.
