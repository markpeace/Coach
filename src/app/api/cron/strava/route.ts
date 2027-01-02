import { timingSafeEqual } from "node:crypto";
import { live, available } from "@/integrations/strava-oauth";
import { checkStrava } from "@/integrations/strava-sync";
export const dynamic = "force-dynamic";
export const maxDuration = 100;
export async function GET(req: Request) {
  const key = process.env.CRON_SECRET,
    sent = Buffer.from(req.headers.get("authorization") ?? ""),
    expected = Buffer.from("Bearer " + key);
  if (
    !live() ||
    !available() ||
    !key ||
    key.length < 24 ||
    sent.length !== expected.length ||
    !timingSafeEqual(sent, expected)
  )
    return new Response(null, { status: 401 });
  try {
    const stats = await checkStrava();
    return Response.json(stats, {
      status: stats.failed ? 503 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
