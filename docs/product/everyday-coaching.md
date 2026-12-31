# Everyday coaching

Approved 31 December 2026. [Delivery and milestones](https://linear.app/learnsomestuff/project/everyday-coaching-that-learns-9297bfae8189).

## Decision

Extend the training relationship to optional everyday goals. Someone who only wants to train should still recognise Coach. A person can ask for help before a choice, record what happened with no discussion or return next week to reconsider a strategy. Keep the existing household access model. Do not set any personal target, make medical judgements or enrol existing athletes automatically.

## Implementation plan and acceptance

1. Reliable conversations and multiple goals (CCH-41/42). Keep the versioned bootstrap and deliver its guidance via existing read paths. Validate independent goal selection, local calendar dates, stale reads and changes to a second workout after the first starts. Keep the accepted baseline and actuals.
2. A full week of evidence (CCH-43/44). Add an athlete-scoped, append-only revision ledger with typed operations and atomic replay. Use the same dates, unknowns, partial evidence, targets and repeatable entries across Today, review, planning and chat. Confirm one record can inform several goals without double counting.
3. Learn from the person (CCH-45/46). Agree a situation, action, fallback and review. Record how it felt independently of the outcome. Read past trials before a new proposal. Allow deliberate retirement, just logging, coaching without a diary and feedback by topic. Confirm a change of approach after an unhelpful trial, even if the goal was met.
4. Training in context (CCH-47). Use completed sets, athlete feedback, current equipment, constraints, meal plans and opt-in measures. Present a practical shorter version or a substitution with no assumed equivalent load. Only an accepted edit changes a locked week.
5. Check-ins (CCH-48). Surface a due invitation on Today and when the conversation reads current context. Use athlete-local days, quiet hours, daily dismissal and pause. No external messages or device imports. CCH-33 remains a separate research decision.
6. Verification and release (CCH-49/50/51). Use fictional profiles, then a named snapshot and additive migration for each database. Compare scope and history before and after. Check Preview before advancing Production. Confirm the live revision and migration, never run synthetic writes in either ledger. Keep owner learning separate from engineering sign-off.

## Responsibilities

The shared service owns identities, versions, dates, derived values and evidence coverage. ChatGPT interprets descriptions, labels and photos conservatively, explains choices, offers meal ideas and adapts advice. The web app works independently for recording, planning and inspection. No parallel model, automatic diagnosis, compensatory exercise, prescriptive deficit or guaranteed local fat loss. Do not infer causes or a need to intensify goals from one outcome.

Use an empathetic, collaborative style. Ask what the person wants to preserve. Tailor suggestions to the barrier, test an affordable step and offer an alternative or no further action. Ask about usefulness, especially when the behaviour and the experience differ. Quiet logging means no unsolicited advice. Stop goal pressure when monitoring itself is harmful.

## Evidence informing design

- [NICE PH49](https://www.nice.org.uk/guidance/ph49) on goals, feedback, social support and coping plans.
- [NICE NG183](https://www.nice.org.uk/guidance/ng183) on digital support and alternatives to self-monitoring.
- [NHS units](https://www.nhs.uk/live-well/alcohol-advice/calculating-alcohol-units/) and [withdrawal safety](https://www.nhs.uk/conditions/alcohol-use-disorder/). UK units use ml times percentage ABV divided by 1,000. A ceiling is not a drinking allowance.
