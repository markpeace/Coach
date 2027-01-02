import "server-only";
import { and, eq, desc, gte, lte, sql, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/db/client";
import {
  tdSync,
  tdRides as rides,
  cyclingStreams as streams,
  workouts,
  everydayRecords as journal,
  metricReadings as metrics,
  metricDefinitions as defs,
} from "@/db/schema";
import { localClock, offset, units } from "@/domain/everyday";
import { rideSchema } from "@/domain/cycling";
import { analyse } from "@/cycling/analysis";
import { unpack } from "@/cycling/files";
import { mean, diff, numbers, type Query } from "@/cycling/model";
import { fail, type Link } from "./trainerday-oauth";
import { backfill, grant, owner, currentStream } from "./trainerday-files";
import type { Input } from "./trainerday-ledger";

const joinWorkout = and(eq(rides.workoutId, workouts.id), eq(rides.athleteId, workouts.athleteId));
function prescription(raw: Record<string, unknown> | null) {
  const r = rideSchema.safeParse((raw?.prescription as { ride?: unknown } | undefined)?.ride);
  return r.success ? r.data : undefined;
}
const row = { r: rides, s: streams, plan: workouts.effectivePrescription, feedback: workouts.feedback };
async function trends(l: Link, zone: string, q: Query) {
  const to = q.to ?? localClock(zone).date,
    from = q.from ?? offset(to, -89);
  if (from > to || offset(from, 365) < to) fail("Use up to one year per comparison.");
  const skip = q.offset ?? 0,
    limit = Math.min(q.limit ?? 18, 32);
  const list = await db()
    .select(row)
    .from(rides)
    .innerJoin(streams, currentStream)
    .leftJoin(workouts, joinWorkout)
    .where(and(owner(l), gte(rides.day, from), lte(rides.day, to), isNotNull(streams.packed)))
    .orderBy(desc(rides.startedAt), desc(rides.id))
    .offset(skip)
    .limit(limit + 1);
  const athlete = l.athleteId;
  const start = offset(from, -1);
  const range = (col: typeof metrics.measuredAt | typeof workouts.completedAt) =>
    sql`(${col} AT TIME ZONE ${zone})::date BETWEEN ${start}::date AND ${to}::date`;
  const keys = q.metricKeys ?? ["sleep", "sleep_hours", "recovery", "readiness"];
  const [days, gym, context] = await Promise.all([
    db()
      .selectDistinctOn([journal.itemKey], { payload: journal.payload })
      .from(journal)
      .where(
        and(
          eq(journal.athleteId, athlete),
          gte(journal.onDate, start),
          lte(journal.onDate, to),
          sql`${journal.payload}->>'kind' IN ('drinks','moment')`,
        ),
      )
      .orderBy(journal.itemKey, desc(journal.version)),
    db()
      .select({ t: workouts.completedAt })
      .from(workouts)
      .where(
        and(
          eq(workouts.athleteId, athlete),
          eq(workouts.modality, "strength"),
          inArray(workouts.status, ["partial", "completed"]),
          range(workouts.completedAt),
        ),
      ),
    db()
      .select({ key: defs.key, unit: defs.unit, t: metrics.measuredAt, value: metrics.value })
      .from(metrics)
      .innerJoin(defs, and(eq(metrics.definitionId, defs.id), eq(metrics.athleteId, defs.athleteId)))
      .where(and(eq(metrics.athleteId, athlete), inArray(defs.key, keys), range(metrics.measuredAt)))
      .orderBy(desc(metrics.measuredAt))
      .limit(2000),
  ]);
  const rows = list.slice(0, limit).map(({ r, s, plan, feedback }) => {
    const prior = offset(r.day, -1),
      d = days.find(({ payload: p }) => p.kind === "drinks" && p.date === prior)?.payload;
    const drinks = d?.kind === "drinks" && d.complete ? d.items.map(units) : null;
    const priorUnits = drinks && !drinks.includes(null) ? numbers(drinks).reduce((x, y) => x + y, 0) : null;
    const strength =
      gym.some((g) => g.t && localClock(zone, g.t).date === prior) ||
      days.some(
        ({ payload: p }) =>
          p.kind === "moment" && p.activity === "strength" && !p.retired && p.date === prior,
      );
    const observed = keys
      .map((key) =>
        context.find((m) => m.key === key && m.t <= r.startedAt && +r.startedAt - +m.t <= 86400000),
      )
      .filter(Boolean)
      .map((m) => [m!.key, m!.value, m!.unit, m!.t]);
    const ride = prescription(plan),
      trace = unpack(s.packed!);
    const a = analyse(trace, ride, s.notes, q).report;
    const effort = a.efforts.filter((e) => e.usable && e.recovery === "active");
    const matched = ride
      ? ride.groups
          .flatMap((g) =>
            Array.from({ length: g.repeats }, () =>
              g.steps.map((k) => [k.kind, k.seconds, k.startPct, k.endPct ?? k.startPct, k.rpm]),
            ),
          )
          .flat()
      : null;
    return {
      rideId: r.id,
      date: r.day,
      eligible:
        a.suitableForTrend &&
        (!ride ||
          (a.targetW != null &&
            a.power.mean != null &&
            Math.abs(a.power.mean - a.targetW) <= Math.max(5, a.targetW * 0.05))),
      flags: a.flags,
      warnings: a.warnings,
      ftp: a.ftp,
      watts: a.power.mean,
      hr: a.hr.mean,
      seconds: a.timerSeconds,
      rpe: r.result.reportedRpe,
      rpeScale: trace.ratingScale,
      riderDifficulty: feedback?.difficulty ?? null,
      reported: s.notes.filter((n) => n.rating).map((n) => n.rating),
      hrAtPower: a.hrAtPower,
      powerAtHr: a.powerAtHr,
      efficiency: a.hr.mean && a.power.mean ? Math.round((1000 * a.power.mean) / a.hr.mean) / 1000 : null,
      drop60Active: mean(numbers(effort.map((v) => v.drop60))),
      recoveryW: mean(numbers(effort.map((v) => v.recoveryW))),
      repeatChange: a.compare,
      priorDayUnits: priorUnits,
      priorStrengthLogged: strength || null,
      priorMetrics: observed,
      match: matched ? JSON.stringify([ride?.ftpWatts, matched]) : null,
    };
  });
  const groups = [...new Set(rows.map((r) => r.match).filter(Boolean))];
  const comparable = groups
    .map((match, i) => {
      const a = rows.filter((r) => r.match === match && r.eligible).reverse();
      const first = a[0],
        last = a.at(-1);
      const recorded = a.filter(
        (r, i) => r.priorDayUnits != null && a.findIndex((x) => x.date === r.date) === i,
      );
      const yes = recorded.filter((r) => r.priorDayUnits! > 0),
        no = recorded.filter((r) => r.priorDayUnits === 0);
      const signal = (r: typeof first) => (q.atPower ? r.hrAtPower?.mean : r.hr);
      const y = numbers(yes.map(signal)),
        n = numbers(no.map(signal));
      return {
        group: i + 1,
        n: a.length,
        first: first?.date,
        last: last?.date,
        change:
          a.length >= 2 && last
            ? {
                hr: diff(last.hr, first.hr),
                watts: diff(last.watts, first.watts),
                efficiency: diff(last.efficiency, first.efficiency),
                drop60Active:
                  Math.abs(diff(last.recoveryW, first.recoveryW) ?? 100) <= 5
                    ? diff(last.drop60Active, first.drop60Active)
                    : null,
              }
            : null,
        priorDay: {
          recordedDrink: y.length,
          confirmedFree: n.length,
          unknown: a.filter((r) => r.priorDayUnits == null).length,
          hrDifference: y.length >= 3 && n.length >= 3 ? diff(mean(y), mean(n)) : null,
        },
        discussFtpTest:
          a.length >= 3 &&
          a
            .slice(-3)
            .every(
              (r) =>
                r.riderDifficulty === "easy" &&
                r.ftp &&
                r.watts &&
                r.watts / r.ftp >= 0.8 &&
                r.seconds >= 1200,
            ) &&
          new Set(a.slice(-3).map((r) => r.date)).size === 3,
      };
    })
    .filter((g) => g.n);
  return {
    from,
    to,
    rows: rows.map((r) => ({ ...r, match: r.match ? groups.indexOf(r.match) + 1 : null })),
    comparable,
    next: list.length > limit ? skip + limit : null,
    guide:
      "Page-local groups share effective structure, cadence targets and FTP. Compare eligible rides only and check actual workload, recovery and rating scales. At least three per exposure for descriptive differences. Prior day is not necessarily evening. Null is unknown. No causal, clinical or automatic FTP inference.",
  };
}
export async function details(l: Link, zone: string, op: Input): Promise<Record<string, unknown>> {
  const [p] = await db().select().from(tdSync).where(grant(l));
  if (!p) fail("Connect ride retrieval first.");
  if (op.action === "setRideDetail") {
    if (!op.accepted || p.detailRevision !== op.detailVersion || (op.detailEnabled == null && !op.zones))
      fail("Review and approve current detail preferences first.");
    const [v] = await db()
      .update(tdSync)
      .set({
        detailSince:
          op.detailEnabled === false
            ? null
            : op.detailEnabled
              ? (p.detailSince ?? new Date())
              : p.detailSince,
        detailZones: op.zones ?? p.detailZones,
        detailRevision: p.detailRevision + 1,
      })
      .where(and(grant(l), eq(tdSync.detailRevision, p.detailRevision)))
      .returning();
    if (!v) fail("Detail preferences changed.");
    return {
      detailEnabled: !!v.detailSince,
      detailSince: v.detailSince,
      detailVersion: v.detailRevision,
      zones: v.detailZones,
    };
  }
  const q = op.query ?? {};
  if (op.action === "rideTrends") return trends(l, zone, q);
  if (!op.rideId) fail("Select the exact ride from rideReview.");
  const [d] = await db()
    .select(row)
    .from(rides)
    .leftJoin(streams, currentStream)
    .leftJoin(workouts, joinWorkout)
    .where(and(owner(l), eq(rides.id, op.rideId)));
  if (!d) fail("Select a confirmed ride for this profile.");
  const { r, s, plan, feedback } = d;
  const version = s?.version ?? 0,
    where = and(eq(streams.rideId, r.id), eq(streams.athleteId, l.athleteId), eq(streams.version, version));
  if (op.action === "enrichRide") {
    if (s?.info && !op.refreshDetail) return { alreadySaved: true, info: s.info, detailVersion: version };
    if (!op.accepted || op.rideVersion !== r.version || op.detailVersion !== version)
      fail("Approve this saved ride and its current version first.");
    return backfill(l, zone, p, r, version);
  }
  if (op.action === "rideContext" || op.action === "forgetDetail") {
    if (!op.accepted || !s || version !== op.detailVersion || r.version !== op.rideVersion)
      fail("Review and approve current detail first.");
    if (op.action === "forgetDetail") {
      // A suppression marker prevents the next refresh from undoing the removal.
      const [done] = await db()
        .update(streams)
        .set({ packed: null, info: null, notes: [], issue: "Removed by rider", version: version + 1 })
        .where(where)
        .returning({ version: streams.version });
      if (!done) fail("Recording changed.");
      return { removed: true, detailVersion: done.version };
    }
    if (
      !op.annotations ||
      !s.info ||
      op.annotations.some((n) => n.end != null && n.end > s.info!.last + s.info!.step)
    )
      fail("Check the times against this recording.");
    const [saved] = await db()
      .update(streams)
      .set({ notes: op.annotations, version: version + 1 })
      .where(where)
      .returning({ version: streams.version });
    if (!saved) fail("Recording changed.");
    return { saved: true, detailVersion: saved.version };
  }
  const meta = {
    rideId: r.id,
    workoutId: r.workoutId,
    rideVersion: r.version,
    detailVersion: version,
    info: s?.info,
    issue: s?.issue,
    day: r.day,
  };
  if (!s?.packed) return { ...meta, available: false, summary: r.result, feedback };
  const trace = unpack(s.packed);
  const a = analyse(trace, prescription(plan), s.notes, q, p.detailZones);
  return {
    ...meta,
    available: true,
    view: q.view ?? "summary",
    ...(q.view == null || q.view === "summary" ? { summary: r.result, feedback, annotations: s.notes } : {}),
    data: a.select(),
  };
}
