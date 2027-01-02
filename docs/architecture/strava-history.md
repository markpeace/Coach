# Strava exercise history and session review

Coach 0.11.0 · Personal trial · 2 January 2027

[Connected training milestone 6](https://linear.app/learnsomestuff/project/post-mvp-automated-training-evidence-and-integrations-b4c69e09b77a/overview#milestone-c48fbf90-e0df-4c4f-85bf-2de7d613ae5f) separates account and sync (CCH-70), web and chat (CCH-71), release proof (CCH-72) and the first real comparison (CCH-73). The last needs the owner. Deployment leaves the account disconnected.

## Decision and limits

The owner chose to build a personal read-only experiment covering all available exercise sessions, including activities set to Only You. [Strava’s API Agreement](https://www.strava.com/legal/api_policy) ``5.3 to 5.5 and 6.2 expressly prohibit the planned indirect AI use, combination with other data and persistent indexing under ordinary API access. The transient cache allowance is at most seven days and does not permit AI use. Passing data through Coach first makes no difference. The owner understands this risk. No provider exception has been established. Access could be withdrawn. The separate Strava MCP exception does not cover this API client. Do not represent the experiment as an approved integration.

The Coach household is trusted. Anyone able to select the profile in either surface can read imported activities, including private ones. Disconnecting cannot retract past conversations. Never include health data, credentials or raw provider responses in GitHub, Linear or logs.

## Setup and control

1. Use [Strava’s registration page](https://www.strava.com/settings/api) with a [subscribed account](https://developers.strava.com/docs/getting-started/). A new application initially serves its own athlete only. Register a dedicated app, describe the intended use accurately and check applicable permissions. Production website is `https://coach-mark-peaces-projects-a5248ac1.vercel.app`. Callback domain is `coach-mark-peaces-projects-a5248ac1.vercel.app` with no scheme or path. Do not point this app at Preview.
2. Sign in to [Coach Profile](https://coach-mark-peaces-projects-a5248ac1.vercel.app/athlete#strava), select the correct athlete and open Strava. Enter just the client ID and secret in this form. Choose exercise history and visibility separately. Check the disclosure and continue. Do not use a personal access token. Initial setup requires the browser.
3. [OAuth](https://developers.strava.com/docs/authentication/) requests `read` and `activity:read_all` with Only You, otherwise `activity:read`. Coach requests no write scope. Reject mismatched scope, replay or a changed browser. Check the Coach profile, returned athlete number suffix and selected options before confirming. Only then can the first check run. An abandoned OAuth approval may still need revoking in Strava under My Apps.
4. Pause hides imports, clears the temporary view and stops checks while retaining the grant and saved history. Resume runs a check. Remove history deletes the imported records and switches to temporary checks of this week and last. This preserves the original visibility choice. Disconnect removes the grant and imported rows, then requests remote revocation. If that fails, remove access in Strava. Changing private access requires reconnecting.

## How it works

- `src/integrations/strava-oauth.ts` binds a one-use challenge to the signed-in browser, selected active profile, environment and requested options. Ten-minute pairing phases and a unique external account prevent silent reassignment. The service encrypts credentials, grants and measurement payloads with an environment-derived key. Rotation of `SESSION_SECRET` requires a planned rekey or disconnect and re-pair.
- `strava-sync.ts` refreshes an expiring grant, checks the account and serialises provider calls with a per-link lease. Active links are checked daily at 05:25 UTC in Production and on request. Refresh has a one-minute cooldown. Rate limits defer checks. Partial failure leaves prior history and the cursor intact. Confirmed grant loss or account mismatch clears the connection. A missing individual session removes only that record. Paused links are not polled for remote revocation, so disconnect explicitly to erase them.
- `strava-history.ts` reads recent sessions separately, then up to four older pages of 200 per pass with a fixed cutoff. Only an empty page ends the scan. Each batch commits the cursor with the records. Later checks resume the scan and subsequent sweeps reconcile edits and deletions. Recent disappearances take effect at refresh. Older disappearances are reconciled after a completed sweep. Very long interruptions can restart a scan. Provider changes during paging can take a second sweep to settle.
- Store only the profile, dates, timing, opaque keys, sync state and encrypted allowlisted data. Retain no routes, coordinates, names of activities, descriptions, photos, segment details, activity files or raw streams. [Activity responses](https://developers.strava.com/docs/reference/#api-Activities-getLoggedInAthleteActivities) supply sport, commute, manual, indoor and private flags, duration, distance, ascent, heart rate, power and source, cadence, speed, work and sometimes energy or perceived effort. Some fields are available only on a fresh detail request. Unsupported sport names become Other. Invalid durations cannot be used.
- `strava-details.ts` fetches one activity and selected [streams](https://developers.strava.com/docs/reference/#api-Streams-getActivityStreams) on demand. Interval means use measured seconds. Respect heart rate opt-outs. Skip recorded stops and gaps over ten seconds, retain zero watts while moving and leave missing data null. Cap output at 60 windows by widening the requested interval when needed. A summary may be all that is available.
- `src/domain/strava-evidence.ts` flags plausible overlaps when reading, including late TrainerDay results and logs. Same-day manual sessions without reliable times can produce conservative matches. Ask the athlete about ambiguity. Coach owns the programme, workouts, sets and reviews. This import never completes a prescription, awards a stamp, writes the TrainerDay calendar or changes those records.

## Chat and web

Use the existing Coach MCP. Read the current guidance and choose an active profile. Supply `operation: strava`, the explicit athlete ID and a fresh idempotency key to `coach_write`. Status and history are local reads. A connection change requires the current confirmation from status and an explicit instruction. The legacy GPT action cannot use Strava.

| Request | Action and evidence |
| --- | --- |
| Is the import complete? | `status` reports connection, last success, issue, retry time and history count, bounds, progress and last complete sweep. |
| What else did I do this week? | Refresh TrainerDay for rides, then `sync`. Use the returned feed or Today, Progress and planning context. Count overlaps once. |
| Show my runs last spring. | `history` takes local `from` and `to`, `sport` such as run, cycle, strength or Walk. Repeat the same filters with `cursor` from `nextCursor` while more is true. Each page holds up to 24 entries. |
| How did that session go? | `inspect` takes an opaque `recordId` returned by history and optional `binMinutes` from 1 to 60. Use coverage, heart rate, speed, cadence and power. Avoid conclusions from missing data. |
| Manage my data. | `pause`, `resume`, `importHistory`, `forgetHistory` or `disconnect` with a fresh `confirm` from status. |

## Release and recovery

Run static checks, the suite and the build. Run mobile and desktop Playwright tests against a disposable database only. The gated release checks are in [setup and deployment](../operations/setup-and-deployment.md). Apply 0008 and 0009 additively in a transaction per database under CCH-31. Verify pre-change recovery points, table fingerprints, relationship checks, empty Strava tables, matching environment/version and the protected scheduled route. Release the identical verified tree to Production. Do not exercise a live account during these checks.

On regression stop checks for the affected profile or restore the preceding compatible deployment. Leave additive tables intact. A rollback alone does not revoke credentials or clear data. Restore into a separate recovery branch only if needed, preserving newer native records. Recheck TrainerDay scheduling and the existing workout ledger before resuming.

## First live validation

1. Check the account suffix, selected profile and private access before confirming. Record the first sync result and import progress. A partial import is expected for a large history.
2. Compare one older session and one recent private session with Strava. Verify sport, local date, moving and elapsed time, distance and available measurements. Check missing fields remain unknown.
3. Compare a ride found in both TrainerDay and Strava. Ask for a fresh weekly review and verify it counts once. Check a separate walk or commute remains visible. Strength activities supply no inferred sets.
4. Open a session on mobile, compare intervals and measured coverage with the device, then check the same session in a fresh chat. Check the oldest known activity and count once the sweep completes.
5. Verify a later daily check and repeat sync do not create duplicates. Confirm existing plans, gym logs and the TrainerDay calendar are unchanged. Record only redacted findings in CCH-73.
