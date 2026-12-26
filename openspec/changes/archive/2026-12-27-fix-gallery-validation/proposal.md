## Why

All hides 64 components, Primary shows variants for 37 components, and Playground can publish a broken card despite visible diagnostics.

## What Changes

- Return every catalog entry in All and prefer the main example in Primary.
- Reject invalid publications without losing edits or changing Live history.
- Preserve valid publication, search, group filters and variant access.

## Capabilities

### New Capabilities
- `gallery-browsing`: Complete ordered results and canonical examples.
- `live-publication`: Consistent validation across Playground and MCP.

### Modified Capabilities

None.

## Impact

The panel and worker change. No permission, schema or storage migration is required.
