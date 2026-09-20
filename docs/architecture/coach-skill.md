# Coach behavioural contract and distribution Skill

Status: Current for MVP v2

## Decision

Coach’s private web runtime no longer depends on a separately activated Agent Skill.

The runtime behavioural contract is versioned with the MCP backend and delivered in two layers:

```text
Coach Preview custom Plugin
        ↓
Coach Preview MCP
        ↓
short MCP initialization instructions
        ↓
coach_get_context
        ↓
workflow/context tools + bounded state tools
        ↓
Coach domain service
        ↓
durable athlete ledger
```

The repository Skill at `skills/coach/SKILL.md` remains the portable distribution/reference form of the same behavioural specification. It may be useful for a later packaged or submitted Plugin, but private Coach correctness must not depend on Skill activation.

## Runtime source

The current private runtime contract lives in:

- `src/mcp/coach-context.ts`: versioned behavioural contract, Preview identity and concise server instructions;
- `src/mcp/server.ts`: MCP initialization instructions, `coach_get_context`, workflow/context tools and bounded writes;
- domain/service code: athlete isolation, validation, versions, idempotency and durable-state invariants.

The first runtime revision is `coach-mcp-bootstrap-v1`.

## Behavioural responsibilities

The contract preserves the v2 coaching principles discovered through real use:

- explicit athlete selection and deliberate switching;
- onboarding to coaching sufficiency rather than schema completeness;
- smallest trusted context read for the decision;
- coherent planning rather than filling availability;
- explicit plan lock and accepted post-lock adaptation;
- baseline / effective prescription / actual separation;
- conservative athlete-evidence handling;
- persistence that visibly improves later coaching;
- one decision-changing question rather than questionnaires;
- truthful failure handling;
- selective durable writes;
- concise decision traces without hidden reasoning;
- training scope rather than medical diagnosis.

## Runtime bootstrap rule

Bootstrap loads product behaviour, not athlete identity or athlete data.

After bootstrap, athlete-specific work must still establish the explicit athlete and then call the narrowest relevant context tool, for example `coach_get_planning_context`, `coach_get_today` or `coach_get_progress`.

## Distribution Skill

`skills/coach/SKILL.md` should mirror the shared behavioural specification closely enough to support future packaged distribution. It is deliberately not the canonical private runtime authority.

Behavioural acceptance scenarios remain at `skills/coach/references/behavioral-acceptance.md` and should be used to detect regressions in both runtime and any later Skill distribution.

## Trust boundary

Behavioural instructions never replace server enforcement. The domain/server layer continues to own authentication, athlete isolation, validation, optimistic-version conflict handling, idempotency, locked-plan integrity and relational integrity.

## Versioning

Increment the MCP behavioural contract revision when a runtime behavioural change could materially alter coaching decisions or orchestration. Preview may move ahead of Production. Production must remain pinned until explicit promotion.

The Skill may use its own packaging version, but its version must not be mistaken for the private runtime revision.
