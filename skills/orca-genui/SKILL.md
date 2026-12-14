---
name: orca-genui
description: Render interactive Generative UI cards in Orca via the genui MCP (render_ui) and ::orca-visual inline preview. Use when a genui / genui_* MCP server is available for weighted decision matrices, checkable implementation plans or PERT estimates, reactive $state calculators/what-if models, structured code review findings/diffs, status/roadmap trackers, or multi-question forms — or when the user asks for GenUI. Prefer Orca native inline HTML (orca-chat-visuals) instead for bespoke infographics, multi-dimensional radar charts, architecture diagrams, or high-fidelity UI mockups/prototypes.
---

Render structured, interactive UI cards in Orca's **Gen-UI Gallery** and inline chat stream via the session's `genui` / `genui_*` MCP server.

## Division of labor with Orca native inline HTML

Pick the medium that best fits the task, and produce one primary visual per topic (avoid duplicating the same content in both formats unless asked):

- **Use Orca native inline HTML (`orca-chat-visuals`)** for bespoke infographics, multi-dimensional radar charts or custom composite layouts, custom architecture/flow diagrams, and high-fidelity UI mockups or prototypes.
- **Use GenUI (`render_ui`)** when a `genui` / `genui_*` MCP server is present and the answer fits structured interactive widgets or cards worth keeping in the right-sidebar **Gen-UI Gallery**:
  - Weighted option comparisons or tradeoffs → `Decision(options, criteria)` or `Table`
  - Implementation plans or PERT effort estimates → `Plan(steps)` and `Estimate(tasks, unit)`
  - Calculators, pricing, or what-if models → reactive `$state` + `Slider` / `Choice` / `Toggle` + `Metric`
  - Standard numeric trends or proportions → `Chart(type, labels, series)`, `SegmentedBar`, `Sparkline`, or `Gauge`
  - Code reviews, audit issues, or patches → `Findings(items)` and `Diff(patch)`
  - Progress / timeline tracking → `Status(items)`, `Roadmap(items)`, `Timeline(items)`
  - Multi-question clarification → `Form(children, submit)`
- **Use plain prose** for brief 1–3 sentence answers, pure chat, or sessions without a `genui` MCP server.

## Valid enum values

Use these exact literals to avoid compilation retries:

- `tone` (`Callout`, `Metric`, `Badge`, `Progress`, `Gauge`, `Text`, etc.): `"neutral" | "good" | "warn" | "bad" | "info"` (use `"good"` / `"bad"` / `"warn"`, not `"positive"`, `"success"`, `"warning"`, or `"error"`).
- `Chart` `type`: `"bar" | "line" | "area" | "pie" | "scatter" | "radar" | "funnel" | "heatmap"` (`bar`/`line`/`area`/`pie`/`funnel`/`radar` render native SVG).
- `Button` `variant`: `"primary" | "secondary" | "destructive"`.
- `ImageSearch` `aspect`: `"wide" | "square" | "tall"`; `Entity` `kind`: `"product" | "place" | "person" | "org" | "link" | "other"`.
- Item status fields — `Plan` `risk`: `"low" | "medium" | "high"`; `Findings` `severity`: `"critical" | "high" | "medium" | "low" | "info"` (or `"P0"`–`"P3"`); `Status` `status`: `"on-track" | "at-risk" | "off-track" | "blocked" | "not-started" | "done"`; `Roadmap` `status`: `"done" | "active" | "planned" | "blocked" | "at-risk"`.

## Procedure

1. **Locate the active MCP server**: Match the session's registered `genui` server name (typically `genui` or `genui_<hash>`).
2. **Verify DSL syntax when unsure**: Call `list_genui_components` (with optional `group` or `query`) or `get_genui_example` before composing an unfamiliar component, rather than guessing prop names.
3. **Resolve `scratchDir`**: Obtain `ORCA_CHAT_SCRATCH_DIR` from the environment (if not already known in context, run `printenv ORCA_CHAT_SCRATCH_DIR`) so `render_ui` generates the interactive inline chat preview HTML (supporting live Tabs, Decision weight sliders, Plan checklists, Findings filters, and Copy buttons).
4. **Call `render_ui`**:
   - Wrap the DSL spec in `Card("Title", [...])`.
   - Pass `title` (short heading), `answer` (one-sentence summary), `spec` (DSL source), and `scratchDir` (when `ORCA_CHAT_SCRATCH_DIR` is non-empty).
5. **Self-heal on diagnostics**: If `render_ui` returns `isError: true`, fix every reported `line:col` issue and call `render_ui` again in the same turn. This step is done only when `render_ui` succeeds with an `entry id`.
6. **Emit the inline visual in your reply**:
   - When `render_ui` returns a `::orca-visual{file="..." title="..."}` line, echo that line **verbatim on its own line at the top level of your reply, outside any code block**.
   - Pair it with a concise summary; avoid duplicating the card's full table or list in prose.
