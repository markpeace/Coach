import { z } from "zod";
import type { AcceptedRide } from "./cycling";
export type RideResult = {
  activityId: string;
  title: string;
  start: string;
  seconds: number;
  watts: number | null;
  rpm: number | null;
  bpm: number | null;
  ftp: number | null;
  rpe: number | null;
};

// A mechanical one-second data contract, downstream of any future file decoder.
// Pauses must already be removed. Do not infer step timing from an activity average.
const series = z
  .array(
    z.object({
      activeSecond: z.int().nonnegative(),
      watts: z.number().nonnegative().nullable(),
      rpm: z.number().nonnegative().nullable(),
      bpm: z.number().min(20).max(250).nullable(),
    }),
  )
  .max(86400);
export type Sample = z.infer<typeof series>[number];
export function summarise(samples: Sample[], key: "watts" | "rpm" | "bpm") {
  let n = 0,
    sum = 0;
  for (const sample of samples) {
    const value = sample[key];
    if (value !== null) {
      sum += value;
      n++;
    }
  }
  return { mean: n === 0 ? null : Math.round(sum / n), secondsObserved: n };
}
export function compareRide(
  ride: AcceptedRide,
  result: RideResult,
  samples: Sample[],
  alignment: "active-time" | "unknown",
) {
  const seriesData = series.parse(samples);
  if (
    seriesData.some(
      (s, i) =>
        s.activeSecond >= result.seconds || (i > 0 && s.activeSecond <= seriesData[i - 1].activeSecond),
    )
  )
    throw Error("Check sensor order and coverage before matching");
  const duration =
    result.seconds < ride.seconds ? "shorter" : result.seconds > ride.seconds ? "longer" : "as_planned";
  const sameFtp = ride.ftpWatts === result.ftp;
  const details = alignment === "active-time" && seriesData.length > 0 && sameFtp;
  let next = 0;
  const steps = details
    ? ride.steps.flatMap((s, i) => {
        if (result.seconds <= s.start) return [];
        const begin = next;
        while (next < seriesData.length && seriesData[next].activeSecond < s.end) next++;
        const observed = seriesData.slice(begin, next);
        return [
          {
            index: i + 1,
            activeSeconds: Math.min(s.end, result.seconds) - s.start,
            plannedSeconds: s.seconds,
            targetStart: Math.round((ride.ftpWatts * s.startPct) / 100),
            targetEnd: Math.round((ride.ftpWatts * s.endPct) / 100),
            targetRpm: s.rpm ?? null,
            watts: summarise(observed, "watts"),
            rpm: summarise(observed, "rpm"),
            bpm: summarise(observed, "bpm"),
          },
        ];
      })
    : null;
  return {
    duration,
    plannedSeconds: ride.seconds,
    recordedSeconds: result.seconds,
    ftpMatches: sameFtp,
    watts: result.watts,
    rpm: result.rpm,
    bpm: result.bpm,
    steps,
  };
}
export type Comparison = ReturnType<typeof compareRide>;

// A narrow, explicit projection. Inputs cannot grant permission by supplying fields.
// The trusted caller must resolve the effective permissions, including consent, for each read.
type Permission = "none" | "summary" | "intervals";
export function coachingView(
  c: Comparison,
  policy: {
    source: "fictional" | "trainerday" | "strava" | "unknown";
    grant: Permission;
    consent: Permission;
    connected: boolean;
  },
) {
  if (
    !policy.connected ||
    policy.source !== "fictional" ||
    policy.grant === "none" ||
    policy.consent === "none"
  )
    return null;
  const summary = {
    plannedSeconds: c.plannedSeconds,
    recordedSeconds: c.recordedSeconds,
    meanWatts: c.watts,
    meanRpm: c.rpm,
    meanBpm: c.bpm,
    ftpMatches: c.ftpMatches,
  };
  if (!c.steps || policy.grant !== "intervals" || policy.consent !== "intervals") return summary;
  return {
    ...summary,
    intervals: c.steps.map((s) => ({
      step: s.index,
      activeSeconds: s.activeSeconds,
      plannedSeconds: s.plannedSeconds,
      startWatts: s.targetStart,
      endWatts: s.targetEnd,
      targetRpm: s.targetRpm,
      meanWatts: s.watts.mean,
      powerCoverage: s.watts.secondsObserved,
      meanRpm: s.rpm.mean,
      cadenceCoverage: s.rpm.secondsObserved,
      meanBpm: s.bpm.mean,
      heartRateCoverage: s.bpm.secondsObserved,
    })),
  };
}
