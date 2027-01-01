import { z } from "zod";
import { motivation, stamp, trail } from "./stamps";

const text = (n = 240) => z.string().trim().min(1).max(n);
const amount = z.number().nonnegative().max(100000);
const day = z.iso.date();
const id = z.uuid();
const clock = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
export const nutrients = {
  protein: "Protein",
  fibre: "Fibre",
  carbs: "Carbohydrate",
  fat: "Fat",
  energy: "Energy",
} as const;
export const measures = {
  units: "Alcohol · UK units",
  free: "Alcohol-free days",
  lunch: "Lunch days",
  ...nutrients,
  habit: "Days with an action",
  quantity: "Custom amount",
  reflection: "Coaching without tracking",
};
export type Measure = keyof typeof measures;
export const schedule = z.strictObject({ at: clock, quietFrom: clock, quietTo: clock });
const goal = z.strictObject({
  kind: z.literal("goal"),
  focus: z.enum(["drinks", "meals", "action"]).optional(),
  id,
  title: text(100),
  why: text(350),
  measure: z.enum(Object.keys(measures) as [Measure, ...Measure[]]),
  rule: z.enum(["minimum", "ceiling", "range", "reflect"]),
  period: z.enum(["week", "day"]),
  target: amount.optional(),
  upper: amount.optional(),
  unit: text(20).optional(),
  start: day,
  days: z.array(z.int().min(1).max(7)).min(1).max(7),
  mode: z.enum(["coach", "log", "support"]),
  style: z.enum(["curious", "direct", "practical"]),
  paused: z.boolean(),
  reminder: schedule.optional(),
  end: day.optional(),
});
const source = z.enum(["reported", "label", "estimate"]);
const portion = {
  name: text(100),
  servings: z.number().positive().max(1000),
  share: z.number().positive().max(1000),
  source,
};
const drink = z.strictObject({
  kind: z.literal("drink"),
  ...portion,
  parts: z
    .array(
      z.strictObject({
        ml: z.number().positive().max(50000),
        abv: z.number().positive().max(100),
        name: text(60).optional(),
      }),
    )
    .max(25),
});
const food = z.strictObject({
  kind: z.literal("food"),
  ...portion,
  meal: z.enum(["breakfast", "lunch", "dinner", "snack"]),
  planned: z.boolean(),
  protein: amount.optional(),
  fibre: amount.optional(),
  carbs: amount.optional(),
  fat: amount.optional(),
  energy: amount.optional(),
});
const diary = { date: day, note: text(350).optional() };
export const entrySchema = z
  .discriminatedUnion("kind", [
    goal,
    motivation,
    trail,
    stamp,
    z.strictObject({ kind: z.literal("recognition"), enabled: z.boolean() }),
    z.strictObject({
      kind: z.literal("moment"), id, ...diary,
      activity: z.enum(["strength","cycle","run","walk","other","rest","win"]),
      minutes: z.int().positive().max(1440).optional(),
      retired: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("drinks"),
      ...diary,
      items: z.array(drink).max(60),
      complete: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("meals"),
      ...diary,
      items: z.array(food).max(80),
      complete: z.boolean(),
    }),
    z.strictObject({ kind: z.literal("action"), ...diary, goalId: id, value: amount.nullable() }),
    z.strictObject({
      kind: z.literal("favourite"),
      id,
      item: z.discriminatedUnion("kind", [drink, food]),
      retired: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("strategy"),
      id,
      goalId: id,
      cue: text(),
      action: text(400),
      fallback: text().optional(),
      review: day,
      feedback: z.enum(["pending", "helped", "unhelpful", "untested"]),
      comment: text(350).optional(),
      retired: z.boolean(),
    }),
    z.strictObject({ kind: z.literal("dismiss"), date: day, goalId: id }),
  ])
  .superRefine((v, c) => {
    function problem(message: string) {
      c.addIssue({ code: "custom", message });
    }
    if (v.kind === "moment") {
      if (["rest", "win"].includes(v.activity) && v.minutes !== undefined) problem("Only activities have a duration");
      if (["win","other"].includes(v.activity) && !v.note) problem("Add a few words about what happened");
    }
    if (v.kind === "goal") {
      if (v.mode === "log" && v.reminder) problem("Quiet logging cannot include a check-in");
      if (v.mode !== "support" && v.focus)
        problem("A separate topic applies only to coaching without tracking");
      if (v.reminder && v.reminder.quietFrom === v.reminder.quietTo)
        problem("Choose different start and end times for quiet hours");
      const count = ["habit", "free", "lunch"].includes(v.measure);
      if (new Set(v.days).size !== v.days.length) problem("Choose distinct days");
      if (v.end && v.end < v.start) problem("End date precedes start");
      if (v.mode === "support" || v.measure === "reflection" || v.rule === "reflect") {
        if (
          v.mode !== "support" ||
          v.measure !== "reflection" ||
          v.rule !== "reflect" ||
          v.target !== undefined ||
          v.upper !== undefined
        )
          problem("Support without tracking needs no numeric target");
        return;
      }
      if (v.target === undefined) problem("Add a target");
      if (v.rule === "range" && (v.upper === undefined || v.upper <= (v.target ?? 0)))
        problem("Enter an upper bound above the minimum");
      if (v.rule !== "range" && v.upper !== undefined) problem("Only a range needs an upper bound");
      if (v.measure === "units" && v.rule !== "ceiling") problem("Alcohol units can only be a ceiling");
      if (v.measure === "quantity" && !v.unit) problem("Name the unit");
      if (
        count &&
        (v.rule !== "minimum" ||
          v.period !== "week" ||
          !Number.isInteger(v.target) ||
          !v.target ||
          v.target > v.days.length)
      )
        problem("Choose a reachable number of distinct days");
    }
    if (v.kind === "drinks" || v.kind === "meals" || v.kind === "favourite") {
      for (const item of v.kind === "favourite" ? [v.item] : v.items) {
        if (item.kind === "drink" && !item.parts.length && item.source !== "estimate")
          problem("Mark a drink of unknown size as an estimate");
      }
    }
  });
export type Entry = z.infer<typeof entrySchema>;
export type Of<K extends Entry["kind"]> = Extract<Entry, { kind: K }>;
export type Goal = Of<"goal">;
export type Portion = Of<"favourite">["item"];
export type RecordView = { itemKey: string; version: number; payload: Entry };
export const group = (m: Measure) =>
  m === "free" || m === "units" ? "drinks" : m === "lunch" || m in nutrients ? "meals" : "action";
export function key(v: Entry) {
  switch (v.kind) {
    case "motivation": return "motivation";
    case "recognition": return "recognition";
    case "drinks":
    case "meals":
      return v.kind + ":" + v.date;
    case "action":
    case "dismiss":
      return [v.kind, v.goalId, v.date].join(":");
    default:
      return v.kind + ":" + v.id;
  }
}
export function localClock(zone: string, now = new Date()) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return localClock("UTC", now);
  }
  const obj = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return { date: [obj.year, obj.month, obj.day].join("-"), time: obj.hour + ":" + obj.minute };
}
export function offset(date: string, n: number) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const weekday = (date: string) => new Date(date + "T12:00:00Z").getUTCDay() || 7;
export const weekOf = (date: string) => offset(date, 1 - weekday(date));
export function active(g: Goal, date: string) {
  return !g.paused && date >= g.start && (!g.end || date <= g.end) && g.days.includes(weekday(date));
}
export function due(g: Goal, now: ReturnType<typeof localClock>, rows: RecordView[]) {
  const r = g.reminder;
  if (!r || !active(g, now.date) || g.mode === "log" || now.time < r.at) return false;
  const quiet =
    r.quietFrom < r.quietTo
      ? now.time >= r.quietFrom && now.time < r.quietTo
      : r.quietFrom > r.quietTo && (now.time >= r.quietFrom || now.time < r.quietTo);
  return !quiet && !rows.some((row) => row.itemKey === "dismiss:" + g.id + ":" + now.date);
}
export const rounded = (n: number) => Math.round(n * 1e6) / 1e6;
export function units(d: Of<"drinks">["items"][number]) {
  return d.parts.length
    ? (d.parts.reduce((t, v) => t + (v.abv * v.ml) / 1000, 0) * d.share) / d.servings
    : null;
}
export type Daily = { date: string; value: number | null; complete: boolean; estimated: boolean };
export function amountOn(g: Goal, date: string, rows: RecordView[]): Daily {
  const missing = { date, value: null, complete: false, estimated: false };
  const m = g.measure;
  if (g.mode === "support") return missing;
  const k = group(m);
  const entry = rows.find((r) => r.itemKey === (k === "action" ? "action:" + g.id : k) + ":" + date)?.payload;
  if (entry?.kind === "action") return { ...missing, value: entry.value, complete: entry.value !== null };
  if (entry?.kind === "drinks") {
    if (m === "free")
      return {
        ...missing,
        value: entry.items.length ? 0 : entry.complete ? 1 : null,
        complete: entry.complete || !!entry.items.length,
      };
    const values = entry.items.map(units);
    return {
      date,
      value:
        values.some((v) => v !== null) || (!values.length && entry.complete)
          ? rounded(values.reduce<number>((a, b) => a + (b ?? 0), 0))
          : null,
      complete: entry.complete && !values.includes(null),
      estimated: entry.items.some((v) => v.source === "estimate"),
    };
  }
  if (entry?.kind === "meals") {
    const items = entry.items.filter((v) => !v.planned);
    if (m === "lunch") {
      const had = items.some((v) => v.meal === "lunch");
      return { ...missing, value: had ? 1 : entry.complete ? 0 : null, complete: had || entry.complete };
    }
    const field = m as keyof typeof nutrients;
    const values = items.map((v) => (v[field] === undefined ? null : (v[field] * v.share) / v.servings));
    return {
      date,
      value: values.some((v) => v !== null)
        ? rounded(values.reduce<number>((a, b) => a + (b ?? 0), 0))
        : null,
      complete: entry.complete && values.length > 0 && !values.includes(null),
      estimated: items.some((v) => v.source === "estimate"),
    };
  }
  return missing;
}
function verdict(g: Goal, value: number | null, complete: boolean, estimated: boolean) {
  if (value === null) return "unknown";
  if (estimated) return "estimate";
  if (g.rule === "minimum" && value >= g.target!) return "met";
  if ((g.rule === "ceiling" && value > g.target!) || (g.rule === "range" && value > g.upper!)) return "above";
  if (!complete) return "incomplete";
  if (g.rule !== "ceiling" && value < g.target!) return "below";
  return g.rule === "minimum" ? "met" : "within";
}
export function summary(g: Goal, start: string, rows: RecordView[]) {
  const days = Array.from({ length: 7 }, (_, i) => offset(start, i))
    .filter((d) => active(g, d))
    .map((date) => {
      const fact = amountOn(g, date, rows);
      return {
        ...fact,
        status: g.period === "day" ? verdict(g, fact.value, fact.complete, fact.estimated) : null,
      };
    });
  const known = days.filter((d) => d.value !== null);
  const total = known.length ? rounded(known.reduce((n, d) => n + (d.value ?? 0), 0)) : null;
  const confirmed = days.filter((d) => d.complete).length;
  const estimated = days.some((d) => d.estimated);
  const status =
    g.period === "week"
      ? verdict(g, total, confirmed === days.length && days.length === g.days.length, estimated)
      : "daily";
  return { id: g.id, title: g.title, agreement: describeGoal(g), days, total, confirmed, estimated, status };
}
export function describeGoal(g: Goal) {
  if (g.mode === "support") return "Support without tracking";
  const unit =
    g.measure === "units"
      ? "UK units"
      : g.measure === "energy"
        ? "kcal"
        : g.measure in nutrients
          ? "g"
          : g.measure === "quantity"
            ? g.unit
            : "days";
  return (
    (g.rule === "minimum" ? "At least " : g.rule === "ceiling" ? "At most " : "") +
    g.target +
    (g.rule === "range" ? " to " + g.upper : "") +
    " " +
    unit +
    (g.period === "day" ? " per day" : " per week")
  );
}
