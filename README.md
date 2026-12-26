# orca-plugin-genui

[English](./README.md) | [简体中文](./README.zh-CN.md)

![Generative UI for Orca](./assets/cover.webp)

**Generative UI** plugin for [Orca](https://orca.dev) (`v1.4.291+`), adapted from Paseo's [`paseo-plugin-genui`](https://github.com/anh-chu/paseo-plugin-genui) (Apache-2.0).

Turn agent responses into live interactive UI cards — pricing calculators, weighted decision matrices, rollout plans, PERT estimates, SVG charts, code review findings, and forms — with an **88-component / 176-example Gallery**, a **live DSL Playground**, a **`.genui` / `.ui` split custom editor**, and an **embedded zero-config MCP server** that also bridges Orca's `::orca-visual` inline chat preview.

---

## Features

### 1. Right-Sidebar `Gen-UI Gallery` Panel (`whenHidden: "keep"`)
- **Live**: Receives interactive cards pushed from Orca agents in real time via `render_ui`, keeps recent history in plugin storage, includes one-click presets (`+ pricing`, `+ decision`, `+ plan`), and provides a bottom **Reply Queue** drawer whenever cards invoke `Queue(...)` or `Other()`.
- **Gallery**: Browse and search the **88-component catalog** and **176 bundled `.ui` examples** across 10 groups (`Layout`, `Content`, `Media`, `Data`, `Inputs`, `Widgets`, `Project`, `Dev`, `Manage`, `Evidence`) with live interactive preview, source inspection, copy, and **Open in Playground**. **All** lists every component. **Primary** prefers the unqualified file (e.g. `Chart.ui`), and **All variants** includes its variants.
- **Playground**: Live GenUI DSL editor with streaming compilation, line-accurate diagnostics, `$state` reactivity, and **Send to Live**. Errors block publication without discarding the draft. Warnings alone allow publication.

### 2. Main-Area Custom Editor (`.genui` & `.ui`)
- Opens `.genui` files by default (`priority: "default"`) and offers preview for `.ui` files (`priority: "option"`).
- Synchronizes with Orca via `orca.document.session()` with **Split / Preview / Source** view toggles and inline diagnostics.
- Adds **Generative UI Spec (`.genui`)** to Orca's `+` New File menu.

### 3. Zero-Config Embedded MCP Server (`http://127.0.0.1:41927/mcp`)
- Runs inside the plugin's own Node worker and starts/stops automatically with Orca (no manual daemon or terminal needed).
- Auto-registered in Orca via `contributes.mcpServers` (`Settings → MCP servers → From plugins → genui`).
- **Agent guidance**:
  - Ships behavioral guidance in MCP `initialize.instructions`, proactive tool descriptions on `render_ui` / `list_genui_components`, and built-in MCP prompts (`genui` and `genui-review`) for clients that eagerly inject MCP instructions;
  - Bundles a companion Agent Skill at [`skills/orca-genui/SKILL.md`](./skills/orca-genui/SKILL.md) for **Lazy MCP clients** (such as Antigravity) where MCP `instructions` and tool schemas are deferred on disk until explicitly read.
- **Exposed MCP tools**:
  - `render_ui`: Synchronously compiles & validates DSL specs (returning `line:col` diagnostics on error for same-turn self-repair), pushes the live interactive card to the sidebar panel, and — when `scratchDir` (`ORCA_CHAT_SCRATCH_DIR`) is passed — writes a standalone `<512 KB` interactive HTML preview (with live `Tabs`, `Decision` weight sliders, `Plan` checklists, `Findings` severity filters, and code copy buttons, aligned to Orca's frameless inline-visual tokens) so agents can echo `::orca-visual{file="..." title="..."}` inline in chat.
  - `list_genui_components`: Returns DSL syntax, actions, and filtered component signatures.
  - `get_genui_example`: Returns any bundled `.ui` example from `gallery/`.

### 4. Component Coverage (Phase 1 vs Phase 2)
- **Phase 1 (Natively Rendered Interactive DOM, ~50 components)**:
  - **Layout**: `Card`, `Row`, `Stack`, `Grid`, `Tabs`, `Details`, `Divider`, `Carousel`
  - **Content**: `Text`, `Callout`, `Draft`, `Metric`, `Badge`, `Icon`, `KeyValue`, `List`, `Sources`, `File`
  - **Data**: `Table`, `Chart` (SVG `bar`, `line`, `area`, `pie`, `funnel`), `Sparkline`, `Progress`, `Gauge`, `SegmentedBar`, `Steps`, `Timeline`, `Code`, `Diff`
  - **Inputs**: `Slider`, `Stepper`, `Toggle`, `Choice`, `Radio`, `Select`, `Checklist`, `Input`, `TextArea`, `DateInput`, `Rating`, `Swatches`, `Button`, `Form`, `Other`, `FollowUps`
  - **Dev & Manage**: `Json`, `Findings`, `Plan`, `Decision` (interactive weighted scoring), `Status`, `Estimate` (PERT P50/P90), `Roadmap`
- **Phase 2 (Planned — currently rendered via structured fallback cards)**:
  - `Load()` / `Snippet()` / `Image()` workspace file loaders, live `Changes()` / `Commits()` / `PullRequest()` / `Threads()` / `Environments()`, `Diagram` (Mermaid), `Map`, `Hotspots`, `Board`, `Waterfall`, `Treemap`, `Acceptance`, `Compare`, `Transcript`, and direct reply dispatch back to active agents.

---

## Installation

### Install from GitHub in Orca
Ensure Plugins are enabled in Orca (`Settings → Plugins`), then run:

```bash
# On macOS if `orca` is not in PATH, use /Applications/Orca.app/Contents/Resources/bin/orca
orca plugin install Chulan-824/orca-plugin-genui --json
```

Orca will print the requested permissions and an approval fingerprint; re-run with `--approve <fingerprint>` (or approve in Orca's UI).

### Optional: Install the Companion Agent Skill (Recommended for Lazy MCP Clients)
Some agents (such as Antigravity) load MCP tool schemas and `instructions` lazily, so they will not proactively invoke `render_ui` unless guided by a skill or global rule. Copy the bundled [`skills/orca-genui/SKILL.md`](./skills/orca-genui/SKILL.md) into your shared agent skills directory:

```bash
mkdir -p ~/.agents/skills/orca-genui
cp skills/orca-genui/SKILL.md ~/.agents/skills/orca-genui/SKILL.md
```

If you have many installed skills and want guaranteed triggering regardless of skill-list budget truncation, add a one-line pointer to your global rule file (`~/.gemini/GEMINI.md`, `~/.codex/AGENTS.md`, or `~/.claude/CLAUDE.md`):

```markdown
- In Orca sessions, split visuals by purpose: use Orca native inline HTML (`orca-chat-visuals`) for bespoke infographics, multi-dimensional radar charts, architecture diagrams, or high-fidelity UI mockups; when a `genui` / `genui_*` MCP server is available for weighted decisions, plans/PERT estimates, `$state` calculators, code review findings/diffs, or multi-question forms, read `~/.agents/skills/orca-genui/SKILL.md` and call `render_ui` (passing `ORCA_CHAT_SCRATCH_DIR` and echoing `::orca-visual{...}` at the top level).
```

### Permissions Requested
- **Execution**: `trusted-worker` (runs the plugin worker & localhost `127.0.0.1:41927` MCP server)
- **Capabilities**:
  - `storage:own` — persist Live feed cards and Playground draft
  - `settings:own` — read `mcpPort` and `autoVisualPreview` settings
  - `notifications:show` — show status notifications on demand
  - `workspace:read` — tag Live cards with the active workspace name

---

## Local Development

Zero external `node_modules` dependencies — Orca transpiles TypeScript directly on load.

```bash
# Validate manifest & Host API usage
orca plugin validate . --json

# Static bundle & entry check
orca plugin check . --json

# TypeScript typecheck
npx -p typescript tsc --noEmit

# Regression tests (Node 24+, Playwright and Chromium for browser tests only)
node --test tests/gallery.mjs tests/playground.mjs tests/live-publication.mjs

# Load with live reload in Orca
orca plugin dev watch .
```

---

## License & Attribution

Licensed under the **Apache License, Version 2.0**. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).

The pure TypeScript UI DSL compiler/evaluator (`src/shared/core/`), gallery search ranking (`src/shared/logic/gallery-search.ts`), and bundled examples (`gallery/*.ui`) are adapted from [`anh-chu/paseo-plugin-genui`](https://github.com/anh-chu/paseo-plugin-genui) and [`ComicBit/bb-plugin-genui`](https://github.com/ComicBit/bb-plugin-genui) under Apache-2.0.
