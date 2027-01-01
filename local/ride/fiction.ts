import { planPayloadSchema } from "../../src/domain/contracts";
import { rideSchema, type AcceptedRide } from "../../src/domain/cycling";
import { summarise, type Sample } from "../../src/domain/ride-evidence";
import type { PlanState } from "../../src/domain/invariants";

export const rider = "30f45215-831a-461e-8007-b4199a0ff285";
export const secondRider = "7becff19-014c-4b59-a10d-786a017fcf54";
export const connection = { athlete: rider, account: 101, ftp: 200, zone: "Europe/London" };
export const rideKey = "canal";
export const firstDate = "2027-01-07";
export const nextDate = "2027-01-08";
const cue = (pass: number, step: number, offset: number, text: string) => ({ pass, step, offset, text });

export function route(ftpWatts = 200) {
  const notes = [
    [
      ["Let the gear come to you.", "Keep your shoulders loose.", "A small lift in ten."],
      ["Find the quicker rhythm.", "Can you soften your grip?", "A minute of work next."],
      ["Quick feet, quiet upper body.", "Settle into this effort.", "Ease off in ten."],
      ["Let the pedals turn easily.", "Check how that felt.", "The next round starts gently."],
    ],
    [
      ["Build back into the rhythm.", "Look ahead and relax your hands.", "Another small step up."],
      ["A little more speed here.", "Listen to your breathing.", "The second high point is close."],
      ["Make the first few turns smooth.", "Hold the rhythm you found.", "Easy spinning is coming."],
      ["Take the whole recovery.", "Notice your breathing now.", "One round remains."],
    ],
    [
      ["Last round. Start smoothly.", "Let your elbows soften.", "Change of pace in ten."],
      ["Find your comfortable spin.", "Where are you holding tension?", "One last quick minute."],
      ["A tidy finish is enough.", "Keep the pedals moving round.", "Last ten before recovery."],
      ["No rush here.", "Notice how you feel after that last effort.", "A gradual cool-down next."],
    ],
  ];
  return rideSchema.parse({
    ftpWatts,
    groups: [
      {
        repeats: 1,
        steps: [{ name: "Warm up", kind: "warmup", seconds: 300, startPct: 45, endPct: 62, rpm: 82 }],
        cues: [
          cue(1, 1, 15, "Settle in. There are three short changes of pace ahead."),
          cue(1, 1, 87, "Easy hands on the bars."),
          cue(1, 1, 174, "Let the resistance rise gradually."),
          cue(1, 1, 285, "First steady effort in fifteen seconds."),
        ],
      },
      {
        repeats: 3,
        steps: [
          { name: "Settle", kind: "effort", seconds: 120, startPct: 68, rpm: 84 },
          { name: "Lift", kind: "effort", seconds: 120, startPct: 72, rpm: 88 },
          { name: "Crest", kind: "effort", seconds: 60, startPct: 75, rpm: 92 },
          { name: "Recover", kind: "recovery", seconds: 120, startPct: 55, rpm: 83 },
        ],
        cues: notes.flatMap((pass, p) =>
          pass.flatMap((step, i) =>
            step.map((t, j) => cue(p + 1, i + 1, (i === 2 ? [3, 30, 50] : [4, 56, 110])[j], t)),
          ),
        ),
      },
      {
        repeats: 1,
        steps: [{ name: "Cool down", kind: "cooldown", seconds: 240, startPct: 55, endPct: 40, rpm: 80 }],
        cues: [
          cue(1, 1, 5, "Allow the effort to come down."),
          cue(1, 1, 118, "Which change felt best today?"),
          cue(1, 1, 222, "Nearly home. Save the ride when you finish."),
        ],
      },
    ],
  });
}
export function draft(ftp = 200): PlanState {
  return {
    status: "draft",
    version: 1,
    baselineVersion: null,
    payload: planPayloadSchema.parse({
      rationale: "Fictional single-ride check",
      sessions: [
        {
          key: rideKey,
          date: firstDate,
          title: "Canal Lights",
          modality: "cycle",
          durationMinutes: 30,
          intendedStimulus: "Three short lifts in cadence with a full recovery each time.",
          prescription: { intensity: "Controlled", durationMinutes: 30, ride: route(ftp) },
        },
      ],
    }),
  };
}
export type Scenario = "complete" | "short" | "no_hr" | "long" | "no_streams";
export function recording(ride: AcceptedRide, mode: Scenario = "complete", account = 101) {
  const length = ride.seconds + (mode === "short" ? -240 : mode === "long" ? 120 : 0);
  const samples: Sample[] = Array.from({ length }, (_, i) => {
    const s = ride.steps.find((v) => i < v.end) ?? ride.steps.at(-1)!;
    const f = Math.min(1, (i - s.start) / (s.seconds - 1));
    const watts = Math.round(((s.startPct + (s.endPct - s.startPct) * f) * ride.ftpWatts) / 100);
    const peak = s.name === "Crest";
    return {
      activeSecond: i,
      watts: watts + (peak ? [-2, 1, -1][s.pass - 1] : 0) + (i % 5) - 2,
      rpm: (s.rpm ?? 80) - (peak && s.pass === 3 ? 5 : 0) + (i % 3) - 1,
      bpm: mode === "no_hr" ? null : Math.round(79 + watts * 0.41 + 3 * Math.sin(i / 35)),
    };
  });
  return {
    source: "fixture" as const,
    alignment: "active-time" as const,
    raw: {
      id: "bd419ae7-0802-45f0-add6-8784a2f93401",
      userId: account,
      name: ride.title,
      workoutType: "cycling",
      sportType: "cycling",
      startDateUTC: ride.date + "T10:00:00Z",
      durationMinutes: length / 60,
      averageWatts: summarise(samples, "watts").mean,
      averageRpm: summarise(samples, "rpm").mean,
      averageBpm: summarise(samples, "bpm").mean,
      ftp: ride.ftpWatts,
      rpe: 5,
    },
    samples: mode === "no_streams" ? [] : samples,
  };
}
