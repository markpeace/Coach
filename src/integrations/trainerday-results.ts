import "server-only";
import { z } from "zod";
import { localClock, offset } from "@/domain/everyday";
import { expandRide } from "@/domain/cycling";
import { planSessionSchema } from "@/domain/contracts";
import type { RideResult } from "@/db/schema";
import { digest, provider, fail, type session } from "./trainerday-oauth";

type Access = Awaited<ReturnType<typeof session>>;
const optionalId = z.union([z.string(), z.int()]).nullish();
const activity = z.object({
  id: z.uuid(),
  userId: z.union([z.string().min(1), z.int().positive()]),
  startDateUTC: z.string(),
  durationMinutes: z.number().nonnegative().nullish(),
  name: z.string().nullish(),
  sportType: z.string().nullish(),
  workoutType: z.string().nullish(),
  eventId: optionalId,
  workoutId: optionalId,
  averageWatts: z.number().nullish(),
  averageBpm: z.number().nullish(),
  maximumBpm: z.number().nullish(),
  averageRpm: z.number().nullish(),
  totalDistanceMeters: z.number().nullish(),
  ftp: z.number().nullish(),
  rpe: z.number().nullish(),
});
const pageSchema = z.object({
  data: z.array(activity).max(100),
  count: z.int().nonnegative().optional(),
  pages: z.int().nonnegative().optional(),
  pageNext: z.int().nullish(),
  page: z.int().optional(),
});
const measure = (n: number | null | undefined, max: number, min = 1) =>
  n != null && n >= min && n <= max ? Math.round(n) : null;
export const cleanName = (s: string) => s.trim().toLocaleLowerCase("en-GB").replace(/\s+/g, " ");
export type Incoming = {
  sourceKey: string;
  // Provider UUID exists only while the authorized result page is in memory.
  fileRef: string;
  ftp: number | null;
  startedAt: Date;
  day: string;
  result: RideResult;
  name: string;
  eventId?: string;
  workoutId?: string;
};
export async function readRides(access: Access, since: Date, until: Date, zone: string) {
  const from = offset(since.toISOString().slice(0, 10), -1);
  const to = offset(until.toISOString().slice(0, 10), 1);
  const results = new Map<string, Incoming>();
  const visited = new Set<string>();
  let skipped = 0;
  for (let page = 1; page <= 6; page++) {
    const query = new URLSearchParams({ startDate: from, endDate: to, page: String(page), pageSize: "25" });
    const res = await provider("/api/v2/activities?" + query, { headers: access.headers });
    if (res.status === 401 || res.status === 403) fail("Renew TrainerDay ride permission in Profile.");
    if (res.status === 429) fail("TrainerDay is busy. Try again later.");
    if (!res.ok) fail("TrainerDay could not return activities. Try again later.");
    const body = pageSchema.parse(await res.json());
    for (const a of body.data) {
      if (String(a.userId) !== access.userId)
        fail("The activity account did not match. Check your connection.");
      const key = digest(a.id.toLowerCase());
      visited.add(key);
      const startedAt = new Date(z.iso.datetime({ offset: true }).parse(a.startDateUTC));
      if (startedAt < since || startedAt > until) continue;
      const kind = (a.sportType || a.workoutType || "").toLowerCase().replace(/[^a-z]/g, "");
      if (
        !/^(ride|bike|biking|cycling|cycle|virtualride|indoorride|indoorcycling|virtualcycling|indoorbike|virtualbike|bicycle|roadbike|roadcycling|indoorbiking|trainer|spinning|mountainbikeride|gravelride)$/.test(
          kind,
        )
      ) {
        if (!/^(run|running|walk|walking|swim|swimming|hike|strength|rowing|yoga)$/.test(kind)) skipped++;
        continue;
      }
      if (!a.durationMinutes || a.durationMinutes > 1440) {
        skipped++;
        continue;
      }
      const metres = measure(a.totalDistanceMeters, 1500000);
      results.set(key, {
        sourceKey: key,
        fileRef: a.id,
        ftp: measure(a.ftp, 1000),
        startedAt,
        day: localClock(zone, startedAt).date,
        eventId: a.eventId == null ? undefined : String(a.eventId),
        workoutId: a.workoutId == null ? undefined : String(a.workoutId),
        name: cleanName(a.name ?? ""),
        result: {
          durationMinutes: a.durationMinutes,
          averagePower: measure(a.averageWatts, 3000),
          averageCadence: measure(a.averageRpm, 260),
          averageHeartRate: measure(a.averageBpm, 250, 20),
          maximumHeartRate: measure(a.maximumBpm, 250, 20),
          distanceKm: metres ? metres / 1000 : null,
          reportedRpe: a.rpe && a.rpe > 0 && a.rpe <= 10 ? a.rpe : null,
        },
      });
    }
    const more =
      (body.pages != null && body.pages > page) ||
      (body.pageNext ?? 0) > page ||
      (body.count != null && body.count > visited.size) ||
      (body.pages == null && body.count == null && body.pageNext == null && body.data.length === 25);
    if (!more) return { items: [...results.values()], skipped };
    if (!body.data.length) break;
  }
  fail("TrainerDay returned an incomplete or unusually large activity list. Check again later.");
}

export function comparison(effective: unknown, result: RideResult) {
  const parsed = planSessionSchema.safeParse(effective);
  if (!parsed.success || parsed.data.modality !== "cycle") return null;
  const plannedMinutes = parsed.data.durationMinutes;
  const ride = parsed.data.prescription.ride;
  const steps = ride ? expandRide(ride) : [];
  const seconds = plannedMinutes * 60;
  const targetWatts = ride
    ? Math.round(
        (steps.reduce((s, k) => s + (k.seconds * (k.startPct + k.endPct)) / 2, 0) * ride.ftpWatts) /
          100 /
          seconds,
      )
    : null;
  const targetRpm =
    ride && steps.every((s) => s.rpm != null)
      ? Math.round(steps.reduce((s, k) => s + k.seconds * k.rpm!, 0) / seconds)
      : null;
  const deltaMinutes = Math.round((result.durationMinutes - plannedMinutes) * 100) / 100;
  return {
    plannedMinutes,
    deltaMinutes,
    targetWatts,
    targetRpm,
    observation:
      deltaMinutes < -1
        ? "Shorter than planned. Ask what changed before adjusting the next ride."
        : deltaMinutes > 1
          ? "Longer than planned. Check how the extra time felt before adding load."
          : "Close to the planned duration. Ask how the harder efforts felt.",
  };
}
