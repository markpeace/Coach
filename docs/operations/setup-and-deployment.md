# Coach setup and deployment

Status: Current

## Local setup

Requirements: Node.js 22 or later and PostgreSQL compatible with the checked-in migration.

1. Copy `.env.example` to `.env.local` and supply all values.
2. Run `npm install`.
3. Run `npm run db:migrate` against a new or existing Coach-only database.
4. Run `npm run db:check`.
5. Run `npm run dev` and open `/login`.

Never use real athlete data in a local/shared test database or commit an environment file.

## Fictional reset strategy

For an empty test environment, create a fresh Neon branch/database and run the migration. Automated PostgreSQL integration tests use an in-process PGlite database and fictional fixtures. The migration and application do not include a destructive reset command.

## Vercel topology

The owner-test environment is the dedicated Vercel project `coach` (`prj_upoz4N1DtIrWDydxPcgLBCx7Dn5C`) in the `mark-peaces-projects-a5248ac1` team, linked to `markpeace/Coach` through Git integration. CCH-26 owner testing uses the dedicated `preview/coach-mvp-owner` branch. Its stable branch alias and Action origin is `https://coach-git-preview-coach-mvp-owner-mark-peaces-projects-a5248ac1.vercel.app`.

Pushes to `preview/coach-mvp-owner` create Preview deployments automatically. Routine owner testing uses this branch. Releasing through `main` requires explicit Production approval.

Environment variables for Preview:

- `DATABASE_URL`: pooled connection string for the dedicated `coach` database;
- `HOUSEHOLD_PASSPHRASE`: private web access secret;
- `SESSION_SECRET`: at least 32 random characters;
- `GPT_ACTION_API_KEY`: a separate bearer key;
- `NEXT_PUBLIC_APP_URL`: `https://coach-git-preview-coach-mvp-owner-mark-peaces-projects-a5248ac1.vercel.app`.

## Authoritative deployment path

The authoritative path for the MVP candidate is a single Git-integrated Preview deployment from `preview/coach-mvp-owner`. Batch related fixes, verify locally first where tooling permits, then push one coherent commit and use the resulting branch Preview. Do not manually deploy the same SHA.

Use local lint, typecheck, unit/integration tests, GPT package verification and `next build` before the remote deployment where the execution environment permits them. Remote deployment exists to prove Vercel, Neon, cookie/auth and browser behaviour together.

## Migration release rule

Apply additive repository migrations to the corresponding environment database before or with a compatible application deployment. Verify `coach_migrations` and the expected table count. Production migrations and promotion require a separate explicit release decision.

## Preview checks

After deployment:

1. `/api/v1/health` returns `service: coach`, `status: ok`, `version: 0.12.0`, the correct environment, `coaching: coach-connected-v5`, `everyday: true`, `journal: true` and `trails: true` and `trainerDayConfigured: true` on the owner aliases after `0007_trainerday_weeks.sql`. Check `weeklyCalendarSync` and `rideRetrieval` on both and `dailyRideCheckConfigured` in Production only. See the [TrainerDay configuration and recovery instructions](../architecture/trainerday-preview.md). See [release checks](everyday-verification.md).
2. `/today` redirects to `/login` without a household session.
3. Valid household login sets an httpOnly cookie and reaches the app.
4. Invalid bearer authentication returns 401 from `/api/v1/action`.
5. Valid web and Action calls reach the dedicated Neon database.
6. The Playwright MVP loop passes at mobile and desktop widths on a disposable local database. Never point fixture tests at an owner environment.

Check [personal trails](../product/personal-trails.md) through the authenticated plugin as well as the web boundary. Calendar delivery never creates a stamp or completed workout.

## Optional Strava connection

Apply `0008_strava.sql` and `0009_strava_history.sql` in order with migration ledger entries. Verify `stravaAvailable` and `stravaHistoryAvailable` on both assigned origins and `dailyStravaCheckConfigured` only on Production. Check an unauthenticated GET to `/api/cron/strava` returns 401. Vercel calls it at 05:25 UTC with the existing Production `CRON_SECRET`. The app stores per-profile credentials entered through the browser. They do not belong in Vercel settings, Git, chat, or issue reports. Registration, consent and release acceptance are [separate steps](../architecture/strava-history.md).

## Detailed cycling release

Apply 0010_ride_detail.sql after 0009 with a restore point for each environment and the usual migration ledger. Verify rideDetail on both runtime health responses. No new secrets, scopes or cron. See [methods, continuity checks and rollback](../architecture/cycling-analysis.md).

## Production

Production uses `main` and the stable web origin `https://coach-mark-peaces-projects-a5248ac1.vercel.app`. The dedicated `coach-production` Neon project in London holds the Production ledger. Apply the checked-in migrations to that project before promoting a compatible build. Owner Preview continues to use the existing Preview ledger and its own endpoint.

Set `COACH_RUNTIME_ENV=production` only in Vercel Production. Give Production its own database URL, session signing secret and service key. The Production MCP endpoint is `/mcp` on the stable production origin, with OAuth discovery on the same host. A ChatGPT connection to Coach Preview continues to use the Preview endpoint.

Check Production health, login protection, the authenticated athlete read and MCP bootstrap on the assigned domain after release. Pair through the Production client. Request a one-day event count through status to verify calendar access. Do not place a synthetic ride on the owner calendar.


## Private ChatGPT MCP surface

CCH-29 replaces the short-lived Custom GPT Action integration with a private custom MCP app. The stable owner-test MCP URL is:

`https://coach-git-preview-coach-mvp-owner-mark-peaces-projects-a5248ac1.vercel.app/mcp`

OAuth discovery and authorization are served by the same Coach host. The user authorizes with the existing household passphrase; the MCP endpoint itself requires the resulting Coach-scoped bearer token.

Before scanning the endpoint in ChatGPT:

1. ensure migration `0002_mcp_oauth_codes.sql` is applied to the dedicated Preview database;
2. verify `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` return metadata;
3. verify unauthenticated `/mcp` returns 401 with a `WWW-Authenticate` resource-metadata pointer;
4. confirm the stable owner-test host is reachable by ChatGPT without an upstream Vercel Authentication challenge.

The legacy `GPT_ACTION_API_KEY` and `gpt/openapi.json` remain during migration/rollback but are no longer the target conversational integration after CCH-29 is accepted.
