# A day worth coming back to

Coach 0.6.0 · 1 January 2027 · [CCH-52 to CCH-55](https://linear.app/learnsomestuff/project/everyday-coaching-that-learns-9297bfae8189/overview#milestone-8af3522e-868f-46f5-a300-24e8d894bf4d)

Opening Coach should be useful even on a day with no session in the calendar. The owner found the existing interface uninviting. Our working hypothesis is that seeing a familiar place, a manageable action and a reminder of something already done will make returning easier. Frequency of use alone would tell us very little about whether that helped.

## Opening the app

Today puts a short action alongside the selected day. The seven-day strip works in the athlete’s local calendar. A dot means a planned session, a tick means a saved action or reflection and a notebook means a coaching note. A tick takes precedence when there is more than one kind of evidence. Scheduled work still opens the existing plan and workout flows. Draft sessions require acceptance. Multiple sessions, accepted adaptations and the original baseline stay distinguishable.

Notes are grouped by the day the observation was saved. A reference to running in an observation never proves a run took place. Read the actual note where that distinction matters. A blank day remains unknown.

Quick log records activity outside a plan, deliberate rest or a small win. A win can be about anything the person considers meaningful. An athlete can record a change in routine without opening a diary or creating a target. Links to enabled daily diaries and habits keep the existing recording and correction flows intact.

Plan separates availability and session editing from the schedule. Progress brings back the journal, notes and weekly reflection alongside confirmed training and goal evidence. Profile groups setup and administrative controls away from daily use.

## Recognition

The stamp book belongs to the athlete. Open a stamp to see the reason, award date and a link to that day. Stamps can be hidden across devices without changing history. Chat reads the same collection from `coach_get_today` and respects quiet use. There is no public comparison, penalty for absence or need to return on consecutive days.

| Stamp | Evidence |
| --- | --- |
| First steps | First recorded movement, including a partially completed workout |
| New terrain | Two different kinds of movement |
| Breathing room | Explicit rest entry |
| Small victory | A win described by the athlete |
| Field test | Strategy feedback of helped or unhelpful |
| Looking back | A saved review |
| Taking stock | An explicitly finished diary day or a known action value, including zero |
| Welcome back | Seven or more days between recorded movements |
| In rhythm | Three distinct dates with qualifying records in a calendar month, available each month |

A gap between entries describes the record only. No award depends on weight, nutrient totals, drinks consumed, a personal best or exceeding a target. Draft plans, future days, pending experiments, unconfirmed portions, skipped sessions and automatically derived assumptions cannot earn stamps.

## Implementation and compatibility

- `src/domain/stamps.ts` defines the catalogue and deterministic rules. `journal.ts` reads the athlete’s latest revisions, workout completions, reviews and the selected week’s active notes. Dated logs use their explicit dates. Review, strategy feedback and workout timestamps are interpreted in the athlete’s timezone.
- `saveEveryday` accepts a `moment` with UUID, local date, activity, optional positive whole minutes for movement, optional note and retired flag. A win or an unspecified activity requires a note. Keep the ID and date stable for corrections. Removing a moment appends a retirement revision. `recognition` is the singleton visibility preference. Both use acceptance, expected version, idempotency and athlete isolation.
- Awards are projections of current records. No award writes, schema migration, synthetic backfill or startup job are required. Correcting or retiring evidence can change a stamp date or remove an award. A later gap never invalidates earlier work.
- Chat can record a moment with the existing generic write tool. Read the daily view before writing and avoid recording a planned session twice. The compact planning and review contexts also include recent moments. Training-only use remains supported.
- Web and MCP deploy together. The release identifier is `coach-journal-v1`. Existing household access and the separation between environments are unchanged.

## Verification and owner learning

Use a disposable local PostgreSQL instance for all write tests. Exercise the real OAuth and MCP round trip, typed operations, replay and stale edits. Check both Playwright layouts including sign-in, multiple sessions, everyday corrections, hidden stamps, switching profiles and a week with notes alone. Inspect the release build at phone and desktop widths.

On the owner Preview alias verify the ready revision, health response, login boundary and authenticated read. Promote the identical commit and repeat on the Production alias. Never run the synthetic test suite against either live ledger. A code rollback can use the preceding deployment without restoring the database. Preserve new journal rows for a forward repair.

Keep the real-use review in [CCH-51](https://linear.app/learnsomestuff/issue/CCH-51). In an ordinary week, can the athlete pick up a conversation after using the app, recognise what a stamp meant, and leave a day blank without feeling behind? Was there a moment the app made a next step easier? If recognition starts to feel like another obligation, hiding it must be easy.
