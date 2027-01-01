import "server-only";
import { and, eq, like, asc, lt } from "drizzle-orm";
import { db } from "@/db/client";
import { athletes, plans, planVersions, tdLinks, tdWeeks as weeks, tdDeliveries as sent } from "@/db/schema";
import { planPayloadSchema, type CoachOperation } from "@/domain/contracts";
import type { Week, WeekRow, WeekStatus, WeekReport } from "@/domain/calendar-week";
import { localClock } from "@/domain/everyday";
import { enabled, digest, fail, linkFor, session, type Link } from "./trainerday-oauth";
import { syncOne, type Context } from "./trainerday-week-ride";
import { permissions, syncOnce } from "./trainerday-sync";

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
type Job = typeof weeks.$inferSelect;
type Op = Extract<CoachOperation, { operation: "trainerDay" }>;
const scope = (l: Link) => and(eq(weeks.athleteId, l.athleteId), eq(weeks.revision, l.revision));
const key = (l: Link, id: string) => and(scope(l), eq(weeks.scope, id));
export const weekCode = (l: Link, current: boolean) =>
  digest(JSON.stringify([l.revision, "autoWeeks", current]));
export async function defaults(l: Link) {
  const [row] = await db().select().from(weeks).where(key(l, "auto"));
  const automatic = row?.enabled ?? false;
  return { automatic, weekCode: weekCode(l, automatic) };
}
async function save(tx: Tx, l: Link, id: string, version: number, active: boolean) {
  const values = {
    revision: l.revision,
    athleteId: l.athleteId,
    scope: id,
    planVersion: version,
    enabled: active,
    generation: crypto.randomUUID(),
    pending: active && id !== "auto",
    changedAt: new Date(),
    report: null,
  };
  const [job] = await tx
    .insert(weeks)
    .values(values)
    .onConflictDoUpdate({ target: [weeks.athleteId, weeks.scope], set: values })
    .returning();
  return job;
}

// Persist intent in the same transaction as acceptance. A plan remains valid if the provider fails.
export async function acceptedWeek(
  tx: Tx,
  op: Extract<CoachOperation, { operation: "lockPlan" | "adaptPlan" }>,
  version: number,
  allow: boolean,
) {
  if (!enabled() || !allow) return;
  const [l] = await tx.select().from(tdLinks).where(eq(tdLinks.athleteId, op.athleteId)).for("update");
  if (!l) return;
  const [setting] = await tx
    .select()
    .from(weeks)
    .where(key(l, op.operation === "lockPlan" ? "auto" : op.planId));
  if (op.trainerDay === "coachOnly") {
    if (setting?.enabled && op.operation === "adaptPlan") await save(tx, l, op.planId, version, false);
    return;
  }
  if (op.trainerDay !== "syncWeek" && !setting?.enabled) return;
  return save(tx, l, op.planId, version, true);
}

async function planFor(ex: Pick<Tx, "select">, l: Link, w: Week, lock = false) {
  const q = ex
    .select()
    .from(plans)
    .where(and(eq(plans.athleteId, l.athleteId), eq(plans.id, w.planId)));
  const [p] = await (lock ? q.for("update") : q);
  if (!p || p.status !== "locked" || p.version !== w.version || !p.baselineVersion)
    fail("Choose the current locked week.");
  return p;
}
const jobKey = (job: Job) =>
  and(
    eq(weeks.athleteId, job.athleteId),
    eq(weeks.scope, job.scope),
    eq(weeks.generation, job.generation),
    eq(weeks.enabled, true),
  );
async function publish(job: Job, resolution?: Op): Promise<WeekReport> {
  const week = { planId: job.scope, version: job.planVersion },
    rows: WeekRow[] = [];
  const report: WeekReport = { ...week, rows, checkedAt: new Date().toISOString() };
  try {
    const link = await linkFor(job.athleteId);
    if (!link || link.revision !== job.revision || !enabled()) fail("Connection changed.");
    const [a] = await db()
      .select()
      .from(athletes)
      .where(and(eq(athletes.id, link.athleteId), eq(athletes.active, true)));
    if (!a) fail("Profile inactive.");
    const p = await planFor(db(), link, week);
    const [v] = await db()
      .select()
      .from(planVersions)
      .where(
        and(
          eq(planVersions.athleteId, a.id),
          eq(planVersions.planId, p.id),
          eq(planVersions.version, p.version),
        ),
      );
    const payload = planPayloadSchema.parse(v?.payload);
    const previous = await db()
      .select()
      .from(sent)
      .where(
        and(eq(sent.athleteId, a.id), eq(sent.account, link.account), like(sent.sessionRef, p.id + "/%")),
      );
    const keys = new Set([
      ...payload.sessions.filter((s) => s.modality === "cycle").map((s) => s.key),
      ...previous.filter((r) => !r.retired).map((r) => r.snapshot.key),
    ]);
    if (resolution && (!resolution.target || !keys.has(resolution.target.sessionKey)))
      fail("Unknown calendar choice.");
    if (keys.size) {
      const today = localClock(a.timezone).date;
      let current = false;
      if (previous.some((r) => r.snapshot.date === today && !r.retired)) {
        const permission = await permissions(link);
        if (permission.active) {
          await syncOnce(link, a.timezone);
          const fresh = await permissions(link);
          current = !!(
            fresh.active &&
            fresh.lastSuccess &&
            !fresh.issue &&
            !fresh.checking &&
            Date.now() - fresh.lastSuccess.getTime() < 30000
          );
        }
      }
      const access = await session(link);
      const ctx: Context = {
        link,
        week,
        access,
        today,
        plan: { ...p, payload },
        generation: job.generation,
        checkedToday: current,
      };
      for (const k of keys) {
        if (resolution && k !== resolution.target?.sessionKey) continue;
        const s =
          payload.sessions.find((s) => s.key === k) ?? previous.find((r) => r.snapshot.key === k)!.snapshot;
        try {
          rows.push(await syncOne(ctx, k, resolution));
        } catch {
          rows.push({
            key: k,
            title: s.title,
            date: s.date,
            status: "review",
            message: "Could not verify this ride. Check the latest week before retrying.",
          });
        }
      }
    }
    if (!rows.length) report.message = "No cycling sessions to send.";
    if (resolution && job.report)
      report.rows = job.report.rows.filter((r) => r.key !== resolution.target?.sessionKey).concat(rows);
  } catch {
    report.message = "Week saved in Coach. Check the connection and latest plan, then sync the week again.";
  }
  report.checkedAt = new Date().toISOString();
  const [saved] = await db()
    .update(weeks)
    .set({ pending: false, report, changedAt: new Date() })
    .where(jobKey(job))
    .returning({ id: weeks.scope });
  if (!saved) report.message = "This week or connection changed. Check the latest sync status.";
  return report;
}
export async function sendAfterAcceptance(job: Job | undefined, requested?: string) {
  if (!job)
    return requested === "syncWeek"
      ? { trainerDay: { message: "Week saved in Coach. Connect TrainerDay to send it." } }
      : {};
  try {
    return { trainerDay: await publish(job) };
  } catch {
    return { trainerDay: { message: "Week saved in Coach. Check calendar status before retrying." } };
  }
}

export async function calendarAction(l: Link, op: Op) {
  if (op.action === "setAutoWeeks") {
    const active = op.automatic;
    if (active === undefined || !op.accepted) fail("Confirm the automatic setting.");
    await db().transaction(async (tx) => {
      const [bound] = await tx
        .select()
        .from(tdLinks)
        .where(and(eq(tdLinks.athleteId, l.athleteId), eq(tdLinks.revision, l.revision)))
        .for("update");
      if (!bound) fail("Check the paired profile.");
      const [old] = await tx.select().from(weeks).where(key(l, "auto"));
      if (op.confirm !== weekCode(l, old?.enabled ?? false))
        fail("Review the current setting and paired profile.");
      await save(tx, l, "auto", 0, active);
      // Switching off also stops later adaptations of weeks already enrolled.
      if (!active)
        await tx
          .update(weeks)
          .set({ enabled: false, pending: false, generation: crypto.randomUUID() })
          .where(scope(l));
    });
    return defaults(l);
  }
  const w = op.week;
  if (!w) fail("Choose a week and the current version.");
  if (op.action === "weekStatus") {
    await planFor(db(), l, w);
    const [row] = await db().select().from(weeks).where(key(l, w.planId));
    const status: WeekStatus = {
      tracking: !!row?.enabled,
      automatic: (await defaults(l)).automatic,
      pending: !!row?.pending,
      report: row?.planVersion === w.version ? row.report : null,
    };
    return status;
  }
  if (!op.accepted) fail("Confirm this week first.");
  const resolving = op.action === "resolveCalendar";
  if (
    resolving &&
    (!op.resolution || !op.confirm || op.target?.planId !== w.planId || op.target.version !== w.version)
  )
    fail("Review the current calendar choice first.");
  const job = await db().transaction(async (tx) => {
    await planFor(tx, l, w, true);
    const [bound] = await tx
      .select()
      .from(tdLinks)
      .where(and(eq(tdLinks.athleteId, l.athleteId), eq(tdLinks.revision, l.revision)))
      .for("update");
    if (!bound) fail("Check the current pairing.");
    const [old] = await tx.select().from(weeks).where(key(l, w.planId));
    if (
      old?.pending &&
      old.planVersion === w.version &&
      op.action !== "stopWeek" &&
      Date.now() - old.changedAt.getTime() < 120000
    )
      fail("Already syncing this week. Check its status in a moment.");
    if (resolving) {
      const row = old?.report?.rows.find((r) => r.key === op.target?.sessionKey);
      if (
        !old?.enabled ||
        old.planVersion !== w.version ||
        row?.confirm !== op.confirm ||
        row?.resolution !== op.resolution
      )
        fail("Review the latest calendar conflict.");
    }
    const saved = await save(tx, l, w.planId, w.version, op.action !== "stopWeek");
    return resolving ? { ...saved, report: old.report } : saved;
  });
  if (!job.enabled) return { tracking: false };
  return { tracking: true, report: await publish(job, resolving ? op : undefined) };
}

// Resume an interrupted job only. Completed, failed and ambiguous results wait for rider review.
export async function recoverInterrupted() {
  const jobs = await db()
    .select({ job: weeks })
    .from(weeks)
    .innerJoin(tdLinks, and(eq(tdLinks.athleteId, weeks.athleteId), eq(tdLinks.revision, weeks.revision)))
    .innerJoin(athletes, eq(athletes.id, weeks.athleteId))
    .where(
      and(
        eq(athletes.active, true),
        eq(weeks.enabled, true),
        eq(weeks.pending, true),
        lt(weeks.changedAt, new Date(Date.now() - 300000)),
      ),
    )
    .orderBy(asc(weeks.changedAt))
    .limit(2);
  for (const { job } of jobs) await publish(job);
  return jobs.length;
}
