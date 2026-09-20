# ChatGPT plugin packaging

Status: Superseded for private runtime; retained as historical context for future distribution

## Current decision

The September 2026 experiment attempted to make private Coach depend on an integrated package containing:

```text
Coach Preview Plugin
  + repository Coach Skill
        ↓
existing registered Coach Preview MCP app
```

That route proved unnecessary for private web operation and was difficult to verify reliably in the ChatGPT web surface.

Coach now uses the simpler private runtime:

```text
Coach Preview custom Plugin
        ↓
Coach Preview MCP
        ↓
MCP initialization instructions
        ↓
coach_get_context
        ↓
workflow/context + bounded state tools
```

The Skill is no longer a private runtime dependency.

## Historical artefacts

The CCH-40 packaging experiment created repository plugin/app marketplace files for a combined Skill + existing-app package. Those files are intentionally removed in the MCP-bootstrap rebaseline branch so they cannot be mistaken for the supported runtime path.

The existing custom Plugin/MCP connection itself remains valid and is not being replaced by repository packaging.

## Future distribution

If Coach is later submitted or distributed as a packaged Plugin, the durable design is:

```text
shared behavioural specification
        ↓
private runtime
  MCP instructions
  coach_get_context
  workflow tools
  tool metadata

        ↓ later

published Plugin
  same MCP server
  + bundled Skill if useful
```

At that point a fresh packaging/submission design should be produced against the then-current ChatGPT Plugin requirements rather than reviving the September experiment unchanged.

## Environment identity

Preview and Production remain separate:

- **Coach Preview** → Preview MCP → Preview behavioural revision → Preview data.
- **Coach** → Production MCP → pinned production behavioural revision → Production data.

Never repoint one Plugin between environments.
