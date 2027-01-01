import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { everydayRecords as records, observations, reviews, workouts } from "@/db/schema";
import { localClock, offset } from "./everyday";
import type { Context } from "./everyday-service";
import { collectStamps, type Fact } from "./stamps";

// Notes belong to the day they were saved. A note is never proof of a workout.
// Project only the fields used for recognition, including the latest correction.
export async function journal(ctx: Context, scheduled: { date: string; title: string; draft: boolean }[]) {
  const { athleteId, start, now, zone } = ctx;
  const until = offset(start, 7);
  const visible = ctx.rows.every((r) => r.payload.kind !== "recognition" || r.payload.enabled);
  const [logs, training, reflections, notes] = await Promise.all([
    db()
      .selectDistinctOn([records.itemKey], {
        key: records.itemKey,
        date: records.onDate,
        saved: records.createdAt,
        kind: sql<string>`${records.payload}->>'kind'`,
        activity: sql<Fact["kind"] | null>`${records.payload}->>'activity'`,
        feedback: sql<string | null>`${records.payload}->>'feedback'`,
        complete: sql<boolean>`(${records.payload}->>'complete')::boolean`,
        measured: sql<boolean>`(${records.payload}->>'value') is not null`,
        retired: sql<boolean>`(${records.payload}->>'retired')::boolean`,
      })
      .from(records)
      .where(eq(records.athleteId, athleteId))
      .orderBy(asc(records.itemKey), desc(records.version)),
    db()
      .select({ type: workouts.modality, at: workouts.completedAt })
      .from(workouts)
      .where(and(eq(workouts.athleteId, athleteId), inArray(workouts.status, ["completed", "partial"]))),
    db().select({ at: reviews.createdAt }).from(reviews).where(eq(reviews.athleteId, athleteId)),
    db()
      .select({ id: observations.id, text: observations.text, at: observations.createdAt })
      .from(observations)
      .where(
        and(
          eq(observations.athleteId, athleteId),
          eq(observations.active, true),
          sql`${observations.createdAt} >= ${offset(start, -1)}::date and ${observations.createdAt} < ${offset(until, 1)}::date`,
        ),
      )
      .orderBy(desc(observations.createdAt), asc(observations.id)),
  ]);
  const facts: Fact[] = [];
  for (const row of logs) {
    if (row.retired) continue;
    if (row.kind === "strategy" && (row.feedback === "helped" || row.feedback === "unhelpful"))
      facts.push({ kind: "learn", date: localClock(zone, row.saved).date });
    if (!row.date) continue;
    if (row.kind === "moment" && row.activity) facts.push({ kind: row.activity, date: row.date });
    if ((row.kind === "action" && row.measured) || (["meals", "drinks"].includes(row.kind) && row.complete))
      facts.push({ kind: "record", date: row.date });
  }
  for (const { type, at } of training)
    if (at)
      facts.push({
        kind: type === "strength" || type === "run" || type === "cycle" ? type : "other",
        date: localClock(zone, at).date,
      });
  for (const { at } of reflections) facts.push({ kind: "review", date: localClock(zone, at).date });
  const weekNotes = notes
    .map((n) => ({ id: n.id, text: n.text, date: localClock(zone, n.at).date }))
    .filter((n) => n.date >= start && n.date < until);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = offset(start, i);
    return {
      date,
      scheduled: scheduled.some((s) => s.date === date),
      logged: facts.some((f) => f.date === date),
      noted: weekNotes.some((n) => n.date === date),
    };
  });
  return {
    days,
    scheduled: scheduled
      .filter((s) => s.date >= start && s.date < until)
      .sort((a, b) => a.date.localeCompare(b.date) || Number(a.draft) - Number(b.draft)),
    notes: weekNotes,
    stamps: visible ? collectStamps(facts, now.date) : null,
  };
}
export type Journal = Awaited<ReturnType<typeof journal>>;
