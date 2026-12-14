---
name: orca-genui
description: Render interactive Generative UI cards in Orca via the genui MCP (render_ui) and ::orca-visual inline preview. Use whenever a genui / genui_* MCP server is available and the reply presents option comparisons or tradeoffs, implementation plans or effort estimates, interactive calculators or what-if models, numeric charts or proportions, code review findings or diffs, or multi-question clarification forms, or when the user asks for GenUI.
---

Render structured, interactive UI cards in Orca's **Gen-UI Gallery** and inline chat stream via the session's `genui` / `genui_*` MCP server.

## When to trigger

Use `render_ui` instead of long Markdown tables or prose when a `genui` / `genui_*` MCP server is present and the answer fits one of these structures:

- Option comparisons or tradeoffs → `Decision(options, criteria)` or `Table`
- Implementation plans or effort estimates → `Plan(steps)` and `Estimate(tasks, unit)`
- Calculators, pricing, or what-if models → reactive `$state` + `Slider` / `Choice` / `Toggle` + `Metric`
- Numeric trends or proportions → `Chart(type, labels, series)`, `SegmentedBar`, `Sparkline`, or `Gauge`
- Code reviews, audit issues, or patches → `Findings(items)` and `Diff(patch)`
- Multi-question clarification → `Form(children, submit)`

Skip `render_ui` for brief 1–3 sentence answers, pure chat, or tasks where no `genui` MCP server is configured.

## Valid enum values

Use these exact literals to avoid compilation retries:

- `tone` (`Callout`, `Metric`, `Badge`, `Progress`, `Gauge`, `Text`, etc.): `"neutral" | "good" | "warn" | "bad" | "info"` (use `"good"` / `"bad"` / `"warn"`, not `"positive"`, `"success"`, `"warning"`, or `"error"`).
- `Chart` `type`: `"bar" | "line" | "area" | "pie" | "scatter" | "radar" | "funnel" | "heatmap"` (`bar`/`line`/`area`/`pie`/`funnel` render native SVG).
- `Button` `variant`: `"primary" | "secondary" | "destructive"`.
- `ImageSearch` `aspect`: `"wide" | "square" | "tall"`; `Entity` `kind`: `"product" | "place" | "person" | "org" | "link" | "other"`.
- Item status fields — `Plan` `risk`: `"low" | "medium" | "high"`; `Findings` `severity`: `"critical" | "high" | "medium" | "low" | "info"` (or `"P0"`–`"P3"`); `Status` `status`: `"on-track" | "at-risk" | "off-track" | "blocked" | "not-started" | "done"`; `Roadmap` `status`: `"done" | "active" | "planned" | "blocked" | "at-risk"`.

## Procedure

1. **Locate the active MCP server**: Match the session's registered `genui` server name (typically `genui` or `genui_<hash>`).
2. **Verify DSL syntax when unsure**: Call `list_genui_components` (with optional `group` or `query`) or `get_genui_example` before composing an unfamiliar component, rather than guessing prop names.
3. **Resolve `scratchDir`**: Obtain `ORCA_CHAT_SCRATCH_DIR` from the environment (if not already known in context, run `printenv ORCA_CHAT_SCRATCH_DIR`) so `render_ui` also generates the inline chat preview HTML.
4. **Call `render_ui`**:
   - Wrap the DSL spec in `Card("Title", [...])`.
   - Pass `title` (short heading), `answer` (one-sentence summary), `spec` (DSL source), and `scratchDir` (when `ORCA_CHAT_SCRATCH_DIR` is non-empty).
5. **Self-heal on diagnostics**: If `render_ui` returns `isError: true`, fix every reported `line:col` issue and call `render_ui` again in the same turn. This step is done only when `render_ui` succeeds with an `entry id`.
6. **Emit the inline visual in your reply**:
   - When `render_ui` returns a `::orca-visual{file="..." title="..."}` line, echo that line **verbatim on its own line at the top level of your reply, outside any code block**.
   - Pair it with a concise summary; avoid duplicating the card's full table or list in prose.
