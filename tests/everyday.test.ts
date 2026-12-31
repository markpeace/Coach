import { it, describe, expect } from "vitest";
import {
  type Goal,
  type Entry,
  type Of,
  entrySchema,
  units,
  due,
  localClock,
  key,
  summary,
  amountOn,
  weekOf,
} from "@/domain/everyday";
import { adaptSession } from "@/domain/adapt";
import { COACH_BEHAVIOURAL_CONTRACT as guide } from "@/mcp/coach-context";

const start = "2026-12-28",
  id = "00000000-0000-4000-8000-000000000031";
const g: Goal = {
  kind: "goal",
  id,
  why: "Personal choice",
  title: "A change",
  start,
  mode: "coach",
  style: "direct",
  measure: "units",
  target: 6,
  days: [1, 2, 3, 4, 5, 6, 7],
  period: "week",
  rule: "ceiling",
  paused: false,
};
const rows = (...entries: Entry[]) =>
  entries.map((payload) => ({ payload, itemKey: key(payload), version: 1 }));
const d = {
  name: "Example",
  source: "reported" as const,
  kind: "drink" as const,
  parts: [{ ml: 175, abv: 12 }],
  servings: 1,
  share: 1,
};
const drinks: Of<"drinks"> = { kind: "drinks", date: start, items: [d, d], complete: true };
describe("Everyday agreements", () => {
  it("sums mixed drinks and recipe shares before rounding", () => {
    expect(
      units({
        ...d,
        parts: [
          { ml: 50, abv: 40 },
          { ml: 100, abv: 12 },
        ],
        share: 1,
        servings: 4,
      }),
    ).toBeCloseTo(0.8);
    expect(summary(g, start, rows(drinks)).total).toBe(4.2);
    expect(
      summary(g, start, rows({ ...drinks, items: [d, { ...d, parts: [{ ml: 125, abv: 12 }] }] })).total,
    ).toBe(3.6);
  });
  it("does not turn missing, incomplete or uncertain days into evidence of success", () => {
    expect(summary(g, start, []).status).toBe("unknown");
    expect(summary(g, start, rows(drinks)).status).toBe("incomplete");
    expect(summary(g, start, rows({ ...drinks, items: [d, d, d], complete: false })).status).toBe("above");
    expect(
      summary(g, start, rows({ ...drinks, items: [{ ...d, parts: [], source: "estimate" }] })).total,
    ).toBeNull();
    expect(summary(g, start, rows({ ...drinks, items: [{ ...d, source: "estimate" }] })).status).toBe(
      "estimate",
    );
  });
  it("requires explicit confirmation of alcohol-free days", () => {
    const free: Goal = { ...g, measure: "free", rule: "minimum", target: 1 };
    expect(amountOn(free, start, rows({ ...drinks, complete: false, items: [] })).value).toBeNull();
    expect(summary(free, start, rows({ ...drinks, items: [] })).status).toBe("met");
    expect(amountOn(free, start, rows(drinks)).value).toBe(0);
  });
  it("separates planned meals, eaten portions, known zero and incomplete labels", () => {
    const item = {
      name: "Test",
      kind: "food" as const,
      meal: "lunch" as const,
      protein: 60,
      servings: 3,
      share: 1,
      source: "label" as const,
      planned: false,
    };
    const meals: Of<"meals"> = {
      kind: "meals",
      date: start,
      items: [item, { ...item, planned: true }],
      complete: true,
    };
    const goal: Goal = { ...g, measure: "protein", period: "day", rule: "range", target: 16, upper: 21 };
    expect(summary(goal, start, rows(meals)).days[0]).toMatchObject({ status: "within", value: 20 });
    expect(amountOn({ ...g, measure: "fibre" }, start, rows(meals)).value).toBeNull();
    expect(amountOn(goal, start, rows({ ...meals, items: [{ ...item, protein: 0 }] })).value).toBe(0);
    expect(
      amountOn(goal, start, rows({ ...meals, items: [item, { ...item, protein: undefined }] })).complete,
    ).toBe(false);
    expect(amountOn({ ...g, measure: "lunch" }, start, rows({ ...meals, items: [item, item] })).value).toBe(
      1,
    );
  });
  it("rejects unsafe direction, duplicates, invalid dates and unreachable day counts", () => {
    for (const entry of [
      { ...g, rule: "minimum" },
      { ...g, days: [1, 1] },
      { ...g, start: "2026-02-29" },
      { ...g, measure: "habit", target: 6, rule: "minimum", days: [1, 2] },
      { ...g, mode: "support" },
      { ...drinks, items: [{ ...d, servings: 0 }] },
    ])
      expect(entrySchema.safeParse(entry).success).toBe(false);
  });
  it("uses local dates through UK summer time, the new year and UTC boundaries", () => {
    expect(localClock("Europe/London", new Date("2026-07-02T23:30Z"))).toEqual({
      date: "2026-07-03",
      time: "00:30",
    });
    expect(weekOf("2027-01-01")).toBe(start);
  });
  it("respects opt-in, quiet hours, selected days, pause, log-only and dismissal", () => {
    const goal = { ...g, reminder: { at: "16:00", quietFrom: "21:00", quietTo: "08:00" } };
    const now = { date: start, time: "17:00" };
    expect(due(goal, now, [])).toBe(true);
    for (const other of [
      g,
      { ...goal, paused: true },
      { ...goal, days: [3] },
      { ...goal, mode: "log" as const },
    ])
      expect(due(other, now, [])).toBe(false);
    expect(due(goal, now, rows({ kind: "dismiss", goalId: id, date: start }))).toBe(false);
    expect(due(goal, { ...now, time: "22:00" }, [])).toBe(false);
    expect(due(goal, { ...now, time: "15:59" }, [])).toBe(false);
  });
  it("avoids carrying exercise identity, weight or stale intervals to alternatives", () => {
    const s = {
      key: "a",
      modality: "strength" as const,
      date: start,
      title: "Session",
      intendedStimulus: "Strength",
      durationMinutes: 40,
      prescription: {
        exercises: [
          {
            exerciseId: id,
            exerciseName: "Press",
            sets: [
              { reps: 6, load: 20, restSeconds: 60 },
              { reps: 6, load: 20 },
            ],
          },
        ],
      },
    };
    const v = adaptSession(s, {
      date: start,
      exerciseIndex: 0,
      replacement: "Other press",
      sets: 1,
      minutes: 25,
    });
    expect(v.modality === "strength" && v.prescription.exercises[0].sets).toEqual([
      { reps: 6, restSeconds: 60 },
    ]);
    expect(JSON.stringify(v)).not.toContain(id);
    expect(s.prescription.exercises[0].sets).toHaveLength(2);
    const ride = adaptSession(
      {
        ...s,
        modality: "cycle",
        prescription: { durationMinutes: 40, intensity: "Hard", zwiftWorkout: "Long" },
      },
      { date: start, minutes: 20 },
    );
    expect(ride.prescription).not.toHaveProperty("zwiftWorkout");
  });
  it("carries the coaching boundaries into the actual runtime", () => {
    for (const text of [
      "withdrawal",
      "emergency",
      "compensatory",
      "unhelpful",
      "untested",
      "without tracking",
      "just log it",
      "quiet hours",
      "consent",
      "explicit",
    ])
      expect(JSON.stringify(guide)).toContain(text);
  });
});
