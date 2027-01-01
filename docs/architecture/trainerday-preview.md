# TrainerDay calendar delivery in Coach

**1 January 2027 | CCH-60 to CCH-63 | 0.8.0**

Coach owns the agreed programme. One authorised TrainerDay calendar event is the delivery of an instruction. It never creates an actual, a diary entry, a stamp or a completed session. A successful readback verifies only what the calendar exposed. Phone playback needs a separate check.

## Access decision

| Operation | Production scope |
| --- | --- |
| Account registration | Use independent development OAuth registrations for Coach and Coach Preview on the existing Pro account. Each has its own pinned callback and separate grants. This is a single-rider rollout. TrainerDay lists these apps as unreviewed, with a ten-user limit. |
| Identity | `athlete:read` for pairing and an FTP check. Compare the provider user and rider on every operation. Only a fingerprint, an encrypted grant and a minimal identity snapshot persist. Never expose a token in a tool result. |
| Calendar | `calendar:read` and `calendar:write`. Check the requested local date, send the accepted ride once, compare the event. Keep only the sent prescription, receipt and differences. Other event details stay out of chat and storage. No calendar replacement, deletion or scheduled sync. |
| Results | Do not request activities, streams, files, webhooks or history. Personal use alone cannot resolve the separate conditions for storage, app calculations, disclosure of daily or interval summaries and AI use. Resolve these before CCH-64. The local example uses invented samples only. |
| Other sources | No Strava dependency. Exclude third-party imports. Continue to accept direct rider feedback in Coach. |

Reference material checked on the pilot date includes the [developer portal and interactive v2 reference](https://api.trainerday.com/), [provider integrations](https://trainerday.com/integrations), [AI connections](https://trainerday.com/ai), [privacy notice](https://www.trainerday.com/privacy-policy/) and [terms](https://www.trainerday.com/terms-and-conditions/). Recheck before expanding the permission set. Registration or a functioning endpoint alone cannot establish permission for another use.

## Connect and inspect

The athlete profile and the existing `coach_write` tool call the same domain service. Load Coach guidance, select an active profile, use `operation: "trainerDay"` with a fresh request key and `action: "status"`. Include `calendarDate` (YYYY-MM-DD) only when a one-day count is wanted. A scheduled event says nothing about how much training took place. For `connect` open the private one-use link in the rider's browser. Verify the two identities and FTP before confirming. A new link supersedes an unused one. Browser-bound state, single-use challenges and encrypted pending grants expire after ten minutes. Cleanup runs on connection starts. Profile refresh retries status. `disconnect` takes the current disconnectCode as confirm, removes local access first and reports whether provider revocation succeeded. It leaves receipts and calendar events in place.

For a planned session, use a locked current cycling prescription with a structured ride. Groups contain repeated steps at percentages of FTP and cues specific to a pass, step and offset in seconds. The group and session durations must agree. No conversion from loose text. The original and adapted plans remain in plan_versions. Only the delivered version is copied into the receipt.

1. Use `preview` with `target: {type:"plan", planId, sessionKey, version}`. The former trial path has been retired and old test receipts are excluded. Review identity, local day, FTP, duration, effort changes, cadence and cues. A directional ramp offers a ZWO download because min and max cannot prove direction.
2. Once the rider agrees, use `send` with exactly that target and returned confirm value. The fingerprint binds the connection revision, session and prescription. Recheck the account, plan, exercise status and calendar. A durable unique reservation precedes the single POST. A later delivery of a different revision is blocked. No live moves in this increment.
3. Use `check` on ambiguous responses. The same event ID or unique Coach marker must identify the event. Recheck date, title, FTP, step timing, ERG, power, cadence and cue positions. Any discrepancy remains visible. A missing event stays uncertain. Never retry by creating another ride. A definite rejection requires investigation before releasing a reservation.
4. On the next real ride, compare date, title and duration on the iPhone. Pair the Tacx as controllable and check live heart rate from the watch. Compare the changes in effort, cadence and timed prompts with the agreed session. Record omissions separately. Saving the ride in TrainerDay does not yet deliver it back to Coach.

## Deployment and recovery

Use sensitive Vercel variables `TRAINERDAY_CLIENT_ID` and `TRAINERDAY_CLIENT_SECRET` with a different client per environment. Never copy grants between ledgers. The Preview and Production web origins are pinned in `trainerday-oauth.ts`. Configuration fails closed if Vercel, branch and runtime disagree.

| Environment | Branch and runtime | Registered callback |
| --- | --- | --- |
| Production | `main`, Vercel production, `COACH_RUNTIME_ENV=production` | `https://coach-mark-peaces-projects-a5248ac1.vercel.app/api/trainerday/callback` |
| Owner Preview | `preview/coach-mvp-owner`, Vercel preview, runtime preview or unset | `https://coach-git-preview-coach-mvp-owner-mark-peaces-projects-a5248ac1.vercel.app/api/trainerday/callback` |

The grant encryption key depends on the session secret and the environment origin. Rotation requires fresh authorisation and removing the old grant in TrainerDay. The two environments can still point at the same physical calendar. Use Production for real plans. Sending the same plan from both environments risks duplicates.

Before 0005 take a named recovery copy on the intended Neon database. Use a manual snapshot or, if its allowance is exhausted, preserve the prior snapshot and create a full named point-in-time branch with no compute, following the 0004 precedent. Verify the parent and readiness. Apply the three new tables and migration record atomically. Compare row counts, record identities, owner relationships and current plan references. The prior build tolerates the new tables. For a rollback restore the preceding deployment in the affected environment and keep the additive tables. Revoke the affected app separately if required. A code rollback cannot undo a calendar change. Do not restore an entire ledger to reverse delivery.

Local checks use PGlite and a fake provider. Run `npm run lint`, `npm run typecheck`, `npm test -- --maxWorkers=1 --hookTimeout=60000`, `npm run gpt:verify` and `npm run build`. Tests cover wrong browsers, replay, refresh, wrong rider, stale FTP, locked plans, ramp fallback, duplicate attempts, loss of a response after commit, altered cues, isolation, revocation and a separate fictional return exercise. Recheck legacy plans, switching profiles, MCP discovery, generic progress and the historical GPT package. Provider-side revocation, expiry after six hours, rate limits, device execution and movement of a real event remain independent checks.
