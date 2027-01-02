import { available } from "@/integrations/strava-oauth";
import { enabled } from "@/integrations/trainerday-oauth";
import { apiSuccess } from "@/lib/api";
import {
  COACH_RUNTIME_ENVIRONMENT,
  COACH_BEHAVIOURAL_CONTRACT_REVISION,
  COACH_MCP_SERVER_VERSION,
} from "@/mcp/coach-context";
import { db } from "@/db/client";
import { sql } from "drizzle-orm";
export async function GET() {
  try {
    await db().execute(sql`select athlete_id,item_key,version,on_date,payload from everyday_records limit 0`);
    if (available()) await db().execute(sql`select s.athlete_id,s.cache_box,s.grant_box,s.lease,s.retry_at,s.history_enabled,s.include_private,s.scan_page,s.full_checked_at,p.phase,h.id,h.seen_in,h.box from strava_links s left join strava_pairings p using(athlete_id) left join strava_history h using(athlete_id) limit 0`);
    if (enabled()) {
      await db().execute(sql`select s.detail_since,s.detail_zones,s.detail_revision,c.info,c.packed,c.notes,c.version from trainerday_sync s left join cycling_streams c using(athlete_id) limit 0`);
      await db().execute(sql`select s.athlete_id,s.lease,r.day,r.result,a.upgrade_revision from trainerday_sync s left join trainerday_rides r using(athlete_id) left join trainerday_auth a using(athlete_id) limit 0`);
      await db().execute(sql`select w.scope,w.pending,w.plan_version,d.pending_change,d.calendar_hash,d.retired from trainerday_weeks w left join trainerday_deliveries d using(athlete_id) limit 0`);
      await db().execute(sql`select l.athlete_id, a.phase, d.status from trainerday_links l left join trainerday_auth a using(athlete_id) left join trainerday_deliveries d on l.athlete_id=d.athlete_id limit 0`);
    }
    return apiSuccess({
      service: "coach",
      status: "ok",
      version: COACH_MCP_SERVER_VERSION,
      stravaAvailable: available(),
      stravaHistoryAvailable: available(),
      dailyStravaCheckConfigured: available() && process.env.VERCEL_ENV==="production" && (process.env.CRON_SECRET?.length??0)>=24,
      trainerDayConfigured: enabled(),
      rideDetail: enabled(),
      rideRetrieval: enabled(),
      weeklyCalendarSync: enabled(),
      dailyRideCheckConfigured: enabled() && process.env.VERCEL_ENV==="production" && (process.env.CRON_SECRET?.length??0)>=24,
      journal: true,
      trails: true,
      environment: COACH_RUNTIME_ENVIRONMENT,
      coaching: COACH_BEHAVIOURAL_CONTRACT_REVISION,
      mcp: COACH_MCP_SERVER_VERSION,
      everyday: true,
    });
  } catch {
    return Response.json({ ok: false, status: "unavailable" }, { status: 503 });
  }
}
