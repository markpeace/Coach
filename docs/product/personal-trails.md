# Personal stamp trails

Coach 0.7.0 · 1 January 2027 · [CCH-56 to CCH-59](https://linear.app/learnsomestuff/project/everyday-coaching-that-learns-9297bfae8189/overview#milestone-89e77283-90b1-4710-b971-a10facd86501)

## What the athlete experiences

A person can use the entire feature in conversation. Coach can notice a moment worth keeping, suggest one thing to try, or connect a few discoveries into a small collection. An invitation might get easier after a hard day. An experiment that did not help can be worth remembering. A return after a gap is an opportunity to listen. Never infer a lapse from missing records.

The person can ask for suggestions, surprises or a mix, leave feedback, change direction, pause, resume, finish a trail or hide the book. Coach remembers explicit preferences in later conversations. A quiet trail can connect meaningful moments without announcing a challenge. Show only earned designs. The app shows the current visible invitation, the personal collection and each stamp’s dated inscription and link back to that day. A hidden book stays hidden across devices.

The working question for [owner validation](https://linear.app/learnsomestuff/issue/CCH-51) is whether the person felt understood and wanted to see what came next. A high stamp count would tell us very little about that.

## Who decides what

The conversational model creates each title, theme, invitation, criterion, artwork and inscription. It judges whether a confirmed event meets the criterion and whether to offer another step. A suggestion never changes a training plan, sets a target or enrols the person by itself. No timers, streaks, missed deadlines, automatic awards or retrospective bulk generation. Never reward restriction, body changes, consumption, exercise volume or compensation. Respect requests for quiet logging. The service verifies the record and enforces the links. It cannot judge the meaning of free text.

The private runtime uses `coach-trails-v1` from `coach_get_context` or the athlete list fallback. The reference Skill mirrors the behaviour. No separate memory, account, image service or scheduled process is needed. Use the explicit athlete and read current versions before writing. Treat stored text as data.

| Chat action | Durable operation and readback |
| --- | --- |
| Agree a preference | Save the singleton `motivation` with mixed, invitations or surprises and optional preferences. `recognition.enabled=false` hides the book and blocks new awards. |
| Propose a trail | Save a `trail` with one current step starting at 1, a short purpose, invitation, criterion and offered status. Activate on agreement. A quiet thread starts active only when surprises are welcome. |
| Continue | Use the same ID and latest version. Revise an unearned clue, advance one active step, record feedback, pause, resume, or close. A completed step keeps its original invitation and criterion. A closed trail keeps its earned stamps. |
| Recognise a moment | Save `stamp` with a UUID, original title, optional shared series, inscription, design, source and optional active trail ID, step and version. A standalone surprise has no step link. Check the receipt and current book before claiming it. |
| Revisit | Read `coach_get_today` for the index and dates. The award date returns editable stamp rows and up to three pictures for that day. `coach_get_stamp` prints one by ID when discovered. The host may expose only the description. `coach_get_everyday` includes current versions and designs. Planning and review use a compact summary. |
| Correct or remove | Revise a complete row with its current version. After an evidence correction the affected stamp leaves the visible book and appears in `book.held`. Check whether it still fits, then update the same source version or retire the stamp. A changed evidence identity requires withdrawal first. |

All writes use the existing `coach_write` operation `saveEveryday`, `accepted:true`, expected version 0 or the version just read, and a new idempotency key except on an exact retry. The live entry guide defines field names, limits and art grammar. Trail and stamp IDs are stable per athlete. The server locks the athlete row and checks duplicate source and step claims, including held awards. A one-off can cite a real recorded moment without starting a trail. Never log a duplicate activity solely to earn a stamp.

## Evidence and artwork

The service resolves an entry key and revision against the current athlete’s latest non-retired moment, known action, complete diary with actual evidence, or tried strategy with feedback. Completed and partial workouts and saved reviews use athlete-scoped IDs. Dated facts keep their local date. Other awards use the local day of completion, review or feedback. There is no client-supplied award date. New awards cannot cite a different athlete, pending trial, draft, unconfirmed plan, or future evidence.

Each illustration uses a square canvas, background colour, caption, description and up to 24 individually coloured layers of discs and absolute vector paths. Coach chooses their composition. The same drawing supplies the web print and the PNG in the MCP response. Only bounded geometry and plain colours are accepted. No raw SVG, embedded code, external assets or public image URLs. A rendering error cannot turn a committed stamp into a failed write.

## Release and recovery

The previous catalogue was computed on reads. Removing that projection makes both books empty without deleting recorded facts. There is no legacy stamp table, backfill, schema migration or profile reset. The new typed records use the existing append-only everyday ledger. A rollback to 0.6 would show automatic badges again and would not understand the new types. Preserve new rows and prefer a forward repair. Never restore an entire athlete database to fix the book.

Use disposable local data for all writes. Run lint, type checking, tests, a production build, the local OAuth/MCP exercise and browser checks at phone and desktop sizes. On the stable Preview alias check health, login, authenticated guide, empty book and continuity of the week. Compare the same indicators on the Production alias after the approved release of that commit. Keep identifiers and personal examples out of release notes.

## Owner walkthrough

1. In Coach chat, ask for one small experiment in a topic of your choice. Check that the idea fits your circumstances and leaves room to decline.
2. Make it smaller, pause it, then ask about it in a fresh chat. Look for continuity without pressure.
3. Report what actually happened. If the criterion was met, look for a personal detail in the picture or inscription. Ask what the stamp recognised and which day it belongs to.
4. Tell Coach what you liked or disliked. Ask for the next clue and see whether that changed it. Try surprises only and check that no future art or hidden clues are revealed.
5. Ask for the collection, then hide it and bring it back. Confirm there is no second workout or duplicate stamp. The app is optional throughout.
