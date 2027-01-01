# TrainerDay calendar delivery and ride return in Coach

**1 January 2027 | CCH-60 to CCH-67 | 0.10.0**

Coach owns the agreed programme. One authorised TrainerDay calendar event is the delivery of an instruction. It never creates an actual, a diary entry, a stamp or a completed session. A successful readback verifies only what the calendar exposed. Phone playback needs a separate check.

## Access decision

| Operation | Production scope |
| --- | --- |
| Account registration | Use independent development OAuth registrations for Coach and Coach Preview on the existing Pro account. Each has its own pinned callback and separate grants. This is a single-rider rollout. TrainerDay lists these apps as unreviewed, with a ten-user limit. |
| Identity | `athlete:read` for pairing and an FTP check. Compare the provider user and rider on every operation. Only a fingerprint, an encrypted grant and a minimal identity snapshot persist. Never expose a token in a tool result. |
| Calendar | `calendar:read` and `calendar:write`. Check the requested local date, send the accepted ride once, compare the event. Keep only the sent prescription, receipt and differences. Other event details stay out of chat and storage. Update the exact owned event in place. Removing one requires separate event-specific confirmation. |
| Results | Optional `activities:read` on the same pairing. Retrieve only the native v2 activity list. Persist limited Coach summaries, a one-way identifier for deduplication, the actual day, start and link decision. No activity names, raw samples, files, GPS, routes, uploads or third-party imports. |
| Coaching | Share only rider-approved summary measures by date and the comparison with the Coach plan. The published privacy notice describes summaries for AI connections. It does not expressly settle bespoke downstream use for every client. This is a limited personal pilot with a residual terms question. Keep file and interval analysis disabled. Do not expand to other users or richer disclosure without clarification. |
| Other sources | No Strava dependency. Exclude third-party imports. Continue to accept direct rider feedback in Coach. |

Reference material checked on the pilot date includes the [developer portal and interactive v2 reference](https://api.trainerday.com/), [provider integrations](https://trainerday.com/integrations), [AI connections](https://trainerday.com/ai), [privacy notice](https://www.trainerday.com/privacy-policy/) and [terms](https://www.trainerday.com/terms-and-conditions/). Recheck before expanding the permission set. Registration or a functioning endpoint alone cannot establish permission for another use.

## Connect and inspect

The athlete profile and the existing `coach_write` tool call the same domain service. Load Coach guidance, select an active profile, use `operation: "trainerDay"` with a fresh request key and `action: "status"`. Include `calendarDate` (YYYY-MM-DD) only when a one-day count is wanted. A scheduled event says nothing about how much training took place. For `connect` open the private one-use link in the rider's browser. Verify the two identities and FTP before confirming. A new link supersedes an unused one. Browser-bound state, single-use challenges and encrypted pending grants expire after ten minutes. Cleanup runs on connection starts. Profile refresh retries status. `disconnect` takes the current disconnectCode as confirm, removes local access first and reports whether provider revocation succeeded. It leaves receipts and calendar events in place.

For a planned session, use a locked current cycling prescription with a structured ride. Groups contain repeated steps at percentages of FTP and cues specific to a pass, step and offset in seconds. The group and session durations must agree. No conversion from loose text. The original and adapted plans remain in plan_versions. Only the delivered version is copied into the receipt.

1. Use `preview` with `target: {type:"plan", planId, sessionKey, version}`. The former trial path has been retired and old test receipts are excluded. Review identity, local day, FTP, duration, effort changes, cadence and cues. A directional ramp offers a ZWO download because min and max cannot prove direction.
2. Once the rider agrees, use `send` with exactly that target and returned confirm value. The fingerprint binds the connection revision, session and prescription. Recheck the account, plan, exercise status and calendar. A durable unique reservation precedes the single POST. A different revision must go through weekly reconciliation. A single send never creates a second event to replace the first.
3. Use `check` on ambiguous responses. The same event ID or unique Coach marker must identify the event. Recheck date, title, FTP, step timing, ERG, power, cadence and cue positions. Any discrepancy remains visible. A missing event stays uncertain. Never retry by creating another ride. A definite rejection requires investigation before releasing a reservation.
4. On the next real ride, compare date, title and duration on the iPhone. Pair the Tacx as controllable and check live heart rate from the watch. Compare the changes in effort, cadence and timed prompts with the agreed session. Record omissions separately. Save and let TrainerDay finish uploading before asking Coach about the result.

## Agreeing the week in chat

The plan in Coach remains authoritative. A weekly agreement covers the cycling dates, duration, effort, cadence and cues. Give each session a stable key and retain it when rescheduling or editing. Use structured, steady ERG steps. A directional ramp needs the file fallback or an agreed revision. Keep substitutes out of the final list or explicitly mark an unused cycling option `alternative: true`.

| Rider action | Coach action |
| --- | --- |
| “Happy with that week. Send the rides.” | Lock the exact draft with `trainerDay: "syncWeek"`. A single call records the baseline, sends eligible rides and enrols this week for accepted changes. |
| “Do that every week.” | For the linked profile use `trainerDay` action `setAutoWeeks` with `automatic: true`, `accepted: true` and `confirm` equal to the current `weekCode` from `status`. This applies to future locks. The setting starts off for every new connection. |
| “Keep this one in Coach.” | Use `trainerDay: "coachOnly"` on lock or adaptation. No calendar change. On adaptation this stops further sync for this week. |
| “Move the ride to Thursday.” | Once agreed, call `adaptPlan` with the current version and same session key. A tracked week sends just the changed or outstanding rides. Started sessions stay fixed. |
| “Where are we with the week?” | Use `weekStatus` with `week: {planId,version}`. State when the report was checked. Use `syncWeek` with the week and `accepted: true` to enrol an already locked week or retry unresolved deliveries. |
| “Leave the calendar alone.” | `stopWeek` with the week and acceptance stops just that week. Turning off `setAutoWeeks` stops future locks and all enrolled weeks. Both preserve existing events. |
| “Yes, remove that ride.” | After reviewing the specific event, use `resolveCalendar` with the current week, `accepted: true`, exact plan target and the returned row’s `resolution` and `confirm`. This also supports an explicitly approved replacement of a TrainerDay edit. |

Review dates and exceptions in **Plan**. **Profile** controls the default. The existing MCP and signed-in web app share the same service. The historical Action API cannot enrol, configure or publish weeks. A fresh pairing invalidates the prior connection’s authority.

### Delivery guarantees and limits

A weekly send is a single user decision. The provider accepts individual writes. Coach records each outcome and holds the accepted week even if the network fails. Lock and adaptation record the sync request with the plan transaction. A daily recovery check can resume an interrupted request. A stale generation, revoked pairing or conflicting plan stops the job. Every mutation reserves the session before crossing the network boundary. An unknown outcome triggers readback, never an unconditional second creation.

Use the [TrainerDay v2 API reference](https://api.trainerday.com/api-explorer/) for POST, PUT and DELETE. Check both the old and new calendar date for a move. Compare the event identifier, Coach marker, previous content fingerprint and delivered structure. Do not send an invented workout to replace a missing event. Preserve past, started and closed sessions. Check reported completion and any matching activity evidence before changing an event. A same-day edit also requires a successful, fresh result check. The provider may omit completion information and has no documented atomic conditional update. A provider edit made between the last read and the write can race with delivery. Review any discrepancy.

Externally changed events stay put unless the rider explicitly confirms restoration. A removal from Coach prompts review of that particular event. Neither the weekly default nor a routine adaptation authorises a delete. Changes made solely in TrainerDay never rewrite Coach. An accepted Coach change, an explicit sync or an interrupted-job recovery triggers comparison. No continuous two-way mirroring is assumed.

### Weekly acceptance

1. Use the disposable provider to lock two structured rides alongside another sport. Reject the second send once. Check the first arrives once and only the second is retried. Repeat the same instruction.
2. Change an unrelated plan detail. Expect no external write. Move one session and revise the other. Inspect the same event identifiers, dates, power, cadence and prompts.
3. Simulate lost replies, failed readback, simultaneous requests, stale revisions and disconnection. Verify the calendar before any retry.
4. Edit an event outside Coach. Confirm the review and test both declining and explicitly restoring it. Preserve a completed event. Remove one future ride from the plan and verify deletion only after the second decision.
5. For the first real agreed week, compare the phone calendar with the report after locking and again after an ordinary agreed change. A live send requires a genuine programme agreement.

## After a ride

An existing calendar grant continues unchanged until the rider selects **Allow ride summaries** or `connectRides`. The upgrade uses the same client, account and active Coach profile, reads the activity endpoint to check permission, and rotates the connection revision only on final confirmation. Declines and wrong-account responses leave the local pairing untouched. The app starts with rides begun after activation. Pausing stops new reads and invalidates an outstanding lease. Resuming starts a new window. Disconnect removes the grant and schedule for this rider. The Coach training record survives disconnect. A provider deletion does not delete a Coach entry.

The [interactive v2 API reference](https://api.trainerday.com/api-explorer/) describes `GET /api/v2/activities`. Use the athlete's timezone for the recorded day. No authenticated webhook setup was verified. Production checks daily via Vercel Cron at `15 4 * * *` UTC. The Hobby trigger can run within the hour. Today also requests a refresh on opening the current day in Production. Chat calls `syncRides` on a debrief and Profile offers **Check rides now**. Preview is manual. Read-only Coach requests never trigger provider activity writes.

A short database lease protects concurrent refreshes. The seven-day overlap picks up delayed uploads and edits. One pass covers at most 15 days plus boundary padding and six pages of 25. A longer outage can require more than one pass. A transport, permission, schema or pagination failure leaves the last complete checkpoint and workouts untouched. Recheck the reported issue and retry later. Changes older than the overlap require separate review. Unknown categories or incomplete activities surface a warning.

For a new native activity, require one eligible current plan session, one verified delivery and an unambiguous same-day match. Prefer returned event or workout identifiers, otherwise require the agreed title. Never infer attendance from an event, elapsed date or unrelated ride. Missing and zero sensor values remain unknown. The session is partial below 95% of planned minutes. Its end time is estimated from the reported duration. Averages can be compared with time-weighted planned power and fully specified cadence. Do not infer pauses, interval execution, heart-rate recovery, sensor coverage or a new FTP.

In chat use `rideReview` with optional `calendarDate` for saved results. Show the oldest pending items first and ask which session they belong to. Use `resolveRide` with the current `rideId`, `rideVersion` and a rider-approved decision. `link` requires the exact returned plan target. Only existing completed or partial manual records can be linked, and the original feedback, values and effort stay intact. `unplanned` stores an extra ride separately from plan adherence. `ignore` sets one aside. `reopen` reverses the association, removing only a pristine automatically created workout. It never erases a manual workout. Review records do not count as exercise. The linked workout and its result are one occurrence. Stamps stay rider-led.

### First ride acceptance

1. Check the paired profile, ride permission and local date. Agree and send a structured ride once. Check it on the phone.
2. Save the session and let the phone finish syncing. Ask “How did I do?” in a fresh Coach chat. Compare minutes and the available averages with TrainerDay. Check that missing watch data stays unknown.
3. Check Today, Progress and Profile. Repeat the question. Confirm that only one workout is present, notes remain and no stamp was silently awarded.
4. For an uncertain result, choose the correct session or save it as extra. Reopen and correct it if needed. Confirm both views agree. Check pause, resume and reconnection with synthetic data first.

## Deployment and recovery

Use sensitive Vercel variables `TRAINERDAY_CLIENT_ID` and `TRAINERDAY_CLIENT_SECRET` with a different client per environment. Never copy grants between ledgers. The Preview and Production web origins are pinned in `trainerday-oauth.ts`. Configuration fails closed if Vercel, branch and runtime disagree.

| Environment | Branch and runtime | Registered callback |
| --- | --- | --- |
| Production | `main`, Vercel production, `COACH_RUNTIME_ENV=production` | `https://coach-mark-peaces-projects-a5248ac1.vercel.app/api/trainerday/callback` |
| Owner Preview | `preview/coach-mvp-owner`, Vercel preview, runtime preview or unset | `https://coach-git-preview-coach-mvp-owner-mark-peaces-projects-a5248ac1.vercel.app/api/trainerday/callback` |

The grant encryption key depends on the session secret and the environment origin. Rotation requires fresh authorisation and removing the old grant in TrainerDay. The two environments can still point at the same physical calendar. Use Production for real plans. Sending the same plan from both environments risks duplicates.

Before 0005 take a named recovery copy on the intended Neon database. Use a manual snapshot or, if its allowance is exhausted, preserve the prior snapshot and create a full named point-in-time branch with no compute, following the 0004 precedent. Verify the parent and readiness. Apply the three new tables and migration record atomically. Compare row counts, record identities, owner relationships and current plan references. The prior build tolerates the new tables. For a rollback restore the preceding deployment in the affected environment and keep the additive tables. Revoke the affected app separately if required. A code rollback cannot undo a calendar change. Do not restore an entire ledger to reverse delivery.

Local checks use PGlite and a fake provider. Run `npm run lint`, `npm run typecheck`, `npm test -- --maxWorkers=1 --hookTimeout=60000`, `npm run gpt:verify` and `npm run build`. Tests cover wrong browsers, replay, refresh, wrong rider, stale FTP, locked plans, ramp fallback, duplicate attempts, loss of a response after commit, altered cues, isolation, revocation and a separate fictional return exercise. Recheck legacy plans, switching profiles, MCP discovery, generic progress and the historical GPT package. Provider-side revocation, expiry after six hours, rate limits, device execution and movement of a real event remain independent checks.

For 0006 repeat the recovery-copy and continuity checks for each database immediately before applying the additive column, two tables and index. Expect seven recorded migrations and 22 public tables. Keep the previous deployment available. Configure a high-entropy sensitive `CRON_SECRET` in Production only, then deploy the verified Git revision. Missing or wrong cron credentials must return 401. Check the schedule on the deployed project and the next successful pull on Profile. For rollback pause retrieval and restore the prior build, leaving the schema in place. Keep the prior grant or reauthorise calendar access if necessary. Never restore an entire ledger to correct a single result.

For 0007 create a named recovery copy on the correct database immediately before changing it, using the same fallback as 0005. Add the weekly settings and request table and three compatible receipt fields. Verify eight migrations, 23 tables, unchanged original records and the athlete, plan, activity and workout relationships. Restore the earlier build for rollback and leave the additive schema in place. Stop weekly sync before rollback. Never reverse an actual calendar change by restoring the athlete database.
