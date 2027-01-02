# Coach source of truth

Status: Current

## Purpose

This document routes future product and implementation work to the smallest authoritative source needed.

## Authority order

1. Current direct product-owner instruction.
2. Approved active Linear execution scope.
3. Current repository source-of-truth documents.
4. `AGENTS.md` repository execution rules.
5. Specific current product, architecture or technical contracts.
6. `README.md` orientation.
7. Implementation and deployment evidence.
8. Clearly marked Planning, Historical or Superseded material.

If sources conflict, surface the conflict rather than silently choosing a lower-authority source.

## Current durable product memory

- [Cycling recordings and coaching](architecture/cycling-analysis.md) covers the optional personal TrainerDay recording, analysis methods, uncertainty, chat access and release checks. It supersedes the original summary-only pilot boundary for expressly approved native recordings.

- [Strava exercise history and measurements](architecture/strava-history.md) covers the independent personal trial, API restrictions, owner consent, recovery, overlap handling, chat and live acceptance. Only the Coach ledger owns prescriptions and native actuals.
- [TrainerDay delivery and ride return](architecture/trainerday-preview.md) covers weekly consent, locking and syncing rides together, accepted changes, conflict review, provider verification, native summary retrieval, correction and debrief. A calendar event alone never counts as exercise.

- [Personal stamp trails](product/personal-trails.md) covers conversational authorship, evidence, illustrations, correction and withdrawal in Coach 0.7.0. It supersedes the computed awards from 0.6.
- [Daily journal](product/daily-journal.md) covers Today, quick logging, the shared entry model and real-use questions.

- `docs/product/product-definition.md`: landed product purpose, user model, experience principles and known domain concepts.
- `docs/product/athlete-foundation.md`: athlete identity, persona, priorities, qualitative/quantitative goal model, events, locations/equipment and metrics foundation.
- `docs/product/weekly-planning.md`: weekly planning ritual, availability, temporary context, plan lifecycle, session intent, adaptation and athlete preference model.
- `docs/product/workout-execution.md`: workout execution model, prescription/effective/actual separation, modality-aware logging, athlete-provided evidence, adaptation and feedback boundary.
- `docs/product/progress-learning.md`: progress, weekly review, goal assessment, coaching observation and next-week learning model.
- `docs/product/mvp-approved-scope.md`: historical MVP v1 implementation approval boundary; use Linear for current v2 scope.
- `docs/product/mvp-definition.md`: detailed MVP v1 design history/hypothesis.
- `docs/product/future-possibilities.md`: credible future pathways that should not silently enter current delivery.

## Current conversational/architecture memory

- `docs/architecture/system-architecture.md`: high-level system shape and model/code responsibility boundary.
- `docs/architecture/mvp-technical-contract.md`: MVP v1 implementation/access/API contract; retain for compatibility/history where not superseded.
- `docs/architecture/implemented-mvp.md`: delivered MVP v1 technical shape.
- `docs/architecture/private-mcp-plugin.md`: current private web Plugin → MCP bootstrap architecture and environment strategy.
- `src/mcp/coach-context.ts`: current private runtime behavioural contract and revision.
- `docs/architecture/coach-skill.md`: relationship between MCP runtime behaviour and the optional distribution/reference Skill.
- `docs/architecture/chatgpt-plugin-packaging.md`: superseded September packaging experiment retained for history/future distribution context.
- `skills/coach/SKILL.md`: distribution/reference form of the Coach behavioural specification.
- `skills/coach/references/behavioral-acceptance.md`: behavioural scenarios used to detect conversational regressions.
- `docs/operations/setup-and-deployment.md`: current Preview/Neon/Vercel operational topology.

## Delivery state

Training is available in Preview and Production. Everyday coaching extends the same athlete context, plan and review. Existing training-only use remains supported.

Linear team: **Coach**.

The current expansion is [Everyday coaching that learns](https://linear.app/learnsomestuff/project/everyday-coaching-that-learns-9297bfae8189). [Scope and implementation](product/everyday-coaching.md) and [verification and owner review](operations/everyday-verification.md) cover CCH-41 to CCH-51. MVP v2 continues to supply real-use evidence.

The original project **First MVP: Persistent personal coach** remains relevant for CCH-27 real-athlete evidence and CCH-28 reconciliation. Real-use evidence can still reorder, narrow or stop v2 work.

MVP v2 priorities currently include:

- explicit versioned Coach MCP behavioural bootstrap;
- safe non-destructive evolution of live athlete data;
- structured decision traces and athlete diagnostic export;
- reliable Coach Preview private runtime bootstrap through MCP initialization and `coach_get_context`;
- automatic training-evidence ingestion is deferred to the separate post-MVP pathway;
- selective progress visualisation;
- integrated real-use validation.

Linear is the delivery cockpit. Do not create a second backlog in GitHub.

## Live-data preservation

Preview contains real training history. Preserve both environments independently. Never promote records between the two databases as part of a code release.

The CCH-31 preservation contract governs any durable-state-changing v2 work:

- no destructive reset/reseed shortcuts on the live branch;
- prefer additive/backward-compatible migrations;
- create a named manual Neon snapshot immediately before each state-affecting migration;
- use temporary Neon branches/PGlite for migration experiments;
- capture pre-change continuity/integrity evidence and verify it after migration;
- prefer forward repair when post-migration athlete writes would otherwise be lost;
- any branch replacement/restore that can discard newer writes requires explicit product-owner approval.

The baseline pre-v2 snapshot created during CCH-31 is named `cch31-pre-v2-live-baseline-2026-09-17`.

## Documentation status meanings

- **Current**: authoritative durable understanding.
- **Draft**: being shaped and not yet authoritative.
- **Planning**: credible future direction, not current scope.
- **Historical**: retained for context but no longer current.
- **Superseded**: explicitly replaced by another source.
- **Needs review**: may be stale or contradictory.

## Repository rule

GitHub records durable understanding and implementation evidence. It must not become a second backlog or a storage location for live athlete data, diagnostic exports or credentials.
