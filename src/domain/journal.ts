import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { everydayRecords as records, observations, reviews, workouts, tdRides } from "@/db/schema";
import { localClock, offset } from "./everyday";
import type { Context } from "./everyday-service";
import type { Award, Invitation } from "./stamps";
import { matchesStep, stampsIn } from "./trail-service";

// Notes belong to the day they were saved. A note is never proof of a workout.
// Calendar marks describe the week. They never generate awards.
export async function journal(ctx: Context, scheduled: { date: string; title: string; draft: boolean }[]) {
  const { athleteId, start, zone } = ctx;
  const until = offset(start, 7);
  const designs = stampsIn(ctx.rows);
  const byId = new Map(designs.map((s) => [s.id, s]));
  const stamps: Award[] | null =
    ctx.book?.earned.flatMap(({ id, date }) => {
      const s = byId.get(id);
      if (!s) return [];
      return [{ id, date, title: s.title, inscription: s.inscription, art: s.art, series: s.series }];
    }) ?? null;
  const mode = ctx.rows.find((r) => r.payload.kind === "motivation")?.payload;
  const trails: Invitation[] = ctx.rows.flatMap(({ payload: t }) => {
    if (
      !ctx.book ||
      t.kind !== "trail" ||
      t.quiet ||
      t.status === "closed" ||
      (mode?.kind === "motivation" && mode.style === "surprises")
    )
      return [];
    const linked = designs.find((s) => matchesStep(s, t));
    // A corrected source is neither a new invitation nor a confirmed achievement.
    if (linked && ctx.book.held.includes(linked.id)) return [];
    return [
      {
        id: t.id,
        title: t.title,
        why: t.why,
        status: t.status,
        invitation: t.invitation,
        awarded: Boolean(linked),
      },
    ];
  });
  const [feedback, training, reflections, notes] = await Promise.all([
    db()
      .selectDistinctOn([records.itemKey], { saved: records.createdAt, payload: records.payload })
      .from(records)
      .where(and(eq(records.athleteId, athleteId), sql`${records.itemKey} like 'strategy:%'`))
      .orderBy(asc(records.itemKey), desc(records.version)),
    db()
      .select({ at: workouts.completedAt })
      .from(workouts)
      .where(
        and(
          eq(workouts.athleteId, athleteId),
          inArray(workouts.status, ["completed", "partial"]),
          sql`${workouts.completedAt} >= ${offset(start, -1)}::date and ${workouts.completedAt} < ${offset(until, 1)}::date`,
        ),
      ),
    db()
      .select({ at: reviews.createdAt })
      .from(reviews)
      .where(
        and(
          eq(reviews.athleteId, athleteId),
          sql`${reviews.createdAt} >= ${offset(start, -1)}::date and ${reviews.createdAt} < ${offset(until, 1)}::date`,
        ),
      ),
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
  const logged = new Set<string>();
  for (const { payload: p } of ctx.rows) {
    if (
      p.kind === "moment" ||
      (p.kind === "action" && p.value !== null) ||
      ((p.kind === "meals" || p.kind === "drinks") && p.complete)
    )
      logged.add(p.date);
  }
  for (const { saved, payload: p } of feedback)
    if (p.kind === "strategy" && !p.retired && (p.feedback === "helped" || p.feedback === "unhelpful"))
      logged.add(localClock(zone, saved).date);
  const extras=await db().select({day:tdRides.day}).from(tdRides).where(and(eq(tdRides.athleteId,athleteId),eq(tdRides.decision,"unplanned"),sql`${tdRides.day} >= ${start} and ${tdRides.day} < ${until}`));
  for(const r of extras)logged.add(r.day);
  for (const { at } of [...training, ...reflections]) if (at) logged.add(localClock(zone, at).date);
  const weekNotes = notes
    .map((n) => ({ id: n.id, text: n.text, date: localClock(zone, n.at).date }))
    .filter((n) => n.date >= start && n.date < until);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = offset(start, i);
    return {
      date,
      scheduled: scheduled.some((s) => s.date === date),
      logged: logged.has(date),
      noted: weekNotes.some((n) => n.date === date),
    };
  });
  return {
    days,
    scheduled: scheduled
      .filter((s) => s.date >= start && s.date < until)
      .sort((a, b) => a.date.localeCompare(b.date) || Number(a.draft) - Number(b.draft)),
    notes: weekNotes,
    stamps,
    trails,
  };
}
export type Journal = Awaited<ReturnType<typeof journal>>;
