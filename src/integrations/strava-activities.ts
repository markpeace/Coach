import "server-only";
import { z } from "zod";
import { localClock } from "@/domain/everyday";

// Strip all free text and location fields at the provider boundary. A new sport
// must never become an instruction (or be silently reclassified as a ride).
const sports = new Set([
  "AlpineSki",
  "BackcountrySki",
  "Badminton",
  "Basketball",
  "Canoeing",
  "Cricket",
  "Crossfit",
  "EBikeRide",
  "EMountainBikeRide",
  "Elliptical",
  "Golf",
  "GravelRide",
  "Handcycle",
  "HighIntensityIntervalTraining",
  "Hike",
  "IceSkate",
  "InlineSkate",
  "Kayaking",
  "Kitesurf",
  "MountainBikeRide",
  "NordicSki",
  "Padel",
  "Pickleball",
  "Pilates",
  "Racquetball",
  "Ride",
  "RockClimbing",
  "RollerSki",
  "Rowing",
  "Run",
  "Sail",
  "Skateboard",
  "Snowboard",
  "Snowshoe",
  "Soccer",
  "Squash",
  "StairStepper",
  "StandUpPaddling",
  "Surfing",
  "Swim",
  "TableTennis",
  "Tennis",
  "TrailRun",
  "Velomobile",
  "VirtualRide",
  "VirtualRow",
  "VirtualRun",
  "Walk",
  "WeightTraining",
  "Wheelchair",
  "Windsurf",
  "Workout",
  "Yoga",
]);
const measure = z.number().nullish();
const activity = z.object({
  id: z.int().positive(),
  athlete: z.object({ id: z.int().positive() }),
  start_date: z.iso.datetime({ offset: true }),
  sport_type: z.string().optional(),
  type: z.string().optional(),
  elapsed_time: z.int().nonnegative(),
  moving_time: z.int().nonnegative(),
  commute: z.boolean().optional(),
  manual: z.boolean().optional(),
  private: z.boolean().optional(),
  visibility: z.string().optional(),
  distance: measure,
  total_elevation_gain: measure,
  has_heartrate: z.boolean().optional(),
  average_heartrate: measure,
  max_heartrate: measure,
  average_watts: measure,
  device_watts: z.boolean().optional(),
  average_cadence: measure,
  average_speed: measure,
  max_speed: measure,
  weighted_average_watts: measure,
  max_watts: measure,
  kilojoules: measure,
  calories: measure,
  trainer: z.boolean().optional(),
  perceived_exertion: measure,
  heartrate_opt_out: z.boolean().optional(),
  display_hide_heartrate_option: z.boolean().optional(),
});
function measured(value: number | null | undefined, max: number) {
  return value != null && value > 0 && value <= max ? value : null;
}
export function activitySummary(raw: unknown, owner: number, zone: string, includePrivate = false) {
  const a = activity.parse(raw);
  if (a.athlete.id !== owner) throw Error("Unexpected activity owner");
  const isPrivate = a.private === true || a.visibility === "only_me";
  if ((isPrivate && !includePrivate) || !a.elapsed_time || a.moving_time > a.elapsed_time) return null;
  const kind = a.sport_type ?? a.type ?? "Other";
  const startedAt = new Date(a.start_date);
  const recorded = a.has_heartrate !== false && !a.heartrate_opt_out;
  const watts = measured(a.average_watts, 4000);
  return {
    providerId: a.id,
    day: localClock(zone, startedAt).date,
    startedAt,
    summary: {
      sport: sports.has(kind) ? kind : "Other",
      commute: a.commute === true,
      manual: a.manual === true,
      elapsedSeconds: a.elapsed_time,
      movingSeconds: a.moving_time,
      metres: measured(a.distance, 2000000),
      ascentMetres: measured(a.total_elevation_gain, 50000),
      meanBpm: recorded ? measured(a.average_heartrate, 250) : null,
      peakBpm: recorded ? measured(a.max_heartrate, 260) : null,
      meanWatts: watts,
      powerSource: watts === null ? null : a.device_watts === true ? "device" : "estimated or unknown",
      meanCadence: measured(a.average_cadence, 400),
      meanSpeedMps: measured(a.average_speed, 150),
      peakSpeedMps: measured(a.max_speed, 150),
      peakWatts: measured(a.max_watts, 5000),
      weightedWatts: measured(a.weighted_average_watts, 3500),
      workKj: measured(a.kilojoules, 200000),
      caloriesKcal: measured(a.calories, 100000),
      reportedEffort: measured(a.perceived_exertion, 10),
      trainer: a.trainer === true,
      onlyYou: isPrivate,
    },
  };
}
export type ActivityRow = NonNullable<ReturnType<typeof activitySummary>>;
export type ActivitySummary = ActivityRow["summary"];

// Only a complete response can replace a previous view. No partially paginated
// or mixed-account data should survive a failed read.
export async function activityWindow(
  get: (path: string) => Promise<unknown>,
  owner: number,
  zone: string,
  after: number,
  before: number,
  includePrivate = false,
) {
  const entries = new Map<number, ActivityRow>();
  for (let page = 1; page <= 6; page++) {
    const data = await get(
      `/api/v3/athlete/activities?after=${after - 1}&before=${before}&per_page=50&page=${page}`,
    );
    if (!Array.isArray(data) || data.length > 50) throw Error("Invalid activity page");
    for (const item of data) {
      const row = activitySummary(item, owner, zone, includePrivate);
      if (!row || row.startedAt.getTime() < after * 1000 || row.startedAt.getTime() >= before * 1000)
        continue;
      entries.set(row.providerId, row);
    }
    if (data.length === 0)
      return Array.from(entries.values()).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  }
  throw Error("Incomplete activity window");
}
