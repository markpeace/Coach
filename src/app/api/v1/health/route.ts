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
    if (enabled()) {
      await db().execute(sql`select l.athlete_id, a.phase, d.status from trainerday_links l left join trainerday_auth a using(athlete_id) left join trainerday_deliveries d on l.athlete_id=d.athlete_id limit 0`);
    }
    return apiSuccess({
      service: "coach",
      status: "ok",
      version: COACH_MCP_SERVER_VERSION,
      trainerDayConfigured: enabled(),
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
