import { z } from "zod";
import type { PlanState } from "./invariants";
import { DomainError } from "./invariants";

// All offsets are relative to the step. Repetitions and step numbers start at 1.
const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u.test(s), "Expected printable text");
const count = z.int().positive();
const power = z.number().min(0).max(500);
const step = z.strictObject({
  name: label(72),
  kind: z.enum(["warmup", "effort", "recovery", "cooldown"]),
  seconds: count.max(36000),
  startPct: power,
  endPct: power.optional(),
  rpm: count.max(250).optional(),
});
const cue = z.strictObject({ pass: count, step: count, offset: z.int().nonnegative(), text: label(200) });
const group = z
  .strictObject({
    repeats: count.max(100),
    steps: z.array(step).min(1).max(200),
    cues: z.array(cue).max(400),
  })
  .superRefine((g, ctx) => {
    const seen = new Set<string>();
    g.cues.forEach((c, i) => {
      const s = g.steps[c.step - 1];
      const k = [c.pass, c.step, c.offset].join("/");
      if (!s || c.pass > g.repeats || c.offset >= s.seconds || seen.has(k))
        ctx.addIssue({
          code: "custom",
          message: "Cue must have a unique second in an existing step and pass",
          path: ["cues", i],
        });
      seen.add(k);
    });
  });
export const rideSchema = z
  .strictObject({
    ftpWatts: count.max(1000),
    groups: z.array(group).min(1).max(100),
  })
  .superRefine((r, ctx) => {
    const size = r.groups.reduce((n, g) => n + g.repeats * g.steps.length, 0);
    const notes = r.groups.reduce((n, g) => n + g.cues.length, 0);
    if (size > 400 || notes > 800 || rideSeconds(r) > 36000)
      ctx.addIssue({ code: "custom", message: "Ride exceeds supported step, cue or duration bounds" });
  });
export type Ride = z.infer<typeof rideSchema>;
export function rideSeconds(ride: { groups: { repeats: number; steps: { seconds: number }[] }[] }) {
  return ride.groups.reduce((n, g) => n + g.repeats * g.steps.reduce((s, k) => s + k.seconds, 0), 0);
}
export function expandRide(input: Ride) {
  const r = rideSchema.parse(input);
  let elapsed = 0;
  return r.groups.flatMap((g, gi) =>
    Array.from({ length: g.repeats }, (_, p) =>
      g.steps.map((s, i) => {
        const start = elapsed;
        elapsed += s.seconds;
        const notes = g.cues
          .filter((c) => c.pass === p + 1 && c.step === i + 1)
          .sort((a, b) => a.offset - b.offset)
          .map((c) => ({ timeOffset: c.offset, text: c.text }));
        return {
          ...s,
          group: gi + 1,
          pass: p + 1,
          step: i + 1,
          start,
          end: elapsed,
          endPct: s.endPct ?? s.startPct,
          notes,
        };
      }),
    ).flat(),
  );
}
export function acceptedRide(state: PlanState, key: string, version: number, providerFtp: number) {
  if (state.status !== "locked" || !state.baselineVersion || version !== state.version)
    throw new DomainError("CONFLICT", "Select the current agreed plan");
  const session = state.payload.sessions.find((s) => s.key === key);
  if (session?.modality !== "cycle" || session.alternative || !session.prescription.ride)
    throw new DomainError("VALIDATION", "Agree a structured cycling session first");
  const ride = rideSchema.parse(session.prescription.ride);
  if (providerFtp !== ride.ftpWatts)
    throw new DomainError("CONFLICT", "Confirm the FTP difference before sending", {
      prescribed: ride.ftpWatts,
      provider: providerFtp,
    });
  if (
    session.durationMinutes * 60 !== rideSeconds(ride) ||
    session.durationMinutes !== session.prescription.durationMinutes
  )
    throw new DomainError("VALIDATION", "Ride duration has changed");
  return {
    key,
    version,
    date: session.date,
    title: label(120).parse(session.title),
    intent: label(300).parse(session.intendedStimulus),
    ftpWatts: ride.ftpWatts,
    seconds: rideSeconds(ride),
    steps: expandRide(ride),
  };
}
export type AcceptedRide = ReturnType<typeof acceptedRide>;
