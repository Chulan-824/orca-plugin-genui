## Context

The panel limits All to 24 and picks the first localized filename. The panel publication path saves directly, while MCP checks compilation and evaluation.

## Goals / Non-Goals

All and Primary must match the catalog and example metadata. A rejected publication must leave the user in Playground with their draft. Existing Live history and rendering support remain unchanged.

## Decisions

- Use catalog order and explicit primary metadata independent of sort locale. If a primary is missing, retain the first available example.
- Require complete compilation and evaluation on publication. Streaming previews may show partial results. Errors block publication, warnings alone do not. Validate at the worker boundary as well as providing immediate feedback in Playground.
- Keep checks aligned with MCP and preserve its diagnostics. No extra runtime dependencies.

## Risks / Trade-offs

Showing all examples increases simultaneous renders. Exercise all variants, rapid filter switches, and error recovery. Revert the local build to return to the packaged version without changing the history format.
