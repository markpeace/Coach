import "server-only";
import { z } from "zod";
import { calendarCandidate, differences } from "./trainerday";
import { fail, provider } from "./trainerday-oauth";
import { expandRide, type AcceptedRide } from "@/domain/cycling";

export function spin(date: string, ftpWatts: number): AcceptedRide {
  const steps = expandRide({
    ftpWatts,
    groups: [
      {
        repeats: 1,
        steps: [
          { name: "Settle in", kind: "warmup", seconds: 120, startPct: 45 },
          { name: "Find your rhythm", kind: "effort", seconds: 120, startPct: 55, rpm: 80 },
          { name: "A little lift", kind: "effort", seconds: 120, startPct: 60, rpm: 85 },
          { name: "Ease back", kind: "recovery", seconds: 120, startPct: 55, rpm: 80 },
          { name: "Spin down", kind: "cooldown", seconds: 120, startPct: 45 },
        ],
        cues: [
          { pass: 1, step: 1, offset: 20, text: "Settle in. Can you see your heart rate?" },
          { pass: 1, step: 3, offset: 15, text: "A little quicker. Keep it comfortable." },
          { pass: 1, step: 5, offset: 90, text: "Ease off. How did that feel?" },
        ],
      },
    ],
  });
  return {
    date,
    key: "preview-spin",
    version: 1,
    ftpWatts,
    seconds: 600,
    title: "Coach Preview - Easy spin",
    intent: "Ten easy minutes to check the trainer, heart rate and on-screen prompts.",
    steps,
  };
}

const id = z.union([z.string().min(1), z.number().int()]).transform(String);
const event = z.object({
  eventId: id,
  workoutId: id.nullish(),
  date: z.string(),
  title: z.string().nullish(),
  description: z.string().nullish(),
  workoutType: z.string().nullish(),
  intensityMetric: z.string().nullish(),
  intensityUnit: z.string().nullish(),
  durationMinutes: z.coerce.number().nullish(),
  workoutBlocks: z.unknown(),
});
type Entry = z.infer<typeof event>;
const blocks = z.array(
  z.object({
    start: z.number().optional(),
    end: z.number().optional(),
    reps: z.number().nullish(),
    segments: z.array(
      z.object({
        controlMode: z.string(),
        durationType: z.string(),
        durationValue: z.number(),
        segmentType: z.string().nullish(),
        pressLapButton: z.boolean().nullish(),
        targets: z.array(z.object({ type: z.string(), min: z.number(), max: z.number().nullish() })),
        notes: z.array(z.object({ timeOffset: z.number(), text: z.string() })).nullish(),
      }),
    ),
  }),
);
type Headers = { Authorization: string };
export async function calendar(headers: Headers, date: string) {
  const res = await provider("/api/v2/calendar?" + new URLSearchParams({ startDate: date, endDate: date }), {
    headers,
  });
  if (!res.ok) fail("Calendar check failed (" + res.status + "). Check permissions or retry later.");
  const list = z.array(event).safeParse(await res.json());
  if (!list.success) fail("Unexpected calendar format. Check TrainerDay before continuing.");
  return list.data.filter((e) => e.date.slice(0, 10) === date);
}
export function verify(ride: AcceptedRide, e: Entry, ftp: number | null) {
  const parsed = blocks.safeParse(e.workoutBlocks);
  if (!parsed.success) return ["Workout steps could not be verified"];
  const flags = new Set<string>();
  if (e.workoutType?.toLowerCase() !== "bike") flags.add("Bike type unverified");
  if (![e.intensityUnit, e.intensityMetric].includes("percentOfFtp")) flags.add("Check power units");
  const expected = calendarCandidate(ride).inline.embedWorkout.workoutBlocks;
  let start = 0,
    index = 0;
  const steps = parsed.data.flatMap((b) => {
    if ((b.reps ?? 1) !== 1) flags.add("Check repeats");
    if (b.start != null && b.start !== start) flags.add("Check block timing");
    const rows = b.segments.map((s) => {
      const p = s.targets.find((t) => t.type === "primary"),
        rpm = s.targets.find((t) => t.type === "cadence");
      const n = index++;
      if (s.durationType !== "second" || s.pressLapButton) flags.add("Step " + (n + 1) + " timing");
      if (s.segmentType !== expected[n]?.segments[0].segmentType) flags.add("Step " + (n + 1) + " type");
      if (rpm?.max != null && rpm.max !== rpm.min) flags.add("Step " + (n + 1) + " cadence range");
      const entry = {
        start,
        seconds: s.durationValue,
        mode: s.controlMode,
        startPct: p?.min,
        endPct: p?.max ?? p?.min,
        rpm: rpm?.min,
        directionKnown: false,
        notes: s.notes ?? [],
      };
      start += s.durationValue;
      return entry;
    });
    if (b.end != null && b.end !== start) flags.add("Check block timing");
    return rows;
  });
  if (start !== ride.seconds) flags.add("Total step time");
  return [
    ...flags,
    ...differences(ride, {
      date: e.date.slice(0, 10),
      title: e.title,
      seconds: e.durationMinutes == null ? start : e.durationMinutes * 60,
      ftpWatts: ftp,
      steps,
    }),
  ];
}
export async function createEvent(headers: Headers, ride: AcceptedRide, marker: string) {
  const { inline, rampChecks } = calendarCandidate(ride);
  if (rampChecks.length) fail("Ramps need a file export");
  inline.embedWorkout.description += " " + marker;
  const r = await provider("/api/v2/calendar/events", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ...inline, isOutdoorWorkout: false, percentOfHR: false }),
  });
  if ([400, 401, 403, 404, 422].includes(r.status)) return { rejected: r.status, eventId: null };
  const result = r.ok ? z.object({ eventId: id }).safeParse(await r.json().catch(() => null)) : null;
  return { rejected: null, eventId: result?.success ? result.data.eventId : null };
}
