import "server-only";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { athletes, plans, tdLinks, tdWeeks, tdDeliveries as sent, tdRides, workouts } from "@/db/schema";
import { sameRide, type Week, type PendingChange, type WeekRow } from "@/domain/calendar-week";
import { acceptedRide, type AcceptedRide } from "@/domain/cycling";
import { offset, localClock } from "@/domain/everyday";
import type { PlanState } from "@/domain/invariants";
import type { CoachOperation } from "@/domain/contracts";
import { digest, fail, type Link, type session } from "./trainerday-oauth";
import { calendar, createEvent, removeEvent, verify, type Entry } from "./trainerday-calendar";

type Receipt = typeof sent.$inferSelect;
type Resolution = Extract<CoachOperation, { operation: "trainerDay" }>;
type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
export type Context = {
  link: Link;
  week: Week;
  plan: PlanState & { weekStart: string };
  access: Awaited<ReturnType<typeof session>>;
  today: string;
  generation: string;
  checkedToday: boolean;
};
const marker = (r: Receipt) => "[Coach " + r.receiptId.slice(0, 12) + "]";
const identity = (ctx: Context, k: string) =>
  and(
    eq(sent.athleteId, ctx.link.athleteId),
    eq(sent.account, ctx.link.account),
    eq(sent.sessionRef, ctx.week.planId + "/" + k),
  );
const completed = (e: Entry) => !!(e.isMarkedAsCompleted || e.isCompleted || e.completed || e.activityId);
export const calendarHash = (e: Entry) => digest(JSON.stringify(e));
const matches = (e: Entry, r: Receipt) => e.eventId === r.eventId || !!e.description?.includes(marker(r));
const row = (
  r: Pick<AcceptedRide, "title" | "date" | "key">,
  status: WeekRow["status"],
  message: string,
  previousDate?: string,
): WeekRow => ({
  title: r.title,
  date: r.date,
  key: r.key,
  status,
  message,
  ...(previousDate && r.date !== previousDate ? { previousDate } : {}),
});
const owned = (r: Receipt, e: Entry) => r.eventId === e.eventId && !!e.description?.includes(marker(r));

async function lock(tx: Tx, ctx: Context, k: string) {
  const { week, link } = ctx;
  const [p] = await tx
    .select()
    .from(plans)
    .where(
      and(
        eq(plans.athleteId, link.athleteId),
        eq(plans.id, week.planId),
        eq(plans.version, week.version),
        eq(plans.status, "locked"),
      ),
    )
    .for("update");
  const [l] = await tx
    .select()
    .from(tdLinks)
    .where(
      and(
        eq(tdLinks.athleteId, link.athleteId),
        eq(tdLinks.revision, link.revision),
        eq(tdLinks.account, link.account),
      ),
    )
    .for("update");
  const [job] = await tx
    .select()
    .from(tdWeeks)
    .where(
      and(
        eq(tdWeeks.athleteId, link.athleteId),
        eq(tdWeeks.scope, week.planId),
        eq(tdWeeks.generation, ctx.generation),
        eq(tdWeeks.enabled, true),
        eq(tdWeeks.planVersion, week.version),
      ),
    )
    .for("update");
  const [a] = await tx
    .select()
    .from(athletes)
    .where(and(eq(athletes.id, link.athleteId), eq(athletes.active, true)));
  if (!a || !p || !l || !job || localClock(a.timezone).date !== ctx.today)
    fail("Week or connection changed.");
  const [begun] = await tx
    .select({ status: workouts.status })
    .from(workouts)
    .where(and(eq(workouts.athleteId, a.id), eq(workouts.planId, p.id), eq(workouts.sessionKey, k)));
  const [r] = await tx.select().from(sent).where(identity(ctx, k)).for("update");
  return { r, begun: !!begun && begun.status !== "not_started" };
}

async function protectedDay(tx: Tx, ctx: Context, days: string[]) {
  const [saved] = await tx
    .select({ id: tdRides.id })
    .from(tdRides)
    .where(
      and(
        eq(tdRides.athleteId, ctx.link.athleteId),
        eq(tdRides.account, ctx.link.account),
        ne(tdRides.decision, "ignored"),
        inArray(tdRides.day, days),
      ),
    );
  return !!saved;
}

async function readDates(ctx: Context, date: string, old?: string) {
  const dest = await calendar(ctx.access.headers, date);
  const original = old && old !== date ? await calendar(ctx.access.headers, old) : dest;
  return { dest, original };
}

// Read back both dates, even when the write response was lost. Never repeat an unknown POST.
async function confirmChange(
  ctx: Context,
  r: Receipt,
  p: PendingChange,
  returnedId?: string | null,
): Promise<WeekRow> {
  const ride = p.ride;
  const condition = and(
    identity(ctx, ride.key),
    eq(sent.receiptId, r.receiptId),
    sql`${sent.pendingChange}->>'id' = ${p.id}`,
  );
  let explanation = "Delivery uncertain. Recheck this week before taking further action.";
  try {
    const { dest, original } = await readDates(ctx, ride.date, r.snapshot.date);
    const hits = dest.filter((e) => matches(e, r) || e.eventId === returnedId);
    const oldPresent = r.snapshot.date !== ride.date && original.some((e) => matches(e, r));
    if (p.kind === "remove" && !hits.length) {
      await db()
        .update(sent)
        .set({
          status: "review",
          issues: ["Removed by agreement"],
          retired: true,
          pendingChange: null,
          checkedAt: new Date(),
        })
        .where(condition);
      return row(ride, "removed", "Removed from TrainerDay by agreement.");
    }
    const e = hits[0];
    if (
      p.kind !== "remove" &&
      hits.length === 1 &&
      !oldPresent &&
      e.description?.includes(marker(r)) &&
      (!r.eventId || r.eventId === e.eventId) &&
      (!returnedId || returnedId === e.eventId) &&
      e.eventId
    ) {
      const issues = verify(ride, e, ctx.access.ftp);
      if (e.description !== ride.intent + " " + marker(r)) issues.push("Workout description changed");
      if (issues.length) {
        await db()
          .update(sent)
          .set({
            status: "review",
            snapshot: ride,
            eventId: e.eventId,
            workoutId: e.workoutId ?? null,
            issues,
            calendarHash: calendarHash(e),
            pendingChange: null,
            checkedAt: new Date(),
          })
          .where(condition);
        return row(ride, "review", "Check delivery. " + issues.slice(0, 5).join(". "), r.snapshot.date);
      }
      const [saved] = await db()
        .update(sent)
        .set({
          status: "verified",
          snapshot: ride,
          eventId: e.eventId,
          workoutId: e.workoutId ?? null,
          issues: [],
          calendarHash: calendarHash(e),
          pendingChange: null,
          checkedAt: new Date(),
          retired: false,
          fingerprint: digest(JSON.stringify([ctx.link.revision, r.sessionRef, ride])),
        })
        .where(condition)
        .returning({ id: sent.receiptId });
      if (!saved) fail("Receipt changed.");
      return row(
        ride,
        p.kind === "create" ? "sent" : "updated",
        p.kind === "create" ? "Verified in TrainerDay." : "Updated the existing calendar event.",
        r.snapshot.date,
      );
    }
    if (hits.length || oldPresent)
      explanation = "The returned event differs from the agreed change. Review TrainerDay before retrying.";
  } catch {
    // A failed or malformed read must not clear the durable pending change.
  }
  await db()
    .update(sent)
    .set({ status: "uncertain", issues: [explanation], checkedAt: new Date() })
    .where(condition);
  return row(ride, "uncertain", explanation, r.snapshot.date);
}

type Prepared = { receipt: Receipt; change: PendingChange; before?: string };
async function prepare(
  ctx: Context,
  k: string,
  ride: AcceptedRide | undefined,
  choice?: Resolution,
): Promise<Prepared | WeekRow> {
  const { link, week, today } = ctx;
  return db().transaction(async (tx) => {
    const { r, begun } = await lock(tx, ctx, k);
    const label = ride ?? r?.snapshot;
    if (!label) fail("No matching ride.");
    if (begun || label.date < today || (r && !r.retired && r.snapshot.date < today))
      return row(label, "skipped", "Past, started or closed. Left unchanged.");
    if (r?.pendingChange) return row(label, "uncertain", "An earlier change is still being verified.");
    if (r?.retired && !ride) return row(label, "removed", "Previously removed.");
    const retry = r?.status === "rejected" && !r.eventId;
    const existing = r && !r.retired && !retry ? r : undefined;
    if (!existing && ride) {
      const conflicts = await tx
        .select({ ref: sent.sessionRef, snapshot: sent.snapshot })
        .from(sent)
        .where(
          and(
            eq(sent.athleteId, link.athleteId),
            eq(sent.account, link.account),
            eq(sent.retired, false),
            ne(sent.status, "rejected"),
            ne(sent.sessionRef, "test"),
          ),
        );
      if (
        conflicts.some(
          (c) =>
            c.ref.startsWith(week.planId + "/") &&
            c.ref !== week.planId + "/" + k &&
            !ctx.plan.payload.sessions.some((s) => s.key === c.snapshot.key && s.modality === "cycle") &&
            (c.snapshot.title === ride.title || c.snapshot.date === ride.date),
        )
      )
        return row(
          ride,
          "review",
          "A previous session may have been renamed. Resolve the old ride before adding another.",
        );
    }
    if (!existing && !ride) return row(label, "skipped", "No accepted event to remove.");
    if (existing && !existing.eventId)
      return row(label, "review", "A previous send has no verified event. Check its receipt first.");
    if (await protectedDay(tx, ctx, existing ? [existing.snapshot.date, label.date] : [label.date]))
      return row(label, "skipped", "A ride is already recorded on an affected day. Check results first.");
    const { dest, original } = await readDates(ctx, label.date, existing?.snapshot.date);
    const sameSlot = dest.some(
      (e) =>
        e.eventId !== existing?.eventId && e.title?.trim().toLowerCase() === label.title.trim().toLowerCase(),
    );
    if (ride && sameSlot)
      return row(ride, "review", "A ride with this title already exists on that date. Nothing sent.");
    let before: string | undefined;
    if (existing) {
      const hits = original.filter((e) => matches(e, existing));
      const e = hits[0];
      if (hits.length !== 1 || !owned(existing, e))
        return row(
          label,
          "review",
          "The original event was moved, removed or cannot be identified. No replacement sent.",
        );
      if (completed(e)) return row(label, "skipped", "TrainerDay reports completion. Left unchanged.");
      before = calendarHash(e);
      const drift =
        !!(existing.calendarHash && existing.calendarHash !== before) ||
        (existing.workoutId != null && existing.workoutId !== e.workoutId) ||
        verify(existing.snapshot, e, existing.snapshot.ftpWatts).length > 0 ||
        e.description !== existing.snapshot.intent + " " + marker(existing);
      if (!drift && ride && sameRide(existing.snapshot, ride)) {
        await tx
          .update(sent)
          .set({
            status: "verified",
            checkedAt: new Date(),
            calendarHash: before,
            issues: [],
            snapshot: ride,
          })
          .where(identity(ctx, k));
        return row(ride, "unchanged", "Already in sync.");
      }
      if (existing.snapshot.date === today && !ctx.checkedToday)
        return row(label, "review", "Check today’s ride results before changing the calendar.");
      if (drift || !ride) {
        const resolution = ride ? "overwrite" : "remove";
        const confirm = digest(
          JSON.stringify([
            link.revision,
            week.planId,
            week.version,
            k,
            existing.receiptId,
            before,
            resolution,
          ]),
        );
        if (!choice || choice.confirm !== confirm || choice.resolution !== resolution) {
          const message = ride
            ? "Edited in TrainerDay. Keep it there or explicitly restore the agreed Coach ride."
            : drift
              ? "This removed session also changed in TrainerDay. Confirm removal separately."
              : "No longer planned. Confirm removal from TrainerDay.";
          await tx
            .update(sent)
            .set({ status: "review", issues: [message], checkedAt: new Date() })
            .where(identity(ctx, k));
          return { ...row(label, "review", message, existing.snapshot.date), resolution, confirm };
        }
      } else if (choice) return row(label, "review", "Calendar changed. Review the week again.");
    } else if (choice) return row(label, "review", "The previous event is no longer current.");
    const change: PendingChange = {
      id: crypto.randomUUID(),
      kind: !existing ? "create" : ride ? "update" : "remove",
      ride: label,
      at: new Date().toISOString(),
    };
    const sessionRef = week.planId + "/" + k;
    const values = {
      athleteId: link.athleteId,
      account: link.account,
      sessionRef,
      requestKey: digest(change.id),
      snapshot: existing?.snapshot ?? label,
      status: "pending",
      pendingChange: change,
      issues: [],
      retired: false,
      fingerprint: digest(JSON.stringify([link.revision, sessionRef, label])),
    };
    const [receipt] = r
      ? await tx
          .update(sent)
          .set({
            ...values,
            ...(!existing
              ? { receiptId: crypto.randomUUID(), eventId: null, workoutId: null, calendarHash: null }
              : {}),
          })
          .where(identity(ctx, k))
          .returning()
      : await tx.insert(sent).values(values).onConflictDoNothing().returning();
    if (!receipt) fail("Ride already reserved.");
    return { receipt, change, before };
  });
}

async function deliver(ctx: Context, q: Prepared): Promise<WeekRow> {
  const { change: p, receipt: r } = q;
  const ride = p.ride;
  let attempted = false;
  const result = await db()
    .transaction(async (tx) => {
      const state = await lock(tx, ctx, ride.key);
      if (state.r?.pendingChange?.id !== p.id || state.begun) fail("Session changed.");
      const { dest, original } = await readDates(ctx, ride.date, r.snapshot.date);
      const hits = original.filter((e) => matches(e, r));
      if (
        (p.kind === "create" && hits.length) ||
        (p.kind !== "create" &&
          (hits.length !== 1 ||
            !owned(r, hits[0]) ||
            completed(hits[0]) ||
            calendarHash(hits[0]) !== q.before)) ||
        (p.kind !== "remove" &&
          dest.some(
            (e) =>
              e.eventId !== r.eventId && e.title?.trim().toLowerCase() === ride.title.trim().toLowerCase(),
          )) ||
        (await protectedDay(tx, ctx, [ride.date, r.snapshot.date]))
      ) {
        return { rejected: 409, eventId: null };
      }
      try {
        attempted = true;
        if (p.kind === "remove") return await removeEvent(ctx.access.headers, r.eventId!);
        return await createEvent(
          ctx.access.headers,
          ride,
          marker(r),
          p.kind === "update" ? r.eventId! : undefined,
        );
      } catch {
        return { rejected: null, eventId: null };
      }
    })
    .catch(() => ({ rejected: attempted ? null : 409, eventId: null }));
  if (result.rejected) {
    const message =
      result.rejected === 409
        ? "Calendar or completion changed. Check the week again."
        : "TrainerDay declined this ride. Retry just the outstanding changes.";
    await db()
      .update(sent)
      .set({
        status: p.kind === "create" ? "rejected" : "review",
        issues: [message],
        pendingChange: null,
        checkedAt: new Date(),
      })
      .where(and(identity(ctx, ride.key), sql`${sent.pendingChange}->>'id' = ${p.id}`));
    return row(ride, "failed", message, r.snapshot.date);
  }
  return confirmChange(ctx, r, p, result.eventId);
}

export async function syncOne(ctx: Context, k: string, choice?: Resolution): Promise<WeekRow> {
  const [r] = await db().select().from(sent).where(identity(ctx, k));
  const s = ctx.plan.payload.sessions.find((s) => s.key === k);
  if (r?.pendingChange) {
    const recovered = await confirmChange(ctx, r, r.pendingChange);
    if (recovered.status === "uncertain" || r.pendingChange.ride.version === ctx.week.version)
      return recovered;
  }
  let ride: AcceptedRide | undefined;
  if (s?.modality === "cycle") {
    if (s.date < ctx.today) return row(s, "skipped", "Past ride. Left unchanged.");
    if (s.date < ctx.plan.weekStart || s.date > offset(ctx.plan.weekStart, 6))
      return row(s, "review", "Check the ride date against this week.");
    if (s.alternative) return row(s, "skipped", "Unused alternative. Left off the calendar.");
    if (!s.prescription.ride)
      return row(
        s,
        r ? "review" : "skipped",
        r
          ? "The new ride has no steps. The previous calendar event is unchanged."
          : "No structured prescription. Build the steps in Coach first.",
      );
    if (!ctx.access.ftp || s.prescription.ride.ftpWatts !== ctx.access.ftp)
      return row(s, "review", "Check the agreed FTP against TrainerDay first.");
    ride = acceptedRide(ctx.plan, k, ctx.week.version, ctx.access.ftp);
    if (ride.steps.some((t) => t.startPct !== t.endPct))
      return row(s, "review", "Directional ramp. Use the ZWO export or agree stepped targets.");
  }
  const result = await prepare(ctx, k, ride, choice);
  return "receipt" in result ? deliver(ctx, result) : result;
}
