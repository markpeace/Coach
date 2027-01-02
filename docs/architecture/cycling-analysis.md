# Cycling recordings and coaching

Current for Coach 0.12.0 and coach-connected-v5. This private, single-rider release extends [TrainerDay sync](trainerday-preview.md). A Coach workout remains the agreed record.

## Access and boundaries

The [public API Explorer](https://api.trainerday.com/api-explorer/) describes native v2 activity summaries, an activity by ID, and GET /api/v2/activities/{activityId}/fit and /tcx. Both files use the existing activities:read grant. The documented JSON example has summaries and activity FTP. Its RPE field is nullable and labelled 1–10. A different scale on a device is possible. Store the raw number, source and rider's own words separately. Never infer how a tap was converted.

[TrainerDay's own assistant](https://www.trainerday.com/help/progress/what-can-i-do-with-trainerday) describes three-second and requested one-second access through its own connection. These limits do not specify an exported file's contents or time origin. Coach needs no second assistant, API key, file upload or additional calendar permission. No externally imported provider data qualifies.

The [privacy notice](https://www.trainerday.com/privacy-policy/) describes day-level summaries for connected assistants. The more specific assistant help describes sample access. [Website terms](https://www.trainerday.com/terms-and-conditions/) restrict extraction. These sources do not clearly resolve downstream AI use and long-term storage by a bespoke app. The owner has asked for native recordings for private coaching only. Reassess before any wider rollout. Never forward files, coordinates, credentials or device IDs in chat, diagnostics, fixtures, logs, Git or Linear.

## Recording lifecycle

* Standard connections start with summaries. In Profile under Completed rides choose **Save readings for new rides**, or approve that preference in chat. Enabling starts now. Pausing retrieval prevents downloads. Switching detail off retains past recordings. Disconnect ends retrieval. Reconnecting the same account is required for analysis after disconnect.
* Use the daily check, Today refresh or chat sync. After the summary commits, consider at most two confirmed new or retryable activities per pass, inside the list overlap. A file failure cannot roll back a summary. Automatic retries wait one day and stop after four attempts or when the item leaves the overlap. A throttle response stops further files in that batch. No extra scheduler. Explicitly select a confirmed result to enrich an older or skipped entry.
* Verify account, source fingerprint, start and ride version. Rediscover the UUID in a narrow list read and keep it only in memory. No guessing from similar start times or titles. A reduction in record count or loss of a channel prevents replacement. A changed source start hides the previous stream pending investigation.
* Prefer FIT via Garmin's SDK with integrity checks. Try TCX for missing, coarse or incomplete FIT. Select one timeline by usable power, cadence and HR counts, preferring FIT on a tie. Do not splice clocks. No redirects, DTDs or entities. Bound inputs to 6 MB FIT, 24 MB TCX and a day of whole seconds. Keep UTC origin, elapsed timestamps, explicit pauses, lap starts, speed in m/s, distance in metres, HR, watts, rpm and recognised target fields. Discard files and unrelated fields. Sub-second collisions keep the first sample with a warning.
* One gzip/base64 JSON recording per native ride in cycling_streams. Owner and ride form a composite foreign key. Metadata, issues and notes sit outside the actual. Summary reads exclude the large column. Planning receives eight recent results. Trend pages analyse at most 32 recordings. Check storage with info.bytes. Growth is proportional to duration, so revisit object storage before expanding access.
* Only linked or rider-confirmed extra rides qualify. Use the effective workout snapshot. Reopening or ignoring hides analysis. Explicit removal clears the recording and annotations, leaving a suppression marker, the summary and the original workout. Provider deletion cannot silently delete Coach history.

## Conversational use

Bootstrap and select the athlete. All calls below use coach_write, operation trainerDay, the selected athlete and a fresh idempotencyKey. Reuse a key only for an identical retry. No training changes are implied.

| Action | Inputs and result |
| --- | --- |
| syncRides or rideReview | Refresh or read saved data. Optional calendarDate or rideId. Check rideSync.active and freshness, decision, rideId, rideVersion and detail. A pending match needs rider review. |
| setRideDetail | accepted true with current rideSync.detailVersion. Optional detailEnabled and/or zones. Supplying zones replaces the preference. Use hr and watts arrays of ascending lower bounds from zone 2. Never invent HR zones. |
| enrichRide | accepted true, rideId, rideVersion and detailVersion from detail. Optional refreshDetail true to retry a saved file. Check issue. Existing files are reused by default. |
| rideDetail | rideId for summary, feedback and annotations. Then send query with a view as below. |
| rideContext | Send accepted true, current rideId, rideVersion and detailVersion and the complete revised annotations list, up to 16 items. Each takes kind, note, optional elapsed start and end, optional rating with value, min, max and meaning. Kinds are interruption, equipment, discomfort, effort, context or passive. Only mark passive when the rider confirms intentional rest. Leave timing absent when unknown. |
| forgetDetail | Only on an explicit removal request. Same version checks as rideContext. |
| rideTrends | Optional query.from and to are inclusive dates, up to a year per page. Optional atPower, atHr and metricKeys. Pass next as offset. Groups and descriptive differences are page-local. |

| query.view | Use |
| --- | --- |
| summary | Load, coverage, first and second halves, first ten effort blocks and first-to-last comparison. Optional query.zones overrides for this read. |
| intervals | One-based interval, optional limit up to eight, follow next. The last work step before recovery has both recovery clocks. |
| range | Elapsed start inclusive and end exclusive. For the final minute subtract 60 from elapsedSeconds. |
| samples | Same bounds. Up to 250 original readings, column names, UTC origin and nextStart. Timestamp equals origin plus elapsed seconds. |
| chart | Up to 250 equal-width bins. Label axes and units, distinguish planned power, watts, HR and cadence. Include extrema when important. Do not bridge gaps. Use samples for exact points. |
| quality | Flags and half-open elapsed spans, timer pauses and lap starts. Follow next with offset. |

## Reproducible calculations

Elapsed time starts at the exported session or lap origin. When absent, use the first point and flag this. Timer time removes only explicit pauses. Distinguish missing evidence from zeros. Treat implausible channel values as unknown. Flag HR jumps over 20 bpm within three seconds, missing channels, recording gaps, timer restarts and at least five seconds of zero power with zero or unavailable cadence. A real stop can resemble coasting. Untimed interruptions exclude the ride from trend evidence.

Use whole seconds. A sample contributes until the next reading or one median period, capped at five seconds. Raw queries return observed timestamps only. Coverage is observed seconds per channel, including zero power. Zones are lower-inclusive and missing seconds stay separate. Default power cuts use 55, 75, 90, 105, 120 and 150 percent of recorded FTP, falling back to the effective prescription. HR cuts require configuration. Consistency is population standard deviation divided by mean, as a percentage. Report mean signed and absolute power error over paired readings. Evaluate ramps linearly at each timer second. File targets remain separate from projected Coach targets.

Power load needs ten continuous minutes of complete power and usable timing. Raise each full 30-second rolling mean to the fourth power, take the mean, then the fourth root. IF is this estimate divided by FTP. Estimated stress is 100 times hours times squared IF. No FTP means no IF or stress. Treat stops and workload changes as context. Reference [normalised power](https://help.trainingpeaks.com/hc/en-us/articles/204071804-Normalized-Power), [IF](https://help.trainingpeaks.com/hc/en-us/articles/204071814-Intensity-Factor-IF) and [stress](https://www.trainingpeaks.com/learn/articles/estimating-training-stress-score-tss/). Device calculations may differ.

Group consecutive work steps into efforts. Start and end HR use the first and last seconds. Require full duration, at least 95 percent HR and power coverage and no material flags to interpret a response. After a measured increase of at least 5 W in the opening 15 seconds compared with the previous 10–15 seconds, report the first rise of 5 bpm above that preceding mean lasting five seconds. This is an operational threshold.

Recovery starts at the first easy second. Relative to the last work HR, report positive drops or negative rises at 30, 60, 90 and 120 seconds. Separately anchor to the first highest reading in the opening 30 seconds if above end HR. Show observed time. Use the last in-recovery reading for an exact boundary and never look into the following effort. Withhold changes across compromised spans. Active means over 5 W and over 15 rpm for at least 80 percent of recovery. Passive means zero watts and cadence for at least 90 percent. Both require 90 percent coverage. Otherwise show mixed or unknown. Compare drops at similar loads only.

Drift requires 20 minutes of uninterrupted, complete, steady HR and power data, power variation at most 5 percent and half-to-half mean power within 3 percent. Report 100 times one minus the second-half to first-half watts-per-bpm ratio. Choose a steady range within a variable workout.

For exploration compare 30-second blocks with the preceding block in the same band (±5 W or ±3 bpm), usable data and current power variation at most 10 percent. Require two qualifying blocks. Matched groups also use identical step durations, types, targets and FTP. Exclude compromised or mismatched rides and large misses against planned power. Three separate comparable rides of at least 20 minutes reported easy at a mean of 80 percent FTP or higher prompt a conversation about reassessment only.

Use the previous local day's complete drinks record. Missing quantities or days stay unknown. Day totals cannot prove evening timing. Report a descriptive HR difference only after at least three distinct logged days per group. Check the nearest pre-ride sleep or recovery metric within 24 hours, including its unit, and any recorded previous-day strength. Absence of a record cannot establish no strength work. Associations are exploratory. Avoid clinical conclusions or causal claims. Keep FTP and plan changes subject to the athlete's approval.

## Verification and recovery

Create a named restore point and compare athlete, plan, workout, review, observation and ride continuity. Apply 0010 and the migration ledger entry in one transaction. Verify joins and default opt-out. Check health and authenticated bootstrap in Preview and Production. If rollback is needed, restore the preceding environment-specific build. Leave additive data intact. Investigate integrity failures on an isolated copy before restoration.

### Owner acceptance in ordinary chat

1. Ask for the last minute. Compare three seconds and a gap against the source chart.
2. Ask for the final work step and both recovery clocks. Verify the next effort cannot supply a missing 120-second value.
3. Describe an interruption. Read back the note and check the original plan and actual remain intact.
4. Ask for a chart. Scrub the same session in Profile and check bin labels and units. Repeat the question and check Today and Progress count one workout.
5. After comparable rides accumulate, ask about HR at a given workload and the previous day's drinks. Check missing context, exclusions and sample sizes. Verify proposed changes still require agreement.
