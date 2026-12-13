<p align="center"><img src="site/assets/brand.svg" alt="" width="54" height="54"></p>

<h1 align="center">Oh My GUI</h1>

<p align="center"><strong>Pi, in one workspace. From chat to code.</strong></p>

<p align="center"><a href="https://ohmygui.com/">Website</a> · <a href="https://github.com/Quaii/oh-my-gui/releases">Releases</a> · <a href="#showcase">Showcase</a> · <a href="#get-started">Get started</a></p>

Oh My GUI is an independent desktop app for [Pi](https://github.com/badlogic/pi-mono), the coding agent, with project chats, live agent activity, and your files in one window. It runs the official Pi SDK in-process and uses the providers, models, and tools you already have configured. The same interface runs in your browser.

## Version 0.2

Version 0.2 brings the Pi SDK into a more personal desktop workspace: guided setup, provider account sign-in, configurable tools, and eight workspace themes. Development now happens on [`main`](https://github.com/Quaii/oh-my-gui/tree/main).

The 0.2 source is available on `main`. A packaged 0.2 release is not published yet; [Releases](https://github.com/Quaii/oh-my-gui/releases) lists the installers currently available and their supported platforms.

## Showcase

[![A project conversation in Oh My GUI with the Atlas project sidebar and a CSV import review](site/assets/project-chat.webp)](site/assets/project-chat.webp)

### Inside the workspace

Start from a project folder.

| Resume your work | Follow the agent | Review the project |
| --- | --- | --- |
| [![Home overview with projects and recent chats](site/assets/workspace-overview.webp)](site/assets/workspace-overview.webp) | [![Expanded agent activity showing files read in an Atlas chat](site/assets/project-activity.webp)](site/assets/project-activity.webp) | [![Atlas file editor open beside a conversation](site/assets/project-files.webp)](site/assets/project-files.webp) |
| Find running chats and recent conversations on Home. | Open activity, see what ran, and steer the conversation. | Open source files beside the conversation. |

### A theme for your work

[![Eight 0.2 palette previews: Graphite, Carbon, Ash, Ink, Paper, Linen, Frost, and Sage](site/assets/themes-0.2.svg)](site/assets/themes-0.2.svg)

Four dark themes and four light themes. Customize the background, shader controls, sidebar, typography, and workspace and editor icons in Appearance.

### Repository at a glance

[![Overview card with repository statistics, the in-process Pi runtime, recent session activity and the feature surface](site/assets/overview.webp)](site/assets/overview.webp)

Regenerate it from real repository and session data with `npm run overview:capture`.

### The way you want it

Make a theme your own with a custom background, accent colors, fonts, icons, scaling, corner radius, and glass effects. The [interactive Appearance demo](#project-website) uses the app’s actual settings page.

[![Appearance settings showing theme presets and background previews](site/assets/appearance.webp)](site/assets/appearance.webp)

## What you can do

- **Organize ongoing work.** Group chats by project, pin the ones you revisit, and resume conversations from Home.
- **Stay in the conversation.** Inspect tool activity, queue follow-ups, steer a running turn, and revisit earlier messages.
- **Work beside your files.** Inspect changes and edit files next to the chat. The editor checks for external changes before saving.
- **Connect your models.** Sign in to providers that support account login, or use an API key. Add compatible custom providers and discover their model catalogs.
- **Configure Pi.** Assign models to roles and work with skills, MCP servers, prompts, and extensions. Providers registered by Pi extensions appear alongside built-in providers.
- **Settle into your workspace.** First-launch onboarding guides you through Pi tools, appearance, and notifications. Use the tray to return to the app and enable notifications for completed turns and agent questions.
- **Track usage.** Review token counts and estimated API costs aggregated from your Pi session history.

## Pi presets and packages

Choose a preset in desktop setup or **Settings → Pi presets** in either host. Customize the switches and save; changes are applied when the current session can reload safely. Presets are app preferences in `web-control.json`. They preserve existing Pi packages, launch flags, routing and project trust.

| Preset | Included |
| --- | --- |
| Essential | Pi SDK, native MCP and tool search, session usage and cost estimates |
| Recommended (default for new setups) | Essential plus `/plan`, tool approvals, run checkpoints, file rollback, diagnostics, background jobs, questions, tasks, web access and one approved delegation per run |
| Power User | Recommended plus context reduction, local Modern Web Guidance and up to two delegated tasks or reviews per run |

Use the shield in the composer to change model tool permissions for an idle session. Choose Request permission, Auto mode, or Full access. Auto mode allows routine work in trusted projects and asks before riskier actions. Project trust and tool selection stay separate. Send `/plan` alone to toggle read-only planning. Recommended also asks every 12 tool rounds before continuing. These checks do not isolate extension code. Bundled web tools ask before use. Searches can reach external services and use separately billed providers. The bundled delegate sends only the displayed task to the current model, with no tools or recursion and up to 1,024 output tokens. Pi records returned usage. Estimates can omit external costs or models with missing prices.

Open **Session controls** beside the shield to restore Pi edits, inspect diagnostics, manage jobs or check context reduction. Available sections depend on the enabled tools. [See how these tools work](PACKAGES.md#session-controls).

Marketplace lets you search Pi packages, sort by downloads or update time, and manage installed packages. Packages show publisher artwork when available, monthly downloads, and links to their source. Installation requires npm; choose user scope or a registered, trusted project. These packages also affect the Pi CLI. See [package selection and testing](PACKAGES.md).

## Get started

### Desktop

Check [GitHub Releases](https://github.com/Quaii/oh-my-gui/releases) for packaged builds or build your own from the [desktop guide](DESKTOP.md). Windows setup checks npm for the latest compatible Pi on every install or reinstall. The first install requires internet access. To update later, go to Settings → Installation → Check Pi updates, install the update, then quit and reopen Oh My GUI. Your system CLI is unchanged.

### Browser or source development

Install Node.js 24 or newer, then run:

```sh
git clone https://github.com/Quaii/oh-my-gui.git
cd oh-my-gui
npm ci
npm run dev
```

Open [localhost:5317](http://localhost:5317). The API runs on port 4317. For a production browser build, run `npm run build` and `npm start`, then open [localhost:4317](http://localhost:4317).

`PI_BIN` selects a specific Pi CLI executable (optional; used for native maintenance operations). `PI_CODING_AGENT_DIR` selects the Pi agent directory, which defaults to `~/.pi/agent`. `PI_MODELS_PATH` overrides the `models.json` location. `OMP_API_TARGET` points Vite to a separate local API. `PORT` and `HOST` configure the server’s loopback address.

## How it fits together

The React interface runs in a browser or the Tauri desktop shell. A local Node server runs the Pi SDK in-process and bridges HTTP and server-sent events to the GUI. Sessions, configuration, and usage come from Pi’s agent directory; native maintenance actions use the optional Pi CLI. Model requests still go through the providers you configure. See the [GUI coverage audit](CAPABILITIES.md) for capability and verification status.

## Development

| Area | Start here |
| --- | --- |
| Interface | [web/src](web/src) and [design guide](DESIGN.md) |
| Local API and runtime bridge | [server/src](server/src) and [shared helpers](shared) |
| Desktop shell and packaging | [src-tauri](src-tauri) and [desktop guide](DESKTOP.md) |
| Contributing | [Project instructions](AGENTS.md), [agent skills](.agents/skills/README.md), and [asset credits](ASSET-CREDITS.md) |

```sh
npm run typecheck
npm test
npm run build
npm run docs:check
```

The live chat and routing checks in [scripts](scripts) use a configured model and make disposable test requests. See [GUI coverage](CAPABILITIES.md) for the isolated audit commands.

## Project website

Run `npm run site:build` and `npm run site:preview` to see the [project website](site/index.html) and its interactive Appearance demo at [localhost:57102](http://localhost:57102). The demo renders the web app’s Settings page with navigation locked to Appearance. It runs without a Pi runtime or credentials.

The live website is [ohmygui.com](https://ohmygui.com/). The [Pages workflow](.github/workflows/site-pages.yml) publishes from `main` through GitHub Actions. Run **Publish project website** from the Actions tab with `main` selected to build and deploy `dist/site/`. [GitHub Pages configuration guide](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
