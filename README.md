# Coach

Coach is a multi-athlete AI personal trainer: a private conversational coaching layer backed by a Vercel-hosted application and durable athlete training state.

Each athlete has a distinct identity, goals, training priorities, metrics, locations/equipment, plans, history and configurable coach persona. The shared product name is **Coach**; individual athletes may name their trainer, for example **Coach Amy** or **Coach Ryan**.

## Current position

Coach 0.12.0 adds [cycling recordings and recovery](docs/architecture/cycling-analysis.md) for the private TrainerDay pilot. Under Profile choose whether to keep readings for new rides. Ask Coach to enrich an existing ride, show the final minute or compare recoveries. For integration work see the Coach project **Post-MVP: Automated training evidence and integrations** in Linear.

Coach 0.11.0 adds an opt-in [Strava history and session review](docs/architecture/strava-history.md) for a personal trial. Profile shows the connection, import coverage and sensor intervals. After connecting, ask “What else did I do last week?” or “How did my heart rate change on that ride?” The ordinary API restricts retention and prohibits AI use. No access or import happens by installing this release.

Coach 0.10.0 adds [weekly TrainerDay sync](docs/architecture/trainerday-preview.md). Agree the programme in chat and say “Lock the week and send my rides.” Opt in once under Profile to do this whenever you lock a new week. Agreed edits update the corresponding future rides. Check any exceptions on Plan. Save a ride in TrainerDay and ask Coach “How did I do?” in chat.

**Real-athlete validation**. [Today and quick logging](docs/product/daily-journal.md) share one athlete history with the conversational coach. [Personal stamp trails](docs/product/personal-trails.md) let Coach invent the next clue, draw a keepsake and revisit its story entirely in chat.

The core product loop is:

```text
goals + availability + recent evidence
        ↓
conversational weekly plan
        ↓
review / tweak / lock
        ↓
day-by-day execution
        ↓
actual performance + qualitative feedback
        ↓
progress interpretation
        ↓
next coaching decision
```

MVP v1 established that a persistent AI trainer is useful enough in real use to continue. MVP v2 focuses on making that coaching more explicit, evidence-rich, observable and visually legible while preserving the real athlete history already accumulating in Coach.

## Delivery source of truth

Linear team: **Coach**.

The everyday coaching pathway is [Everyday coaching that learns](https://linear.app/learnsomestuff/project/everyday-coaching-that-learns-9297bfae8189). [Scope and implementation](docs/product/everyday-coaching.md) and [verification and owner review](docs/operations/everyday-verification.md) cover CCH-41 to CCH-51. MVP v2 continues to supply real-use evidence.

The original **First MVP: Persistent personal coach** project remains the live validation evidence stream through CCH-27/CCH-28. Linear is the delivery/roadmap cockpit. GitHub remains durable product/technical memory and implementation evidence.

## Start here

- [`AGENTS.md`](AGENTS.md)
- [`docs/SSOT.md`](docs/SSOT.md)
- [`src/mcp/coach-context.ts`](src/mcp/coach-context.ts)
- [`docs/architecture/coach-skill.md`](docs/architecture/coach-skill.md)
- [`skills/coach/SKILL.md`](skills/coach/SKILL.md) (distribution/reference form)
- [`docs/architecture/private-mcp-plugin.md`](docs/architecture/private-mcp-plugin.md)
- [`docs/architecture/chatgpt-plugin-packaging.md`](docs/architecture/chatgpt-plugin-packaging.md)
- [`docs/architecture/system-architecture.md`](docs/architecture/system-architecture.md)
- [`docs/operations/setup-and-deployment.md`](docs/operations/setup-and-deployment.md)
- [`docs/product/product-definition.md`](docs/product/product-definition.md)
- [`docs/product/athlete-foundation.md`](docs/product/athlete-foundation.md)
- [`docs/product/weekly-planning.md`](docs/product/weekly-planning.md)
- [`docs/product/workout-execution.md`](docs/product/workout-execution.md)
- [`docs/product/progress-learning.md`](docs/product/progress-learning.md)

## Architecture direction

Coach now separates conversational behaviour, tool capabilities and trusted state explicitly:

```text
Athlete
  |
  +--> ChatGPT + Coach Preview Plugin
  |      judgement, interpretation, conversation
  |             |
  |             +--> private OAuth-protected Coach MCP
  |                    initialization instructions
  |                    coach_get_context
  |                    workflow/context + bounded state tools
  |
  +--> responsive web application
         planning, workout execution, progress inspection, direct edits
                 |
                 +--> shared domain/service layer
                          athlete isolation, validation, versions, idempotency
                                   |
                                   +--> durable PostgreSQL athlete ledger
```

The governing principle is **LLM-reasoned and code-grounded**. ChatGPT supplies coaching judgement and semantic interpretation. The MCP server supplies the versioned behavioural bootstrap and deterministic context tools. Code owns trusted identity boundaries, durable facts, plans, actuals, metrics, validation, provenance and state history.

The legacy `gpt/` package remains migration/history material; OpenAPI Actions are not the supported conversational surface.

Use **Coach** for ongoing Production conversations. **Coach Preview MCP** is connected to the separate owner Preview ledger. Private runtime behaviour is bootstrapped through MCP initialization plus `coach_get_context`. The repository Skill is retained only as a distribution/reference form. The athlete list and profile also carry the current versioned guidance. Production has its own origin, OAuth identity and database. Releasing the same code leaves the Preview connection and athlete history in place.

## Live-data safety

Coach now contains real athlete data. Existing athlete history must be preserved across MVP v2.

- No destructive reset/reseed shortcuts on the live Neon branch.
- Prefer additive/backward-compatible migrations.
- Create a named manual Neon snapshot immediately before any state-affecting live migration.
- Use temporary Neon branches or PGlite for destructive/testing experiments.
- Verify continuity and athlete isolation after migrations.
- Never commit athlete health/fitness data, exports, credentials, OAuth material or other personal data to Git.

See `docs/SSOT.md` and Linear CCH-31 for the preservation contract.

## Development

Copy `.env.example` to `.env.local`, provide the dedicated Coach database and private access secrets, then run:

```bash
npm install
npm run db:migrate
npm run db:check
npm run dev
```

Run `npm run verify` for the local static/test/build gate. Browser E2E uses `npm run test:e2e`; set `PLAYWRIGHT_BASE_URL` and `E2E_PASSPHRASE` for the protected Preview when applicable.

## Repository safety

Do not commit athlete health/fitness data, access credentials, API secrets, HealthKit exports, activity routes, diagnostic exports or other personal data to this repository.

The repository is currently public, so this rule is especially important. Repository visibility is not itself an authentication boundary for the deployed product.
