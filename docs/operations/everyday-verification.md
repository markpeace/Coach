# Everyday coaching release and owner review

[Scope and issue map](../product/everyday-coaching.md) · [Linear delivery record](https://linear.app/learnsomestuff/project/everyday-coaching-that-learns-9297bfae8189)

## Reproduce engineering checks

Use only disposable local PostgreSQL and fictional athletes for tests that write. Start from a fresh database. Set the test database URL, local secrets and household passphrase as described in [setup](setup-and-deployment.md). No personal data belongs in fixtures, logs, Git or Linear.

1. Run `npm ci`, `npm run verify`, `npm run db:migrate` and `npm run db:check`. Reapplying migrations must skip existing names. Check that version 0004 only adds the everyday table and its period index.
2. Start the built application on loopback port 3300. With `PLAYWRIGHT_BASE_URL=http://127.0.0.1:3300`, run `node scripts/verify-local-mcp.mjs`. This registers an ephemeral OAuth client and writes a fictional goal. Check the bootstrap, list fallback, tool discovery and reads against the same date and athlete.
3. Serve that build over local HTTPS so the production Secure cookie works. Use the local HTTPS origin as `PLAYWRIGHT_BASE_URL` and set `E2E_PASSPHRASE` to the test value. Run `npm run test:e2e -- --workers=1`. The test configuration accepts a disposable local certificate only for https://127.0.0.1:3443. Two Chromium layouts cover the original workout loop, record correction, strategy review, retry conflicts, scope changes, check-ins and independent session and goal selection.
4. For each remote environment separately, record aggregate table counts, migration names, unmatched workouts and broken plan version references. Take a named manual Neon snapshot immediately before applying 0004. Commit DDL and the migration record atomically. Compare the same counts after migration. Do not insert demonstration data.
5. Advance the owner Preview branch first. Match Vercel's ready commit and stable alias, health version 0.5.0, database probe, runtime identity, login boundary, OAuth discovery and MCP challenge. Check the connected Preview athlete list for the behavioural contract without choosing an athlete. Only advance main after Preview passes. Repeat the remote checks for Production. A registered ChatGPT connection is a separate fact from a healthy server. Record results and any missing evidence in CCH-49 and CCH-50.

## Regression and recovery

| Risk | Evidence to look for | Response |
| --- | --- | --- |
| Blank days treated as success | A partial week still distinguishes unknown, estimated and confirmed days | Stop relying on that judgement and correct the calculation |
| Shared meals or repeat saves inflate totals | One entry can satisfy two goals, an identical retry changes neither version nor amount | Preserve revisions and reconcile from the latest version |
| Wrong athlete or stale date | Changing scope under a delayed request never reveals a different diary | Stop writes and check scope keys, read order and object ownership |
| Altered training baseline | Started sessions remain unchanged, replacements carry no previous load | Compare the accepted plan, its effective version and actual sets |
| Intrusive coaching | No unsolicited advice on quiet goals, check-ins respect time zone, dismissal and pause | Pause the topic and inspect settings and live guidance |
| Advice survives beyond its usefulness | Next planning read contains feedback and the previous review | Inspect discovery, actual read and interpretation separately |
| Incompatible deployment | Wrong revision, missing table or incorrect environment | Hold promotion or return to the last compatible application build. Leave the additive table intact and repair forward. Do not restore over newer writes. |

## Owner acceptance in ordinary use

Use the environment with your history. Only record real decisions you want kept. This is a guide to CCH-51, not a condition of deployment.

- [ ] Start a fresh conversation. Ask Coach to identify the environment, active goals and available evidence. Expect explicit athlete choice when unclear and no invented history.
- [ ] In Athlete, choose **Everyday coaching** and **Add everyday goal**. Agree a reason and a schedule. Try a different coaching style on another topic. Check that no unrelated goal has changed.
- [ ] Before a difficult moment, ask for help preserving the enjoyable part. Does Coach ask a useful question or give one practical option that fits the situation? Decline it or agree a trial with a fallback and a review date.
- [ ] Use Today to log one real item. If needed correct the portion or serving. Compare the resulting total with what you expect. Leave an unknown day blank and only mark a day alcohol-free if confirmed.
- [ ] Save a favourite. Plan a meal and check it stays out of totals until eaten. Check that unrecorded nutrients remain unknown. Try a non-food goal such as a walk or a project break.
- [ ] If useful, choose a quiet topic or coaching without tracking. Check that no numerical score appears for support alone. Opt in to a check-in, dismiss it and refresh. Pause and resume when convenient.
- [ ] When your week changes, preview a shorter workout or swap an exercise. Check the copyable prescription, previous load, agreed week and any started session before accepting.
- [ ] Review the week in Progress. Select the goals you want to assess. Record whether an idea actually helped, even when the target was met. Confirm the summary recognises gaps in the evidence.
- [ ] In another conversation, ask what Coach would change next week. Look for a concrete reference to the previous experience, one feasible revision and permission to leave the plan alone.

For CCH-51, capture the situation, what Coach did, what would have been more helpful and whether the change reduced effort or pressure. Use a de-identified observation. A goal being reached does not establish that the advice helped.
