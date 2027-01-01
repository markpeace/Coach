# TrainerDay in Coach Preview

**1 January 2027 | CCH-60 to CCH-63 | 0.8.0-preview.1**

Coach owns the agreed programme. One authorised TrainerDay calendar event is the delivery of an instruction. It never creates an actual, a diary entry, a stamp or a completed session. A successful readback verifies only what the calendar exposed. Phone playback needs a separate check.

## Access decision

| Operation | Decision for this pilot |
| --- | --- |
| Account registration | Use the development OAuth client on the owner's existing Pro account. The registration screen allowed ten users. Keep the client and callback isolated to the stable Preview branch. |
| Identity | `athlete:read` for pairing and an FTP check. Compare the provider user and rider on every operation. Only a fingerprint, an encrypted grant and a minimal identity snapshot persist. Never expose a token in a tool result. |
| Calendar | `calendar:read` and `calendar:write`. Check the requested local date, send the accepted ride once, compare the event. Keep only the sent prescription, receipt and differences. Other event details stay out of chat and storage. No calendar replacement, deletion or scheduled sync. |
| Results | Do not request activities, streams, files, webhooks or history. Personal use alone cannot resolve the separate conditions for storage, app calculations, disclosure of daily or interval summaries and AI use. Resolve these before CCH-64. The local example uses invented samples only. |
| Other sources | No Strava dependency. Exclude third-party imports. Continue to accept direct rider feedback in Coach. |

Reference material checked on the pilot date includes the [developer portal and interactive v2 reference](https://api.trainerday.com/), [provider integrations](https://trainerday.com/integrations), [AI connections](https://trainerday.com/ai), [privacy notice](https://www.trainerday.com/privacy-policy/) and [terms](https://www.trainerday.com/terms-and-conditions/). Recheck before expanding the permission set. Registration or a functioning endpoint alone cannot establish permission for another use.

## Connect and inspect

The athlete profile and the existing `coach_write` tool call the same domain service. Load Coach guidance, select an active profile, use `operation: "trainerDay"` with a fresh request key and `action: "status"`. For `connect` open the private one-use link in the rider's browser. Verify the two identities and FTP before confirming. A new link supersedes an unused one. Browser-bound state, single-use challenges and encrypted pending grants expire after ten minutes. Cleanup runs on connection starts. Profile refresh retries status. `disconnect` takes the current disconnectCode as confirm, removes local access first and reports whether provider revocation succeeded. It leaves receipts and calendar events in place.

For a planned session, use a locked current cycling prescription with a structured ride. Groups contain repeated steps at percentages of FTP and cues specific to a pass, step and offset in seconds. The group and session durations must agree. No conversion from loose text. The original and adapted plans remain in plan_versions. Only the delivered version is copied into the receipt.

1. Use `preview` with `target: {type:"plan", planId, sessionKey, version}`. The independent `{type:"test",date}` path permits one easy spin per pairing on a clear date. Review identity, local day, FTP, duration, effort changes, cadence and cues. A directional ramp offers a ZWO download because min and max cannot prove direction.
2. Once the rider agrees, use `send` with exactly that target and returned confirm value. The fingerprint binds the connection revision, session and prescription. Recheck the account, plan, exercise status and calendar. A durable unique reservation precedes the single POST. A later delivery of a different revision is blocked. No live moves in this increment.
3. Use `check` on ambiguous responses. The same event ID or unique Coach marker must identify the event. Recheck date, title, FTP, step timing, ERG, power, cadence and cue positions. Any discrepancy remains visible. A missing event stays uncertain. Never retry by creating another ride. A definite rejection requires investigation before releasing a reservation.
4. In TrainerDay on the iPhone, compare the ride and date. The test has five two-minute stages at 45, 55, 60, 55 and 45% FTP. Cadence targets on the middle stages are 80, 85 and 80 rpm. Look for instructions at 00:20, 04:15 and 09:30. Pair the Tacx as controllable and check live heart rate from the watch. Check whether the trainer follows the steps and whether cues appear. Record omissions separately. Saving a ride does not yet deliver it back to Coach.

## Deployment and recovery

The client ID and secret belong only in the branch-specific sensitive Vercel settings `TRAINERDAY_CLIENT_ID` and `TRAINERDAY_CLIENT_SECRET`. The callback is `/api/trainerday/callback` on the pinned Preview origin. The adapter also requires Vercel Preview, the owner preview branch and a non-production runtime. Use a dedicated database. The server derives a purpose-specific encryption key from the Preview session secret. Rotating it requires a fresh connection and removal of the old grant at TrainerDay.

Before 0005 take a named manual snapshot on the Preview database. Run the additive DDL and migration ledger entry atomically. Verify counts, record continuity, plan relationships and athlete isolation. Roll back code by restoring the preceding Preview deployment, keep the additive tables, and remove or revoke the grant separately. A code rollback cannot remove an external calendar event. Never roll back the athlete ledger just to undo delivery.

Local checks use PGlite and a fake provider. Run `npm run lint`, `npm run typecheck`, `npm test -- --maxWorkers=1 --hookTimeout=60000`, `npm run gpt:verify` and `npm run build`. Tests cover wrong browsers, replay, refresh, wrong rider, stale FTP, locked plans, ramp fallback, duplicate attempts, loss of a response after commit, altered cues, isolation, revocation and a separate fictional return exercise. Recheck legacy plans, switching profiles, MCP discovery, generic progress and the historical GPT package. Provider-side revocation, expiry after six hours, rate limits, device execution and movement of a real event remain independent checks.
