# Pi package selection

The December 11, 2026 review started with the [Pi catalog](https://pi.dev/packages) and npm’s `pi-package` tag. The registry returned 5,250 distinct names before pagination repeated. Of those, 702 showed at least 1,000 weekly downloads in the search index. This was an automated metadata screen. Only the shortlist received individual review. The live catalog changes, and npm search and weekly download statistics can disagree.

## What the harness needs

Start with the capabilities a user needs to finish a task safely. Check each against the actual GUI and Pi SDK before introducing a dependency.

| Need | Current coverage | Remaining work |
| --- | --- | --- |
| Decide what the agent can do | Use the composer shield to switch an idle session between Read only, Ask first and Pi defaults. Project trust and tool selection stay separate. | No operating system isolation. A read can access files outside the workspace. Package hooks, manual commands and child agents have separate behavior. |
| Track usage | Session cost estimates, approval for web access and delegation, optional confirmation every 12 tool rounds. | Independent services can charge separately. |
| Plan and clarify work | Read-only planning, structured questions, saved tasks and progress on the active session branch. | Tasks describe the agent’s reported progress. They cannot establish that tests passed. |
| Find information | Native file tools, MCP and tool discovery, optional documentation, web access and older output reduction. | Measure task accuracy, cache effects and cost before making reduction standard. |
| Verify and recover | File diffs, guarded per-file restore, compiler checks, editor undo and session history. | Switching conversation branches does not restore files. Shell edits require separate recovery. |
| Delegate or run in the background | Bounded delegates, user-started shell jobs and one-shot model requests. | Independent subagents are outside the app’s accounting. |

Ask first allows built-in file inspection, tool discovery, bundled local guidance, clarifying questions and task tracking. It confirms other model tools including shell commands, edits, MCP and code execution. Read only also blocks task updates and delegation. Plan mode enforces the same restrictions until exited. Session overrides reset when the runtime restarts. Launching with `--no-extensions` skips the in-app policy and optional features.

## Session controls

The sliders button beside the composer shield shows only the tools enabled for that session. The following comparisons use package documentation and npm weekly downloads checked on December 11, 2026. Package adoption changes over time.

| Capability | Packages evaluated | Implementation choice |
| --- | --- | --- |
| File rollback | [Pi Undo Redo](https://pi.dev/packages/pi-undo-redo) and [Pi Workspace History](https://pi.dev/packages/pi-workspace-history) had 93 and 505 downloads. | Capture successful built-in edits and writes through SDK hooks. Reuse editor path, UTF-8, size and version checks. Restore individual files independently from conversation history. |
| Background work | [Pi Background Tasks](https://pi.dev/packages/pi-background-tasks) 2.6.10 declares a Pi 0.x peer. [Pi Better Background Tasks](https://pi.dev/packages/pi-better-background-tasks) focuses on durable shell jobs. | Use Pi’s cancellable built-in shells and direct model API. The GUI owns live output, cancellation, limits and usage. |
| Context | [Billion Context](https://pi.dev/packages/billion-context) changes long-session compression. [Pi Context Prune](https://pi.dev/packages/pi-context-prune) had 508 downloads. | Use Pi’s context hook and retrieve original output on demand. Avoid an additional summarization model. |
| Diagnostics | [Pi Lens](https://pi.dev/packages/pi-lens) starts language servers and can run formatters and linters. | Reuse TypeScript 5.9.3 as a runtime dependency. Check the touched file without loading executable project plugins or applying automatic fixes. |

### Files and checks

File checkpoints store previous text locally in `gui-file-history.sqlite` under the Pi directory, up to 20 changes per session and 100 total. These copies can include sensitive text. Deleting a chat through the app removes its checkpoint records. Removing a transcript manually skips that cleanup. Disable the feature to stop new captures. Only persisted sessions and ordinary workspace text files up to 2 MB qualify. New-file rollback removes the unchanged file. Other restores write the previous contents. A changed hash, missing file or link prevents restore. Confirm the affected file in **Files**. Reload open editor copies when ready. Changes made through shell commands, other tools or manual edits are outside this history.

Automatic diagnostics check changed JS, TS and JSON files after successful Pi edits or writes, including the first ten compiler messages in the tool result. The TypeScript language service runs in a separate process with a 15-second deadline. It uses local compiler options and a file-level program. It does not run project scripts, a complete project build, language servers or formatters. These results describe the version Pi wrote.

### Jobs and context

Background jobs are started by the user. Each live session supports two at once and retains twelve recent jobs with the last 16,000 characters of each output. Shell jobs require an active built-in shell in a trusted project and have a 30-minute timeout. They run directly, outside extension tool approval hooks. A model job sends only the entered text, without tools, and requests up to 1,024 output tokens. Job output stays in memory. Ending the runtime cancels jobs. Usage attributed by Pi is recorded in session history.

Power User enables context reduction. It preserves the four most recent supported results, errors, images and user messages. Older repeated file or shell outputs over 2,000 characters can be replaced by references. Outputs over 12,000 characters retain the first and last 2,000. The model can retrieve omitted text with `recall_output` in 8,000-character pages from the active session branch. Reductions affect the outgoing context copy. The GUI reports characters omitted, which do not directly measure token costs or cache savings.

## What ships

The SDK and four optional packages are locked in [server/package.json](server/package.json) and the root npm lockfile. Essential leaves the optional packages off. Selecting a preset does not run npm, change Pi project trust or remove existing CLI packages.

| Component | Decision | Reason |
| --- | --- | --- |
| [RPIV Ask User Question](https://pi.dev/packages/@juicesharp/rpiv-ask-user-question) 2.16.0 | Recommended and Power User | Uses Pi’s RPC dialogs for choices and typed answers. |
| [RPIV Todo](https://pi.dev/packages/@juicesharp/rpiv-todo) 2.16.0 | Recommended and Power User | Persists a task list in the session. The composer reads the active branch and omits deleted tasks. |
| [Pi Web Access](https://pi.dev/packages/pi-web-access) 0.48.0 | Recommended and Power User | Search, source checks and fetching work through Pi tools. Model-initiated web tools ask for approval. Provider routing, summary workflows and manually invoked slash commands can incur separate fees. A separately configured npm copy takes precedence. |
| [Modern Web Guidance](https://pi.dev/packages/modern-web-guidance) 1.0.4 | Power User | The app runs pinned search and retrieval commands locally with telemetry off. It omits the package’s auto-triggering skill and its npx instructions. |
| Plan mode, tool approvals and delegation | Pi SDK extension | Uses the GUI confirmation dialog. Delegation has no tools or automatic retries. Each run permits one task or two in Power User. Declined tasks consume the allowance. |
| MCP and tool search | Pi built-ins | [Pi MCP Adapter](https://pi.dev/packages/pi-mcp-adapter) would replace native behavior and change MCP configuration. |
| [Billion Context](https://pi.dev/packages/billion-context) | Browse only | Changes how context gets compressed and restored. Test long-session recall, cache use, recovery after interruption and cost per solved task before adopting. |
| [Context Mode](https://pi.dev/packages/context-mode) | Browse only | Overlaps with existing context management. Its Elastic License 2.0 needs separate consideration for distribution. |

## Marketplace

[Selected releases](shared/marketplace.ts) have explicit versions, licenses, repositories and impact notes. The server requires at least 1,000 weekly npm downloads and 100 GitHub repository stars. These are editorial defaults. Stars can be for an entire monorepo. They say little about an individual extension’s quality. The [server](server/src/marketplace.ts) also checks identity, package metadata, deprecation, repository status and installation scripts on the selected release. It blocks installation if evidence is missing. This check covers the top-level release. It does not audit every dependency or sandbox package code.

- [Context7](https://pi.dev/packages/@upstash/context7-pi) 0.2.0 sends library questions to an external docs service.
- [CC Safety Net](https://pi.dev/packages/cc-safety-net) 2.9.5 adds an independent check for destructive commands.
- [Pi BTW](https://pi.dev/packages/pi-btw) 0.9.1 handles side questions via `/btw <question>`. Additional model runs can use main chat context and incur charges.
- [Pi Subagents](https://pi.dev/packages/pi-subagents) 0.90.0 runs full child agents. Its background jobs, prompts and commands can spend beyond the bundled delegation limits. It stays out of all presets.
- [Plannotator](https://pi.dev/packages/@plannotator/pi-extension) 0.29.29 uses a separate browser for visual review. Its command is `/plannotator-plan-mode`.

Opening Marketplace requests public release statistics from npm and GitHub. Community search sends your search terms to npm. Pi persists installs for the chosen scope. Project installs require saved trust. Restart existing sessions after a change. Removing a package in Marketplace affects the Pi CLI in that scope. For other sources, use Pi’s own package management after independent review.

## Compatibility and cost checks

Run `npm test`, `npm run typecheck`, `npm run desktop:prepare` and `npm run desktop:check`. The [preset tests](server/tests/presets.test.ts) exercise SDK registration, planning, denial, local guide search, parallel delegation using an in-memory provider substitute, and usage. [Listing tests](server/tests/marketplace.test.ts) cover refusal when evidence changes. When adding a release, use a temporary home and agent directory, install its exact source, inspect the loaded tools and commands, remove it and verify the original settings. Exercise interactive flows in the GUI before promoting a package to a preset.

For a paid evaluation, pin the model, provider pricing, reasoning level and harness versions. Use the same 15–20 Terminal-Bench 2.0 tasks with three repetitions per configuration in isolated Harbor runs. Compare stock Pi, stock Oh My Pi, Essential and Power User. Record the task list, approvals policy, timeouts, spending ceiling, task outcomes, request count, input/output/cache tokens, elapsed time, retries and delegated calls. Divide total spend including failures by successful runs. Reconcile invoices with Pi usage, including child processes. A small subset cannot establish an official benchmark ranking.
