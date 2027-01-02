import "server-only";
import { sameRide } from "@/domain/calendar-week";
import { acceptedRide } from "@/domain/cycling";
import { and, desc, eq, gte, lte, ne, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import {
  plans,
  planVersions,
  workouts,
  tdRides as rides,
  tdDeliveries as sent,
  setActuals,
  cyclingStreams as streams,
} from "@/db/schema";
import { planPayloadSchema, type CoachOperation } from "@/domain/contracts";
import { offset } from "@/domain/everyday";
import { fail, type Link } from "./trainerday-oauth";
import { cleanName, comparison, type Incoming } from "./trainerday-results";

export type Input = Extract<CoachOperation, { operation: "trainerDay" }>;
type Target = NonNullable<Input["target"]>;
type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
type Ride = typeof rides.$inferSelect;
type Workout = typeof workouts.$inferSelect;
const scope = (l: Link) => and(eq(rides.athleteId, l.athleteId), eq(rides.account, l.account));
function recorded(r: Ride, plannedMinutes: number) {
  const { durationMinutes, ...fields } = r.result;
  return {
    actual: {
      durationMinutes,
      ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null)),
      source: { kind: "system", label: "TrainerDay ride summary" },
    },
    status: durationMinutes < plannedMinutes * 0.95 ? ("partial" as const) : ("completed" as const),
    startedAt: r.startedAt,
    // The provider supplies duration, not the elapsed time across pauses.
    completedAt: new Date(r.startedAt.getTime() + durationMinutes * 60000),
  };
}

async function candidates(ex: Pick<Tx, "select">, athleteId: string, day: string) {
  const choices = await ex
    .select({ plan: plans, payload: planVersions.payload })
    .from(plans)
    .innerJoin(
      planVersions,
      and(
        eq(planVersions.planId, plans.id),
        eq(planVersions.athleteId, plans.athleteId),
        eq(planVersions.version, plans.version),
      ),
    )
    .where(
      and(
        eq(plans.athleteId, athleteId),
        inArray(plans.status, ["locked", "completed"]),
        gte(plans.weekStart, offset(day, -13)),
        lte(plans.weekStart, offset(day, 7)),
      ),
    );
  return choices.flatMap(({ plan, payload }) =>
    planPayloadSchema
      .parse(payload)
      .sessions.filter((s) => s.modality === "cycle" && s.date >= offset(day, -7) && s.date <= offset(day, 7))
      .map((s) => ({
        date: s.date,
        title: s.title,
        target: { type: "plan" as const, planId: plan.id, version: plan.version, sessionKey: s.key },
      })),
  );
}

async function attach(tx: Tx, r: Ride, target: Target, automatic: boolean) {
  const athleteId = r.athleteId;
  const [p] = await tx
    .select()
    .from(plans)
    .where(and(eq(plans.athleteId, athleteId), eq(plans.id, target.planId)))
    .for("update");
  if (
    !p ||
    p.version !== target.version ||
    !p.baselineVersion ||
    (p.status !== "locked" && (automatic || p.status !== "completed"))
  )
    return false;
  const versions = await tx
    .select()
    .from(planVersions)
    .where(
      and(
        eq(planVersions.athleteId, athleteId),
        eq(planVersions.planId, p.id),
        inArray(planVersions.version, [p.baselineVersion, p.version]),
      ),
    );
  const get = (v: number) =>
    planPayloadSchema
      .parse(versions.find((row) => row.version === v)?.payload)
      .sessions.find((s) => s.key === target.sessionKey);
  const effective = get(p.version);
  if (
    effective?.modality !== "cycle" ||
    effective.date < offset(r.day, -7) ||
    effective.date > offset(r.day, 7) ||
    (automatic && effective.date !== r.day)
  )
    return false;
  const [existing] = await tx
    .select()
    .from(workouts)
    .where(
      and(
        eq(workouts.athleteId, athleteId),
        eq(workouts.planId, p.id),
        eq(workouts.sessionKey, target.sessionKey),
      ),
    )
    .for("update");
  let workout: Workout;
  if (existing) {
    // A rider-confirmed manual/file record remains canonical and is never replaced.
    if (automatic || existing.modality !== "cycle" || !["completed", "partial"].includes(existing.status))
      return false;
    const [already] = await tx.select().from(rides).where(eq(rides.workoutId, existing.id));
    if (already) return false;
    workout = existing;
  } else {
    if (p.status !== "locked") return false;
    const [created] = await tx
      .insert(workouts)
      .values({
        athleteId,
        planId: p.id,
        sessionKey: effective.key,
        modality: "cycle",
        originalPrescription: get(p.baselineVersion) ?? effective,
        effectivePrescription: effective,
        ...recorded(r, effective.durationMinutes),
      })
      .onConflictDoNothing()
      .returning();
    if (!created) return false;
    workout = created;
  }
  await tx
    .update(rides)
    .set({
      decision: "linked",
      workoutId: workout.id,
      managedVersion: existing ? null : workout.version,
      version: r.version + 1,
    })
    .where(eq(rides.id, r.id));
  return true;
}

async function detach(tx: Tx, r: Ride) {
  if (r.workoutId && r.managedVersion !== null) {
    const [w] = await tx
      .select()
      .from(workouts)
      .where(and(eq(workouts.athleteId, r.athleteId), eq(workouts.id, r.workoutId)))
      .for("update");
    const [sets] = await tx
      .select({ id: setActuals.id })
      .from(setActuals)
      .where(eq(setActuals.workoutId, r.workoutId))
      .limit(1);
    if (!w || w.version !== r.managedVersion || w.feedback || w.evidence?.length || sets)
      fail("This workout was edited. Check the saved record first.");
    await tx.delete(workouts).where(eq(workouts.id, w.id));
  }
}
export async function resolve(tx: Tx, l: Link, op: Input) {
  if (!op.rideId || !op.rideVersion || !op.decision) fail("Select a result and confirm a decision.");
  const [r] = await tx
    .select()
    .from(rides)
    .where(and(scope(l), eq(rides.id, op.rideId)))
    .for("update");
  if (!r || r.version !== op.rideVersion) fail("Ride changed. Refresh the results.");
  if (op.decision === "reopen") {
    await detach(tx, r);
    await tx
      .update(rides)
      .set({ decision: "review", workoutId: null, managedVersion: null, version: r.version + 1 })
      .where(eq(rides.id, r.id));
    return;
  }
  if (r.decision !== "review") fail("Reopen the ride before changing it.");
  if (op.decision === "link") {
    if (!op.target || !(await attach(tx, r, op.target, false)))
      fail("Check the selected cycling session. It may have changed or already have a result.");
  } else {
    await tx
      .update(rides)
      .set({ decision: op.decision === "ignore" ? "ignored" : "unplanned", version: r.version + 1 })
      .where(eq(rides.id, r.id));
  }
}

async function refresh(tx: Tx, r: Ride, item: Incoming) {
  const changedTime = r.startedAt.getTime() !== item.startedAt.getTime();
  if (
    !changedTime &&
    Object.keys(r.result).every(
      (k) => r.result[k as keyof Ride["result"]] === item.result[k as keyof Ride["result"]],
    )
  )
    return;
  const updated = {
    result: item.result,
    startedAt: item.startedAt,
    day: changedTime ? item.day : r.day,
    version: r.version + 1,
  };
  let managedVersion = r.managedVersion;
  if (r.decision === "linked" && r.workoutId && managedVersion !== null) {
    if (changedTime) {
      await detach(tx, r);
      await tx
        .update(rides)
        .set({ ...updated, workoutId: null, decision: "review", managedVersion: null })
        .where(eq(rides.id, r.id));
      return;
    }
    const [w] = await tx
      .select()
      .from(workouts)
      .where(and(eq(workouts.athleteId, r.athleteId), eq(workouts.id, r.workoutId)))
      .for("update");
    if (w?.version === managedVersion && !w.feedback && !w.evidence?.length) {
      managedVersion++;
      await tx
        .update(workouts)
        .set({
          ...recorded({ ...r, ...updated }, Number(w.effectivePrescription.durationMinutes)),
          version: managedVersion,
          updatedAt: new Date(),
        })
        .where(eq(workouts.id, w.id));
    } else managedVersion = null;
  }
  await tx
    .update(rides)
    .set({ ...updated, managedVersion })
    .where(eq(rides.id, r.id));
}

export async function ingest(tx: Tx, l: Link, items: Incoming[]) {
  if (!items.length) return;
  const deliveries = await tx
    .select()
    .from(sent)
    .where(
      and(
        eq(sent.athleteId, l.athleteId),
        eq(sent.account, l.account),
        eq(sent.status, "verified"),
        ne(sent.sessionRef, "test"),
      ),
    );
  for (const item of items) {
    const [r] = await tx
      .select()
      .from(rides)
      .where(and(scope(l), eq(rides.sourceKey, item.sourceKey)))
      .for("update");
    if (r) {
      await refresh(tx, r, item);
      continue;
    }
    const [created] = await tx
      .insert(rides)
      .values({
        athleteId: l.athleteId,
        account: l.account,
        sourceKey: item.sourceKey,
        day: item.day,
        startedAt: item.startedAt,
        result: item.result,
      })
      .returning();
    const matches = deliveries.filter(
      (d) =>
        d.snapshot.date === item.day &&
        (item.eventId || item.workoutId
          ? (!item.eventId || item.eventId === d.eventId) &&
            (!item.workoutId || item.workoutId === d.workoutId)
          : cleanName(d.snapshot.title) === item.name),
    );
    if (matches.length !== 1 || items.filter((x) => x.day === item.day).length !== 1) continue;
    const d = matches[0];
    const options = (await candidates(tx, l.athleteId, item.day)).filter((o) => o.date === item.day);
    if (
      options.length !== 1 ||
      options[0].target.planId + "/" + options[0].target.sessionKey !== d.sessionRef
    )
      continue;
    if (options[0].target.version !== d.snapshot.version) {
      // A revision to a different session must not break the original ride's receipt.
      const { planId, version } = options[0].target;
      const [p] = await tx
        .select()
        .from(plans)
        .where(and(eq(plans.id, planId), eq(plans.athleteId, l.athleteId), eq(plans.version, version)));
      const [v] = await tx
        .select()
        .from(planVersions)
        .where(
          and(
            eq(planVersions.planId, planId),
            eq(planVersions.version, version),
            eq(planVersions.athleteId, l.athleteId),
          ),
        );
      if (!p || !v) continue;
      try {
        const current = acceptedRide(
          { ...p, payload: planPayloadSchema.parse(v.payload) },
          d.snapshot.key,
          version,
          d.snapshot.ftpWatts,
        );
        if (!sameRide(d.snapshot, current)) continue;
      } catch {
        continue;
      }
    }
    const [other] = await tx
      .select({ id: rides.id })
      .from(rides)
      .where(and(scope(l), eq(rides.day, item.day), ne(rides.id, created.id), ne(rides.decision, "ignored")));
    if (!other) await attach(tx, created, options[0].target, true);
  }
}

const recording = { version: streams.version, info: streams.info, issue: streams.issue };
const sameStart = and(
  eq(streams.athleteId, rides.athleteId),
  eq(streams.rideId, rides.id),
  eq(streams.startAt, rides.startedAt),
);
function view(
  r: Ride,
  w: Workout | null,
  detail: Pick<typeof streams.$inferSelect, "version" | "info" | "issue"> | null,
) {
  return {
    rideId: r.id,
    rideVersion: r.version,
    date: r.day,
    decision: r.decision,
    workoutId: r.workoutId,
    source: "TrainerDay",
    summary: r.result,
    detail:
      r.decision === "linked" || r.decision === "unplanned"
        ? {
            available: !!detail?.info,
            detailVersion: detail?.version ?? 0,
            step: detail?.info?.step,
            issue: detail?.issue,
          }
        : undefined,
    session: w ? { title: w.effectivePrescription.title, manual: r.managedVersion === null } : null,
    comparison: w ? comparison(w.effectivePrescription, r.result) : null,
  };
}
export async function resultsFor(athleteId: string, from: string, to: string) {
  const rows = await db()
    .select({ r: rides, w: workouts, detail: recording })
    .from(rides)
    .leftJoin(streams, sameStart)
    .leftJoin(workouts, and(eq(rides.workoutId, workouts.id), eq(rides.athleteId, workouts.athleteId)))
    .where(
      and(
        eq(rides.athleteId, athleteId),
        inArray(rides.decision, ["linked", "unplanned"]),
        gte(rides.day, from),
        lte(rides.day, to),
      ),
    )
    .orderBy(desc(rides.startedAt))
    .limit(250);
  return rows.map(({ r, w, detail }) => view(r, w, detail));
}

export async function inbox(l: Link, day?: string, rideId?: string) {
  const list = (queue: boolean) =>
    db()
      .select({ r: rides, w: workouts, detail: recording })
      .from(rides)
      .leftJoin(streams, sameStart)
      .leftJoin(workouts, and(eq(rides.workoutId, workouts.id), eq(rides.athleteId, workouts.athleteId)))
      .where(
        and(
          scope(l),
          rideId ? eq(rides.id, rideId) : undefined,
          day ? eq(rides.day, day) : undefined,
          queue ? eq(rides.decision, "review") : ne(rides.decision, "review"),
        ),
      )
      .orderBy(queue ? rides.startedAt : desc(rides.startedAt))
      .limit(8);
  const [pending, history] = await Promise.all([list(true), list(false)]);
  const days = new Set(pending.map(({ r }) => r.day));
  const choices = new Map(
    await Promise.all([...days].map(async (d) => [d, await candidates(db(), l.athleteId, d)] as const)),
  );
  return [...pending, ...history].map(({ r, w, detail }) => ({
    ...view(r, w, detail),
    choices: r.decision === "review" ? choices.get(r.day) : undefined,
  }));
}
