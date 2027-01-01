import { offset } from "./everyday";

export const activities = {
  strength: "Strength",
  cycle: "Ride",
  run: "Run",
  walk: "Walk",
  other: "Other activity",
  rest: "Rest",
  win: "Small win",
} as const;

export const catalogue = {
  move: ["First steps", "Log movement or finish all or part of a workout."],
  win: ["Small victory", "Write down something that felt like progress to you."],
  pause: ["Breathing room", "Choose rest and record it in your journal."],
  mix: ["New terrain", "Record two different kinds of movement."],
  learn: ["Field test", "Tell Coach whether a strategy helped. Either answer counts."],
  review: ["Looking back", "Save a review of your week."],
  record: ["Taking stock", "Finish a diary day or log a habit, whatever the outcome."],
  return: ["Welcome back", "Record movement after a week or more between entries."],
  rhythm: [
    "In rhythm",
    "Mark three different days in a month with a log, review or activity. The days can be apart.",
  ],
} as const;
export type StampId = keyof typeof catalogue;
export type Award = { id: StampId; date: string; reason: string };
export type Fact = { date: string; kind: keyof typeof activities | "review" | "learn" | "record" };

// Rebuild from the current accepted facts, never from text, quantity, targets or page views.
// The chronological pass keeps the first award date and one returning design per month.
export function collectStamps(input: Fact[], today: string): Award[] {
  const facts = input
    .filter((f) => f.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  const earned = new Map<string, Award>();
  const movement = new Set<keyof typeof activities>();
  let previous = "";
  let activeMonth = "";
  const days = new Set<string>();
  for (const { date, kind } of facts) {
    const month = date.slice(0, 7);
    const award = (id: StampId, reason: string) => {
      const key = id === "rhythm" ? id + month : id;
      if (!earned.has(key)) earned.set(key, { id, date, reason });
    };
    if (kind === "review") award("review", "You made time to look back on your week.");
    else if (kind === "learn")
      award("learn", "You told Coach how a strategy worked out. That helps shape your next suggestion.");
    else if (kind === "record")
      award("record", "You recorded what happened. The result itself makes no difference here.");
    else if (kind === "rest") award("pause", "You made a deliberate choice to rest.");
    else if (kind === "win") award("win", "You picked out a moment that mattered to you.");
    else {
      award("move", "First activity in your log · " + activities[kind] + ".");
      if (previous && date >= offset(previous, 7))
        award("return", "You logged movement again after a gap between entries.");
      previous = date;
      movement.add(kind);
      if (movement.size === 2)
        award(
          "mix",
          "You made room for variety · " +
            Array.from(movement)
              .map((k) => activities[k].toLowerCase())
              .join(" and ") +
            ".",
        );
    }
    if (activeMonth !== month) {
      days.clear();
      activeMonth = month;
    }
    days.add(date);
    if (days.size >= 3) award("rhythm", "You checked in on three different days this month.");
  }
  return Array.from(earned.values()).reverse();
}
