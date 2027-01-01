import { timingSafeEqual } from "node:crypto";
import { enabled, production } from "@/integrations/trainerday-oauth";
import { recoverInterrupted } from "@/integrations/trainerday-weeks";
import { daily } from "@/integrations/trainerday-sync";
export const dynamic = "force-dynamic";
export const maxDuration = 100;
export async function GET(req: Request) {
  const key = process.env.CRON_SECRET;
  const provided = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + key);
  if (
    !production() ||
    !enabled() ||
    !key ||
    key.length < 24 ||
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  )
    return new Response(null, { status: 401 });
  try {
    const totals = await daily();
    const resumedWeeks=await recoverInterrupted();
    return Response.json({...totals,resumedWeeks}, {
      status: totals.failed ? 503 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
