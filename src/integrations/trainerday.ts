import { z } from "zod";
import type { AcceptedRide } from "../domain/cycling";
import type { RideResult } from "../domain/ride-evidence";

const xml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&apos;");

// Expand the repeated efforts so each pass can carry different messages.
export function exportZwo(ride: AcceptedRide) {
  const rows = ride.steps.map((s) => {
    const ramp = s.startPct !== s.endPct;
    const tag =
      s.kind === "warmup" ? "Warmup" : s.kind === "cooldown" ? "Cooldown" : ramp ? "Ramp" : "SteadyState";
    const power =
      tag === "SteadyState"
        ? 'Power="' + s.startPct / 100 + '"'
        : 'PowerLow="' + s.startPct / 100 + '" PowerHigh="' + s.endPct / 100 + '"';
    const cadence = s.rpm == null ? "" : ' Cadence="' + s.rpm + '"';
    const notes = s.notes.map(
      (n) => '      <textevent timeoffset="' + n.timeOffset + '" message="' + xml(n.text) + '"/>',
    );
    return [
      "    <" + tag + ' Duration="' + s.seconds + '" ' + power + cadence + ">",
      ...notes,
      "    </" + tag + ">",
    ].join("\n");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<workout_file>",
    "  <author>Coach</author>",
    "  <name>" + xml(ride.title) + "</name>",
    "  <description>" + xml(ride.intent) + "</description>",
    "  <sportType>bike</sportType>",
    "  <workout>",
    ...rows,
    "  </workout>",
    "</workout_file>",
  ].join("\n");
}

const kinds = { warmup: "warm-up", effort: "active", recovery: "rest", cooldown: "cooldown" } as const;
// The public v2 schema describes min/max, not the direction of a ramp.
// Use this as a comparison candidate only. Never silently send a range as a ramp.
export function calendarCandidate(ride: AcceptedRide) {
  const uncertainty = ride.steps.flatMap((s, i) =>
    s.startPct === s.endPct ? [] : [{ step: i + 1, from: s.startPct, to: s.endPct }],
  );
  const workoutBlocks = ride.steps.map((s) => ({
    start: s.start,
    end: s.end,
    reps: 1,
    type: "segment",
    segments: [
      {
        name: s.name,
        controlMode: "erg",
        segmentType: kinds[s.kind],
        durationType: "second",
        durationValue: s.seconds,
        pressLapButton: false,
        targets: [
          {
            type: "primary",
            min: Math.min(s.startPct, s.endPct),
            max: s.startPct === s.endPct ? null : Math.max(s.startPct, s.endPct),
          },
          ...(s.rpm == null ? [] : [{ type: "cadence", min: s.rpm, max: null }]),
        ],
        notes: structuredClone(s.notes),
      },
    ],
  }));
  return {
    inline: {
      calendarDate: ride.date,
      embedWorkout: {
        title: ride.title,
        description: ride.intent,
        workoutType: "bike",
        lengthUnit: "duration",
        durationMinutes: ride.seconds / 60,
        workoutBlocks,
      },
    },
    rampChecks: uncertainty,
    preferred: uncertainty.length ? ("private-zwo" as const) : ("inline" as const),
    privateWorkout: { zwo: exportZwo(ride) },
  };
}

// Normalised readback. The caller needs independent evidence of directional endpoints,
// e.g. a decoded export. A pair of min/max fields is not such evidence.
const readback = z.object({
  date: z.iso.date(),
  title: z.string(),
  seconds: z.int().positive(),
  ftpWatts: z.number().positive(),
  steps: z
    .array(
      z.object({
        start: z.int(),
        seconds: z.int().positive(),
        mode: z.string(),
        startPct: z.number(),
        endPct: z.number(),
        rpm: z.number().nullish(),
        directionKnown: z.boolean(),
        notes: z.array(z.object({ timeOffset: z.int(), text: z.string() })).max(800),
      }),
    )
    .max(400),
});
export type Readback = z.infer<typeof readback>;
export function differences(ride: AcceptedRide, input: unknown) {
  const parsed = readback.safeParse(input);
  if (!parsed.success) return ["Incomplete calendar readback"];
  const actual = parsed.data;
  const changes: string[] = [];
  for (const k of ["date", "title", "seconds", "ftpWatts"] as const)
    if (actual[k] !== ride[k]) changes.push(k);
  if (actual.steps.length !== ride.steps.length) changes.push("Step count");
  ride.steps.forEach((want, i) => {
    const got = actual.steps[i],
      label = "Step " + (i + 1) + " · ";
    if (!got) {
      changes.push(label + "missing");
      return;
    }
    if (got.mode !== "erg") changes.push(label + "resistance mode");
    for (const k of ["start", "seconds", "startPct", "endPct", "rpm"] as const) {
      if ((got[k] ?? null) !== (want[k] ?? null))
        changes.push(label + k + " expected " + (want[k] ?? "none") + ", returned " + (got[k] ?? "none"));
    }
    if (want.startPct !== want.endPct && !got.directionKnown)
      changes.push(label + "ramp direction unverified");
    if (got.notes.length !== want.notes.length) changes.push(label + "cue count");
    want.notes.forEach((n) => {
      if (!got.notes.some((t) => t.timeOffset === n.timeOffset && t.text === n.text))
        changes.push(label + "cue at " + (want.start + n.timeOffset) + "s missing or changed");
    });
  });
  return changes;
}

// Strip unrelated fields on entry. Origin must be established by the caller, never inferred from a title.
const sensor = z.number().positive().nullish();
const providerActivity = z.object({
  id: z.uuid(),
  userId: z.int().positive(),
  name: z.string().max(200),
  workoutType: z.enum(["cycling", "bike"]),
  sportType: z.enum(["cycling", "bike"]).optional(),
  startDateUTC: z.iso.datetime(),
  durationMinutes: z
    .number()
    .min(1 / 60)
    .max(1440),
  averageWatts: z.number().nonnegative().nullish(),
  averageRpm: z.number().nonnegative().nullish(),
  averageBpm: z.number().min(0).max(250).nullish(),
  ftp: sensor,
  rpe: z.int().min(1).max(10).nullish(),
});
export function readActivity(raw: unknown, linkedUser: number): RideResult {
  const row = providerActivity.parse(raw);
  if (row.userId !== linkedUser) throw Error("Activity belongs to a different account");
  return {
    activityId: row.id,
    title: row.name,
    start: row.startDateUTC,
    seconds: Math.round(row.durationMinutes * 60),
    watts: row.averageWatts ?? null,
    rpm: row.averageRpm ?? null,
    bpm: row.averageBpm && row.averageBpm >= 20 ? row.averageBpm : null,
    ftp: row.ftp ?? null,
    rpe: row.rpe ?? null,
  };
}
