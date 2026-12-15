# Oh My GUI — Design guide

The current interface is a working agent workspace: a quiet navigation rail, an inset conversation
panel, an optional peer editor, and floating controls above a continuous background. Typography,
spacing and material hierarchy do the work. Preserve this composition when fixing bugs or adding the
desktop shell. New decoration is not a substitute for consistency.

This guide records the approved shared web and desktop design. Values below
describe default UI scale; user appearance overrides remain supported. Read the final matching rules
in [index.css](web/src/index.css): the file contains older declarations superseded later in the cascade.
Do not copy an early rule or a third-party component's stock styling as the product specification.

## Project website

The [project website](site/index.html) uses a continuous light-to-dark background with the app’s
Steel tones and dot texture. The top navigation and carousel arrows use translucent white over
live backdrop blur. Navigation labels adjust for the light hero and darker content. The project chat
levels on scroll, and the workspace carousel fades at the viewport edges while keeping the inner
part of each neighboring preview solid. Frosted arrows overlay the active screenshot on hover and
keyboard focus and stay visible on touch devices. Dots below the carousel mark the current preview.
Between Overview and Workspace, Tools compares the three Pi presets in equal columns that stack
on phones. Keep package costs visible and direct installation to the in-app Marketplace.
The theme slices form a display-only gallery. The app’s actual Settings page is visible below, locked
to Appearance, where only the settings content scrolls. Motion respects reduced motion.
The page scrollbar is a thin, trackless thumb that appears when the pointer nears the right edge.

## The material hierarchy

There are three distinct surface roles. Do not turn them into a single universal glass style.

| Role | Current treatment | Where it belongs |
| --- | --- | --- |
| Canvas and navigation | Full workspace background with floating navigation by default | App shell, conversation background, navigation |
| Ordinary cards | Solid `--sidebar` by default; optional translucent-card preference | Home, settings groups, appearance choices, usage cards |
| Floating surfaces | Restrained tinted transparency and backdrop blur | Breadcrumbs, toolbar buttons, context cards, response actions, changed files, editor card |

`glass` controls menus/popovers/dialogs and related overlays, defaults **on**. `glassCards` controls
ordinary cards, defaults **off**. `translucentSidebar` controls the full-height sidebar and defaults **off**. Floating workspace surfaces are
intentional product treatments with their own selectors; they are not all governed by `glassCards`.
Do not make ordinary cards brighter to contrast with the background, or enable glass globally as a fix.

The shared `.workspace-floating-surface` treatment is background mixed at 74% with transparent,
28px backdrop blur and saturation 1.1. Changed files and compaction summaries use this same class
as the GitHub and Session cards, without a separate sidebar tint. It normally has a 12px
radius; the editor card explicitly uses 14px. General menu glass uses its own 24px blur treatment;
tooltips, project dialogs and some controls have explicit overrides. Shared tooltips use a rounded
bubble with a curved tail in the same material. Reuse the owning class for these treatments.

## Color is semantic

[theme.ts](web/src/lib/theme.ts) defines fourteen presets. The dark picker starts with Graphite,
Carbon, Ash and Steel, with Midnight, Forest, Plum and Espresso below. The light presets are Paper,
Linen, Sage, Mist, Rose and Sand. Carbon (`carbon`) is the application default. The selected theme
and validated overrides feed semantic CSS variables through [appearance.ts](web/src/lib/appearance.ts).

| Graphite reference palette | Hex | Semantic use |
| --- | --- | --- |
| Panel | `#111112` | Base workspace background |
| Sidebar | `#1c1c1e` | Navigation and default ordinary-card surfaces |
| Tile | `#232326` | Raised/secondary surface step |
| Border | `#343438` | Subtle boundaries |
| Accent | `#ff5f2e` | Default primary; changes with theme/custom accent |
| Foreground | `#f0f0f3` | Primary text |
| Subtle | `#a3a3ad` | Secondary text |

These are preset inputs, not colors to paste into components. Use `--background`, `--sidebar`,
`--card`, `--border`, `--foreground`, `--muted-foreground` and `--primary`. Ordinary cards explicitly
use `--sidebar` despite the separate `--card` token. User overrides cover accent, background,
foreground, sidebar, chat area, user messages, replies, code blocks and divider color.

Surfaces and controls have no resting one-pixel outlines. Use a surface fill to make boundaries
clear, and reserve lines for meaningful separators and chart guides. Keyboard focus uses a visible
outline or ring. Selection usually changes the surface by one step, with accent text or a small check. Avoid large
accent-colored panels. Task completion and progress follow the active accent, never a fixed orange.
Reserve destructive styling for destructive actions. Verify muted text, dividers, provider marks and
tooltips in light themes as well as dark. The favicon uses the sidebar brand shape and current accent;
the browser title is `omp.`.
Desktop icon tiles center the visible brand bounds on both axes and scale the mark uniformly to
75% of its sidebar geometry. Keep equal opposing padding in both packaged and accent-updated icons;
the mark must not touch the tile edge. Packaged icons use Carbon's accent and background.

## Geometry and type

Conversation history keeps symmetric scrollbar space so opening running-turn controls cannot shift
messages sideways. Return-to-message actions live beside Copy beneath saved messages; do not insert
turn-number or restore-chat dividers between turns. Routine device mount notices stay out of the chat;
warnings, failures and actionable runtime output remain visible.

Geometry starts in [index.css](web/src/index.css). Tailwind spacing utilities and product CSS use
the same 4px unit. Use 2px for tightly joined details and 6px or 10px for compact control spacing.
Measure inner controls from their own panel edge. Screen insets belong to the app frame.

| Spacing role | Default |
| --- | --- |
| Outer app frame and split panes | 8px |
| Toolbar inset and button gap | 12px inset and 8px between buttons |
| Page gutters | 20–36px, based on available viewport width |
| Related controls and cards | 12px |
| Setting rows and compact context cards | 16px |
| Ordinary card padding | 20px, reduced to 16px at narrow widths |
| Major sections and dialog padding | 24px, reduced to 20px at narrow widths |

Let the parent stack own gaps between siblings. Use a padding token inside each surface and a
gap token between surfaces. Tighten responsive density by changing the scoped tokens where the
layout actually needs it.

| Element | Current geometry |
| --- | --- |
| Desktop sidebar | 264px expanded, 64px collapsed. Floating navigation has a 12px gutter around all four sides. |
| Floating panel | Sidebar or main panel. The selected panel uses the shared panel radius, default 18px. |
| Chat, editor and Settings toolbars | Shared toolbar height, inset and control size |
| Breadcrumb | 36px high with the shared toolbar inset on each side |
| Context cards | Equal 16px padding on every side; 12px stack gap; no shared background behind cards |
| Conversation/composer | Active chats align the message column, request cards and input at up to 72rem. The empty chat composer remains 752px wide at most. |
| Settings content | Shared max-width 72rem across pages and search results, with responsive gutters |
| General controls | Shared button/input base height 36px; small controls typically 32px |
| Component radii | 6px compact details, 8px items and tabs, 10px controls, 12px floating surfaces, 14px cards, 18px dialogs, 24px composer |

Use the closest existing radius role for each surface. The user-adjustable panel radius offers
8, 12, 18 and 24px and applies to inset panels and the user message surface. Native window clipping
follows the platform. Pills and dots use full rounding. Keep the same radius through hover, focus,
and inline message editing.

Geist is the default interface font; Geist Mono is the default code/metrics font. Headings inherit
the interface font unless customized. Chat defaults to 14px at line-height 1.7. Toolbar/row text is
usually 13px; metadata is commonly 10–12px. Settings page headings use 24px semibold; Home and the
new-session heading have their own responsive scale. Use weight and spacing for hierarchy, not
all-caps letterspacing. Keep labels vertically aligned with their controls and leave a deliberate gap
between each form label and input.

## Floating controls and scroll edges

Headers are transparent layout layers. Breadcrumb, search, restart and toolbar buttons own their
surfaces. Content scrolls behind them; there is no opaque full-width navigation slab cutting it off.
Use [ToolbarBlur](web/src/components/ToolbarBlur.tsx) and the existing masked gradient. The current
component renders **one** span: its final rule uses 14px blur and a continuous alpha mask; the texture
overlay helps suppress visible banding. Older three-span CSS is not a recipe to reconstruct.

The composer also floats over the transcript. Its blur begins gradually above the input and fades
at the sides; it is bounded to the composer frame, not a screen-wide solid footer. Transcript bottom
padding and scroll padding track the measured composer height so the final message can scroll clear.
Preserve pointer-event routing so the transparent layers do not block reading or clicking content.
The chat sidebar also scrolls behind its footer. Its bottom edge reverses the header blur, and
the transparent footer intercepts clicks across the button strip. Focused rows and the final chat
can scroll clear of the controls.

Do not put blur fades on every scrollable region. Ordinary editor, explorer, appearance-gallery and
list edges remain clear. [ScrollFrame](web/src/components/ScrollFrame.tsx) is deliberately a neutral
layout wrapper. Scrollbars are thin; shared scroll-area visibility fades without changing layout width.

## Navigation, Home and Settings

Projects are expandable folder rows. Their chats nest below a vertical connector; ordinary chats live
in a separate Chats section. Row hover surfaces keep inset from separators and match neighboring
controls. Project plus actions appear on row hover/focus, and remain available on touch. Collapsed
navigation still exposes chats and theme-aware tooltips. Settings stays at the bottom.

Home is a single-view dashboard showing up to three recent projects, three recent chats, and unfinished
work from saved state. Keep it compact instead of adding a long feed. Home never mounts the Task plan,
GitHub, Session or Agents floating cards. New project uses the same restrained sidebar-colored surface
as other ordinary actions; no decorative multicolor folder illustration.

The experiment defaults to **Sidebar** in Appearance → Sidebar theme → Floating panel.
A single canvas covers the window, including the gutters. Navigation uses the shared floating
tint and blur with the sidebar palette. The glass samples only the workspace. High contrast and
reduced transparency use a solid tint. **Main panel** restores canvas clipping, full-height
navigation and the previous backdrop preferences. Both layouts keep the same renderer mounted.

Settings uses the same sidebar and floating-panel language as chat. Back sits directly below the
sidebar brand, search sits on the left of the floating toolbar, and restart stays on the right.
Restart is a 36px icon control that expands its label on hover/focus. Reset
actions sit immediately **before** the right-aligned control and reveal on row hover/focus. Preserve
discoverable keyboard and touch alternatives. Design the workspace for tablets and desktops, starting at
768 CSS pixels wide. Keep split panes usable at narrower panel widths. The public website and its
embedded demo also support phones. The fixed desktop setup and installer keep their own dimensions.
Settings groups are Application,
Models & providers, Agent, Customize the agent, System, and Advanced. System includes installation,
updates, and credits. Advanced opens on demand and contains runtime maintenance, all settings, raw
config and capabilities. It collapses when moving to another Settings page. Advanced groups within
pages also start collapsed. The compact picker exposes Advanced as a submenu.

The workspace sidebar groups chats under Pinned, Projects, and Chats. Its single-line chat rows
show a spinner on the right during a running turn. Hover or focus replaces it with the pin and menu actions.
The filter menu groups pending questions, approvals, unseen errors and new replies in Inbox.
A chat becomes seen when its conversation is open in a focused window. Keep unread dots and errors
distinct from the spinner. Preserve the active filter when switching between chats.
Drag a chat onto a project or use Move chat from its menu. Project moves organize the sidebar
without changing the runtime's working folder. Pinned chats stay above Projects until unpinned.
The expanded chat list scrolls to the window edge behind the three footer buttons. The buttons
have individual surfaces and enough scroll clearance to reach the last chat above them.
The terminal and subagent buttons use the same floating toolbar controls as Files. The terminal docks
below the composer. Hiding the panel preserves its shells. Closing a running tab asks for confirmation.
The subagent dialog separates task entry from linked chats and keeps replies collapsed until review.
Both panels attach selected content to a draft and leave sending to the user.

Home uses its own navigation selection and toolbar without the active chat's project or plan usage.
Continue work surfaces running chats first, then recent conversations with previews. The secondary
column offers project chat shortcuts and recent conversations. Narrow layouts stack
these sections and keep the page scrollable.
Give skills separate controls for loading in Pi and showing in the slash menu. Keep the saved choice visible while an existing session waits for reload. Removal confirms before moving standalone skill folders
out of discovery. Marketplace separates bundled Pi presets, selected releases, community search and
installed packages. Keep costs and external services visible before the scope confirmation. Setup
uses the same preset buttons and per-tool switches. The composer shows Pi’s positive estimated cost
beside context usage, with token counts and pricing limitations in its popover. The shield shows the current tool mode. Its popover separates model tool controls from project trust and disables changes during work or planning. Saved tasks appear in a collapsed, scrollable list above the composer. Hide it when the active branch has no tasks.

Open Session tools from Chat actions. The Jobs shortcut takes users directly to the Jobs tab. Show running job counts on the button. Use the shared project dialog tabs for Files, Jobs and Context. Show only sections enabled for the session. Use one compact composer for background commands and model tasks. Keep output and diagnostics collapsed until requested. Prefer a short label or status over explanatory paragraphs. File restores require a second, explicit confirmation identifying the effect on disk. Keep editor drafts mounted and separate from restored files.

Settings section headers show their names without numeric item-count labels. Space adjacent
sidebar rows with the 4px token and separate groups with the 12px content gap.
Keep navigation icons in the Settings sidebar. Settings rows start with a 15px semibold label
and a short, left-aligned description beneath it. Use icons in cards for actions and status.
Use the shared spacing tokens for page gutters, card padding and rows. Use the section gap between
major groups and the content gap between related cards or a heading and its group. Let the parent
stack own the gap around its notices and cards. Use the shared Settings heading for page and
section titles, with the description directly underneath and actions on the trailing edge.
Settings cards
use the solid sidebar surface in every theme. The workspace card-glass preference applies to Home,
and menus keep their own material. Full-bleed canvas and table cards share the surface and section
spacing while their content defines its own insets.

MCP discovery starts when its settings page opens. Show the source, scope and transport alongside
each selectable server. Keep the runtime inventory distinct from import candidates, and show why
an entry is unavailable before the user tries to import it.

## Conversation and composer

Use [ZCode's desktop interaction patterns](docs/composer-interactions.md) as the starting
point for composer controls. Compare focus, overflow, navigation and submission behavior
alongside the visual layout. Offer only actions supported by the active Pi session.

The [question and permission card](web/src/components/ComposerRequest.tsx),
[plan review](web/src/components/PlanReview.tsx) and
[panel for lists and text prompts](web/src/components/ComposerPanel.tsx)
share the composer width immediately above the input. Use a 16px radius, 12px padding
and 12px gaps between sections. The title and choices scroll together. Keep the
footer visible and cap the card at the smaller of 72% of the viewport height and 42rem.
The chat draft can take more space when it grows. Collapse preserves the current answer.
Switching between requests retains each request's page, choices and draft response.
New prompts leave keyboard focus where it was. Sign-in, secret input and project trust
retain dedicated dialogs so they can be handled before the chat is available.

The composer's trailing controls run left to right: context usage, then Send/Stop.
They share a 36px control height. Context usage fits its icon and percentage.
The model, context and permission menus share a [composer anchor](web/src/components/ComposerMenu.tsx)
above the full draft. They use the same surface, motion and height limits. Filter models by
provider or text in either picker mode. Visibility switches share preferences with Models
settings. Bulk actions affect matching rows and preserve the selected model.
Separate current context usage and remaining space from cumulative session totals. Manual
compaction goes through Pi and keeps the draft intact. Confirm Full access before applying it.

Slash commands and @ mentions share the draft anchor. Keep keyboard focus in the textarea
while the list floats over the conversation. Arrows move through results, Enter or Tab
inserts the highlighted choice, and Escape dismisses the menu. Choosing a command leaves
room for arguments. Folder choices continue the path. In a trusted registered project,
two or more characters can also match nested Git files by name.

Keep attachments inside the prompt surface. Images, text files, pasted blocks and chat
excerpts share compact previews and a remove button. Opening a text preview edits the copy
that will be sent. A file mention inserts a path, while attaching a document sends its text.
The Stop square is centered and fills over half of the icon's canvas.
Completed replies show the reported cost beside a coin icon in the action bar.

User messages are compact right-aligned surfaces; assistant replies remain text on the canvas.
Progress updates, tool calls, reasoning, and system notes share one activity disclosure per turn.
The live **Thinking** disclosure stays in the conversation. The
[composer status row](web/src/components/ComposerStatus.tsx) shows task progress.
The queue has its own strip against the input. The latest turn with
successful file edits and the latest compaction summary use the same row, even after Pi
finishes. Open one panel at a time. Keep the report body scrollable above the input.
Historical reports stay collapsed at their original position in the transcript. File rows
expand to show the last reported diff and have a separate action to open the editor.
Only show aggregate line counts if every changed file has counts.
Questions, approvals and plans fold the queue and hide status buttons to make room for a response.
The tasks popover opens at the current step and keeps completed work available.
Live activity follows the newest entries until the reader scrolls back.
The reply streams in the transcript. When the turn ends its activity folds in place
beside the reply and changed-file summary. Tool rows use short labels and keep commands, sources,
and outputs in their details. Adjacent notes and thinking fragments stay grouped. Preserve the
native message indices for restore, branches, and file summaries.
The conversation timeline uses short ticks that extend near the pointer. Hover or keyboard
focus opens a theme-aware preview of the user message and the available reply excerpt.
The hovered or focused tick takes the highlight while the preview is open. Selecting a tick goes to
the original user message. Long timelines scroll within the rail. The Latest control appears only
when the transcript can scroll down.

Long transcripts keep lightweight anchors for offscreen turns. Search uses the source messages,
so jumping to an older result works even if its row has not mounted. Streamed text follows Pi
without a second word-by-word delay. Keep file previews and checkpoints tied to their turn.

Normal transcript siblings have 24px separation; continuation rows use 8px and note boundaries 12px.
Avoid combining these margins with another wrapper's vertical padding. Assistant response actions
reserve a row inside the message: the current row has a 36px minimum height and 8px top gap. It must
never overlap the next reminder. User messages offer **Edit in place** and **Edit in composer**.
The composer shows an editing bar with Cancel and a resend action. Cancel or Escape restores
the original draft and attachments. Resending branches the conversation and leaves files alone.

During a turn, Enter and the primary queue button add a follow-up. Stop remains a separate
action when a draft is present. Queued follow-ups sit above the composer in dispatch order. Drag the grip or focus it and use
the arrow keys to reorder. The pencil edits the selected follow-up while retaining the
ordinary draft. Send now steers the current turn. Stop pauses
automatic delivery until Resume. Changing chats keeps eligible follow-ups bound to their original
Pi session. Label Pi-accepted messages separately. The Full access permission indicator uses the warning color.

The composer stays at the bottom, including new-session screens. Welcome content aligns to the same
column. Build/Explore/Review use the existing restrained floating tab treatment. Do not restore the
removed Enter/Shift+Enter/slash-command instruction line. Model, thinking, Fast and permission controls
must reflect real capabilities; unsupported controls should not suggest functionality that is absent.

Contextual suggestions sit directly above the composer, only for an eligible registered project with
existing context. They use one borderless, non-wrapping horizontal carousel. Reuse
[HorizontalCarousel](web/src/components/HorizontalCarousel.tsx) for wheel, pointer drag, touch and
keyboard interaction. The start/end 24px fades appear only where more content exists. Do not wrap
long suggestions into a second row or let dragging accidentally submit a prompt.

## Context cards

Each card is independent, relevant to the current chat, and individually dismissible. The stack has
no material behind it. Dismiss controls reveal at their interaction area/focus and remain usable on
touch. Session statistics are available on demand rather than occupying every screen.

- **GitHub:** repository link aligns right in the header without a branch suffix. Branch is a separate
  row. Owner and actual contributors share a draggable horizontal strip, separated when both groups
  exist; do not duplicate the owner in the contributors. No signed-in-user or authentication status
  sentence. Do not substitute the account's personal activity for repository activity.

## The file workspace is a peer panel

The editor shares the workspace background, breadcrumb styling and separate 36px floating toolbar
buttons. The explorer sits directly on the canvas without a vertical divider or another opaque
sidebar slab. Its root picker and search use the shared floating blur treatment.

The code/Markdown viewer lives in a 14px rounded glass rectangle. File-name tabs sit
**above** that rectangle with their own blurred surfaces. Source/Visual is right-aligned in the same
top row for Markdown. Tabs must not disappear into the viewer's header or become a second large bar.
The footer is compact document/save/position status, not an exposed full absolute path.

Both resize handles are visually hidden until hover, keyboard focus or dragging. Keep generous hit
targets even while hidden. Use [panel-layout.ts](web/src/lib/panel-layout.ts): editor minimum is 440px;
the chat minimum is at least 680px and accounts for the composer width. Insufficient space switches to
an overlay instead of crushing the composer. Focus editor hides chat without losing its state.

CodeMirror owns source editing. Markdown Visual mode uses editorcn/Tiptap on the same guarded draft;
unsupported source syntax such as frontmatter/embedded HTML stays Source-only. Navigation, focus,
theme changes and mode changes must preserve drafts, undo and selection. This is part of the visual
experience, not merely a backend detail.

## Icons, backgrounds and the color picker

Workspace icon sets: Lucide, Phosphor, Tabler, Heroicons, Bootstrap and Remix. Use semantic mappings
in [WorkspaceIcons.tsx](web/src/components/WorkspaceIcons.tsx) and adaptive exports in
[NavigationIcons.tsx](web/src/components/NavigationIcons.tsx). Choose meaningfully distinct glyphs for
settings/tools; do not repeat a generic wrench or power icon down an entire page. Remix and Bootstrap
glyphs draw smaller within the same spacing to balance their visual weight.

Editor icons are independently selectable: Material, Monochrome, Minimal, Tabler, Heroicons and Phosphor. The shared
[FileIcon](web/src/components/FileIcon.tsx) is used in the explorer, tabs and changed files. Preview
choices accurately; do not recolor provider/company logos as if they were interface glyphs.

Backgrounds are ambient, lazy-loaded and independent of the mouse cursor. None is a valid default
and the fallback for saved selections or theme imports that reference a retired background.
Use local rendered previews, consistent thumbnail geometry and fixed two-line label slots so long
names do not offset neighboring tiles. Background fade, blur and tint opacity are different controls.
Chat and Files share a full-size background clipped to the visible panes.

Respect pause and reduced motion; loading should fit the current background and real skeleton state,
not introduce a new pulsing scene.

The color popover is compact and portrait-oriented: current maximum width 224px, 12px padding,
square saturation field, 14px hue/alpha tracks with 5px corners, and a clean hex/opacity row. It applies
changes live. No Select Color header, Done button, or second filled field inside the hex input.

## Motion preserves the content

Transition-kit is the shared system for fitting navigation, tabs, disclosures and layout changes.
Use [WorkspaceMotion](web/src/components/transitions/WorkspaceMotion.tsx),
[PageTransition](web/src/components/transitions/page-transition.tsx), and
[transitionUpdate](web/src/lib/motion.ts). Use [workspace-motion.css](web/src/components/transitions/workspace-motion.css)
for shared CSS timings and the matching timing constants in motion.ts for Motion components.
Hover feedback takes 120ms, controls and settings sections 160ms, route changes 180ms and
panels 220ms. Dialogs and context cards exit in 140ms. Theme fades use 160ms out and 220ms in.
The browser registry retains its 380ms default for layout morphs.

Layout snapshots use `tk-morph`, `tk-clip`, **and `tk-text`** to preserve natural text proportions.
Disclosures must clip/reveal rather than stretch words. Keep required flex sizing/min-height classes
on transition wrappers: losing them can move the whole main panel out of view. Avoid competing
transition owners for one interaction. Streaming tokens, typing and live resize dragging remain
immediate. Reduced motion removes snapshot travel; unsupported APIs fall back to usable state changes.

Dropdowns and popovers reveal from their trigger edge and collapse back toward it. The trigger
stays in place. Choice lists match the trigger width and prefer opening below it. Menus below the
composer toolbar would run off-screen, so composer controls prefer opening upward. Menus respect
viewport space and reduced motion.

The Tauri WebView commits navigation immediately. It fades incoming content locally and skips
the fade while a loading state owns the reveal. Desktop tabs move only the indicator. Sidebar
width changes over 160ms. This keeps full-canvas snapshots off the desktop interaction path.
The native window icon follows the active accent through the local desktop host.

Keep transcript history steady when an offscreen row mounts again. The composer fades a
submitted prompt as one clipped block. New input interrupts that transition. Only an explicit
jump to the latest message requests smooth scrolling. Stream updates follow the bottom instantly.

## Review before calling a visual change finished

Inspect the rendered result, not just the JSX or a successful build. Compare the affected surface at
default scale in a dark and light preset, then a custom accent. Check long labels, empty/loading/error
states, collapsed sidebar, narrow editor panes, keyboard focus, touch availability and reduced motion.
Open and close disclosures repeatedly. Scroll the first and last message past both floating controls.
Confirm equal padding, legible materials, no toolbar overlap, natural text proportions, and retained
editor drafts after Home/Settings navigation. Capture meaningful evidence without committing personal
chat screenshots. Change this guide only for an intentional design decision, not to bless a regression.

## Desktop custom chrome

The Windows, macOS and Linux X11 desktop hosts disable native decorations and use the floating panel toolbar
for minimize, maximize/restore and close. The three 36px buttons sit flush on one rounded toolbar
surface. Each button has its own hover and focus state, with a red hover on Close. The group lives
on the rightmost visible workspace/editor panel and in the Settings toolbar. Linux on Wayland keeps
its native title bar for compositor-managed window movement and resizing.
Workspace toolbar slots animate width, spacing and opacity during the Files handoff.
Standalone chats show only the session title. Project chats show their folder breadcrumb and a
Leave project action.
Plan usage sits beside the project breadcrumb or session title. Pi reports no subscription quotas,
so this surface shows an explicit unavailable state rather than inventing allowance windows; the
configured provider inventory is listed for reference. Token counts and estimated costs live in
Settings → Usage, aggregated from Pi session history. Label an unavailable refresh honestly.
Settings → Models controls which models the chat picker lists. Visibility is saved on the device
and leaves the active model, native availability and role assignments intact.
Custom provider editing can remove individual manual model registrations. Removing a provider
requires confirmation and also removes its registrations from the Pi model catalog.

Free header space supports native dragging and double-click maximize/restore; buttons, fields,
menus and workspace cards keep their normal interaction. Maximize state follows native resize events.
Window actions remain authenticated and allowlisted.
The Windows app and installer use DWM's antialiased corners on Windows 11. Older Windows versions
use a 12 DIP client-area region, refreshed on resize or DPI change. Maximized and fullscreen
windows fill their available display area. The DWM border is hidden. Workspace, Settings and
setup panels retain the 12 DIP inset radius in Windows custom chrome.

Text selection is enabled in conversations, editable fields and copyable output. Interface
labels and navigation remain steady during pointer drags.

## Desktop installation and setup

The macOS disk image uses a fixed-size Finder window with Applications on the left and the app on the
right. A left-pointing arrow shows the direction of the drag. The artwork uses the website's
gradient and dot pattern. Preview images place Open Preview below the arrow.

The custom installer and first-launch setup are a compact workspace: a left progress rail and one
floating content panel, with 12px outer padding and gap. The Windows setup window is 680×460,
with no separate caption strip or large canvas around a centered card. Its panel has 14px corners
outside Windows custom chrome, where it follows the 12 DIP native frame radius described above,
and 24px horizontal padding; the top-right X is the only close control. Once installation starts,
closing asks for confirmation. If the installation engine is already writing, Finish and exit waits
for that operation to finish safely without opening setup. Never kill NSIS mid-write. The brand/header
area provides window dragging, including its label. A transparent 24px grab area spans the top edge
without adding a title bar or covering the close control. First-run setup uses the same compact window without a caption strip,
then expands into the workspace. The themed view commits before the hidden native window is revealed.
The installer always uses Carbon and has no theme selector. Carbon is also the application default
for new profiles; explicit saved themes are retained. Completed steps use accent checkmarks in the
left rail, the active step uses the sidebar selection surface, and future steps remain muted.
Runtime checks, installation errors and retry controls remain visible; no download percentages are fabricated.
The Windows installer fits its fixed window without scrolling. Progress, errors and footer actions
stay visible together, and the error row can copy the full message.
Show the actual installation folder and the version change before updating. Distinguish the
separate Pi installation from any previous Oh My Pi data. When startup fails before the interface loads,
use a compact recovery window with one next step, expandable technical details and a Close button.
Theme previews use a three-column grid inside a bounded scroll area; the page must never grow wider
than its window. Appearance choices update immediately. Provider connection remains an explicit action
in the existing Settings screen.

## Native workflow surfaces

Project creation/opening uses frosted menu glass, with a Browse action beside its path.
Desktop Browse opens a parented native folder chooser; the web host provides explicit directory
navigation and Select this folder. Cancellation preserves the path and never creates a project.
Project, provider and update dialogs share the established blurred material. Do not replace it with
opaque fills or translucent black as a workaround for a rendering defect. Keep standard
`backdrop-filter` in source and let the CSS build add vendor prefixes: explicit WebKit declarations
after the standard declaration cause the current optimizer to drop the standard property. Verify
production CSS and rendered text behind the surface, not just the source declaration.

On Windows and macOS the tray opens a 272 × 288 logical-pixel themed React panel anchored near its
icon. It starts with running sessions and up to three recent chats. Settings sits directly above Quit
in the footer. Escape or focus loss dismisses the panel, and Quit opens the main-window confirmation.
The panel has no header and never mounts a second workspace or agent bridge. Linux retains its native
indicator menu because its tray protocol does not deliver the click events needed for a custom popup.

Settings → Updates & changelog shows the application version separately from the Pi runtime,
with bundled release notes and explicit loading/error states. About also shows the app version.
Available signed releases use a small floating notice with View update and Remind me tomorrow;
postponement lasts 24 hours for that version and survives restart. Update details use a frosted dialog,
readable release notes, actual download progress and a separate Install and restart action after
signature verification. Unsaved/saving editor documents and active work block installation. An
unconfigured release channel is visibly unavailable, never presented as “up to date.”

The custom Windows installer marks single-line steps on a dot rail. System checks, Verify package,
Pi runtime, Windows checks, Install files and Final checks lead to Open setup on a fresh install
or Open Oh My GUI. when replacing an existing copy. The installer labels updates and reinstalls separately.
For equal version strings, the installed build fingerprint distinguishes an update from a reinstall.
Its overall bar counts completed stages;
package-check progress uses bytes actually read. Native dependency and copy operations remain active
without fabricated byte percentages. Keep the stage detail and bar visible in the compact window.
Successful installation requires installed-file, Node runtime and uninstall-registration checks.

Native desktop close requests quit directly when the workspace is idle and editor drafts are saved.
When sessions are running or edits are unsaved, show the relevant warning and two equal-width actions.
Keep in tray hides the window without stopping runtimes. Close and Escape dismiss the confirmation.
Selecting a live chat reuses its runtime identity. The tray mark
follows the accent. Installers keep their separate abort-installation confirmation and have no tray.

Settings pages have independent error recovery so a failed panel does not remove navigation. The
app-level fallback offers Retry and Reload. Skill discovery has a bounded wait and visible errors.
Skill rows show their source badge and reveal an Open folder action beside it on hover or focus.
The skill count sits above the filters, aligned to their right edge. Card actions and switches
are vertically centered beside their text, including when the description wraps.
On touch screens the action stays visible. Loading skeletons derive IDs from metadata keys and
tolerate supplemental entries.

Installation owns launch configuration. Desktop setup opens on first launch. About & credits
places the app version on the right of the Credits heading. Provider authentication belongs only to Providers. Routine
Session settings describe the current conversation. Expert diagnostics and runtime maintenance are
secondary Advanced surfaces. Task completion is agent-owned; settings do not offer manual phase
removal or completion toggles. Models show the default first, with workload overrides in a closed
Advanced disclosure. Custom-provider configuration uses the same frosted menu glass as Appearance,
with no horizontal overflow.

Provider cards use the rightmost slot for the sign-in button or signed-in status. Both share the
same corner radius. Hover or keyboard focus reveals account management to its left. Touch screens
keep the action visible.
Custom providers prefer the favicon declared by their public website.
Accounts expand inside their card. Keep browser launch and manual sign-in completion in the same
dialog when the runtime requests a callback.

Advanced session goals, branch/label controls, execution settings and side-question topics
use ordinary settings groups with the same sidebar material and spacing. Native operation forms use
that material too; command help supplies real argument/action choices rather than a JSON-only workflow.
Log bodies load when their disclosure opens, append native output deltas and retain a bounded tail.
Closing a disclosure stops its polling. Process exit is the completion signal.

Native questions use the composer. Preserve explicit initial indices on Pi lists, descriptions,
checkbox round-trips, structured free-text answers, protected inputs and deadlines. Native cancellation
removes the matching dialog. Composer text supplied by an extension has an Undo backup; widgets retain
their above/below-editor placement. A native terminal handoff stays visibly distinct from a GUI operation.

While a turn is active, the composer keeps the draft
editable and offers Stop. Sending resumes when the turn ends. Steering and queued follow-ups come
from real Pi state and events; the GUI does not invent task, goal or subagent activity.
Web search results use the site's favicon when available and keep the letter badge when a site
has no usable icon.
In Usage, multi-day trends group activity by local calendar day. Trend lines share the donut's
model palette. Each band starts with its line color and fades to transparent across its own height.
Cost by model and the donut
breakdown show up to four rows before scrolling, using the same scrollbar as Settings navigation.
Chart headings and tabs start at the card inset. Cards in a two-column row share a height.
The donut omits zero-usage models and rounds both ends of each slice. Corner radius and spacing shrink
with narrow slices so they retain their proportions.
The usage note has its own card. Published-price checks compare Pi's estimate with current
public token rates and identify models without a comparable rate.

Marketplace shows publisher artwork or a grid placeholder, monthly downloads and relative update times.
The external link appears over artwork on hover or keyboard focus and remains visible on touch.
Discovery uses live npm search. Installed packages have metadata and
per-package update/remove. Installing a package and choosing its scope are explicit actions; show
install scope when a package can target a registered project. Extension-owned settings and guarded
package config files are edited in place.

Floating controls, including Restart session, share the window controls’ backdrop and tint.
Skeleton cards use the same material. Only the placeholder marks pulse. Placeholders fade out in 140ms while
content fades in over 180ms. Keep the crossfade free of full-page blur filters. Reduced motion switches immediately.
MCP discovery shows one row per name in each scope and a source picker for distinct configurations.

Desktop workspace cards enter with a 220ms fade and 6px rise and exit in 140ms. Reduced motion removes travel and duration. Streaming updates do not replay this entrance; browser cards retain transition-kit.

The file split animates through one clipped width and opacity transition. Dirty-close guards run before exit. Drag resizing and reduced motion are immediate.
