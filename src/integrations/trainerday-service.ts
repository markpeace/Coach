import "server-only";
import { details } from "./ride-detail";
import { calendarAction, defaults } from "./trainerday-weeks";
import { calendarHash } from "./trainerday-week-ride";
import { permissions, rideAction } from "./trainerday-sync";
import { and, eq, ne, desc, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { athletes, plans, planVersions, workouts, tdLinks, tdDeliveries as sent } from "@/db/schema";
import { planPayloadSchema, type CoachOperation } from "@/domain/contracts";
import { acceptedRide } from "@/domain/cycling";
import { DomainError } from "@/domain/invariants";
import { localClock } from "@/domain/everyday";
import { calendarCandidate } from "./trainerday";
import {
  enabled,
  session,
  digest,
  fail,
  ticket,
  disconnect,
  linkFor,
  production,
  type Link,
} from "./trainerday-oauth";
import { calendar, createEvent, verify } from "./trainerday-calendar";

type Input = Extract<CoachOperation, { operation: "trainerDay" }>;
type Target = NonNullable<Input["target"]>;
type Access = Awaited<ReturnType<typeof session>>;
type Receipt = typeof sent.$inferSelect;
const scoped = (l: Link) => and(eq(sent.athleteId, l.athleteId), eq(sent.account, l.account));
const marker = (r: Receipt) => "[Coach " + r.receiptId.slice(0, 12) + "]";
const summary = (r: Receipt) => ({
  title: r.snapshot.title,
  date: r.snapshot.date,
  version: r.snapshot.version,
  status: r.status,
  eventId: r.eventId,
  workoutId: r.workoutId,
  issues: r.issues,
  checkedAt: r.checkedAt,
  target: {
    type: "plan",
    planId: r.sessionRef.split("/")[0],
    sessionKey: r.snapshot.key,
    version: r.snapshot.version,
  },
});

async function check(receipt: Receipt, access: Access) {
  const ride = receipt.snapshot;
  if (receipt.pendingChange || receipt.retired) fail("Check this ride through its weekly sync status.");
  if (receipt.status === "rejected") return summary(receipt);
  let issues = ["Delivery uncertain. Check TrainerDay again before making any changes."];
  let hash = receipt.calendarHash;
  let status = "uncertain",
    eventId = receipt.eventId,
    workoutId = receipt.workoutId;
  try {
    const events = await calendar(access.headers, ride.date);
    const entries = events.filter((e) =>
      eventId ? e.eventId === eventId : e.description?.includes(marker(receipt)) && e.title === ride.title,
    );
    if (entries.length === 1) {
      const e = entries[0];
      issues = verify(ride, e, access.ftp);
      if (hash && calendarHash(e) !== hash) issues.push("TrainerDay event changed");
      if (!issues.length && !hash) hash = calendarHash(e);
      if (workoutId && e.workoutId !== workoutId) issues.push("Workout identifier changed");
      eventId = e.eventId;
      workoutId = workoutId ?? e.workoutId ?? null;
      status = issues.length ? "review" : "verified";
    } else if (entries.length > 1) {
      issues = ["Several possible calendar matches. Inspect TrainerDay."];
      status = "review";
    }
  } catch {
    /* No writes are retried on ambiguous transport or readback errors. */
  }
  const [row] = await db()
    .update(sent)
    .set({ status, issues, eventId, workoutId, calendarHash: hash, checkedAt: new Date() })
    .where(
      and(
        eq(sent.receiptId, receipt.receiptId),
        isNull(sent.pendingChange),
        eq(sent.retired, false),
        eq(sent.fingerprint, receipt.fingerprint),
      ),
    )
    .returning();
  if (!row) fail("Receipt changed. Refresh this week.");
  return summary(row);
}

type Executor = Pick<ReturnType<typeof db>, "select">;
async function selectRide(executor: Executor, link: Link, target: Target, ftp: number, lock = false) {
  const { planId, sessionKey, version } = target;
  const query = executor
    .select()
    .from(plans)
    .where(and(eq(plans.id, planId), eq(plans.athleteId, link.athleteId)));
  const [plan] = await (lock ? query.for("update") : query);
  if (!plan || plan.version !== version) fail("Check the latest agreed plan before sending");
  const [current] = await executor
    .select()
    .from(planVersions)
    .where(
      and(
        eq(planVersions.planId, planId),
        eq(planVersions.athleteId, link.athleteId),
        eq(planVersions.version, version),
      ),
    );
  const [started] = await executor
    .select({ status: workouts.status })
    .from(workouts)
    .where(
      and(
        eq(workouts.planId, planId),
        eq(workouts.athleteId, link.athleteId),
        eq(workouts.sessionKey, sessionKey),
      ),
    );
  if (started && started.status !== "not_started") fail("That workout has already started or closed");
  return acceptedRide(
    { ...plan, payload: planPayloadSchema.parse(current?.payload) },
    sessionKey,
    version,
    ftp,
  );
}
async function perform(op: Input): Promise<Record<string, unknown>> {
  if (!enabled()) {
    if (op.action === "status") return { enabled: false, connected: false };
    fail("TrainerDay is disabled in this environment");
  }
  const { athleteId, action, target } = op;
  const [athlete] = await db()
    .select()
    .from(athletes)
    .where(and(eq(athletes.id, athleteId), eq(athletes.active, true)));
  if (!athlete) fail("Choose an active Coach profile");
  const today = localClock(athlete.timezone).date;
  const environment = production() ? "production" : "preview";
  const link = await linkFor(athleteId);
  if (!link) {
    if (action === "connect") return ticket(athleteId);
    if (action === "status") return { enabled: true, connected: false, today, environment };
    fail("Connect TrainerDay first");
  }
  if (action === "connect") fail("Check the current connection before changing riders");
  if (["weekStatus", "syncWeek", "setAutoWeeks", "stopWeek", "resolveCalendar"].includes(action))
    return calendarAction(link, op);
  if (
    ["setRideDetail", "enrichRide", "rideDetail", "rideTrends", "rideContext", "forgetDetail"].includes(
      action,
    )
  )
    return details(link, athlete.timezone, op);
  if (action === "connectRides") return ticket(athleteId, link.revision);
  if (["syncRides", "rideReview", "pauseRides", "resumeRides", "resolveRide"].includes(action))
    return rideAction(link, athlete.timezone, op);
  const disconnectCode = digest("disconnect/" + link.revision);
  if (action === "disconnect") {
    if (op.confirm !== disconnectCode) fail("Confirm the current connection before disconnecting");
    return disconnect(link);
  }
  if (action === "status") {
    // The retired standalone pilot receipt is retained only for recovery.
    const recent = await db()
      .select()
      .from(sent)
      .where(and(scoped(link), ne(sent.sessionRef, "test"), eq(sent.retired, false)))
      .orderBy(desc(sent.createdAt))
      .limit(8);
    const base = {
      enabled: true,
      environment,
      connected: true,
      today,
      profile: athlete.displayName,
      disconnectCode,
      rideSync: await permissions(link),
      ...(await defaults(link)),
      recent: recent.map(summary),
    };
    try {
      const a = await session(link);
      const current = { ...base, ready: true, username: a.username, ftpWatts: a.ftp };
      // Count the chosen day only on an explicit request. Keep unrelated event content out of chat.
      if (!op.calendarDate) return current;
      const entries = await calendar(a.headers, op.calendarDate);
      return { ...current, calendar: { date: op.calendarDate, eventCount: entries.length } };
    } catch (e) {
      return {
        ...base,
        ready: false,
        message:
          e instanceof DomainError ? e.message : "Could not verify TrainerDay. Check again or reconnect.",
      };
    }
  }
  if (!target) fail("Choose one ride first");
  const ref = target.planId + "/" + target.sessionKey;
  const [prior] = await db()
    .select()
    .from(sent)
    .where(and(scoped(link), eq(sent.sessionRef, ref)));
  const access = await session(link);
  if (prior) {
    if (prior.pendingChange || prior.retired) fail("Review this ride through weekly sync.");
    if (action === "check") return check(prior, access);
    if (prior.snapshot.version !== target.version)
      fail("A different version or date was already sent. Check the receipt before moving this ride.");
    if (action === "send" && op.confirm !== prior.fingerprint) fail("Reopen the current receipt");
    return { ...summary(prior), alreadyReserved: true };
  }
  if (action === "check") fail("No delivery receipt for this ride");
  if (!access.ftp) fail("Check FTP in TrainerDay before sending");
  const ride = await selectRide(db(), link, target, access.ftp);
  if (ride.date < today) fail("Choose today or a future date");
  const fingerprint = digest(JSON.stringify([link.revision, ref, ride]));
  const candidate = calendarCandidate(ride);
  if (candidate.rampChecks.length) {
    if (action !== "preview") fail("Ramp direction must be verified before direct delivery");
    return {
      status: "fileOnly",
      ride,
      zwo: candidate.privateWorkout.zwo,
      reason: "Use the file to preserve ramp direction.",
    };
  }
  if (action === "send" && op.confirm !== fingerprint)
    fail("Review this exact ride and connection before sending");
  const entries = await calendar(access.headers, ride.date);
  if (entries.some((e) => e.title === ride.title))
    fail("That calendar slot is occupied. Check TrainerDay before sending.");
  if (action === "preview")
    return {
      status: "ready",
      ride,
      confirm: fingerprint,
      otherEvents: entries.length,
      username: access.username,
      profile: athlete.displayName,
    };
  // Commit a single reservation before crossing the network boundary. A timeout must never reopen it.
  const receipt = await db().transaction(async (tx) => {
    const [active] = await tx
      .select()
      .from(tdLinks)
      .where(and(eq(tdLinks.athleteId, athleteId), eq(tdLinks.revision, link.revision)))
      .for("update");
    if (!active) fail("Connection changed. Preview again.");
    const exact = await selectRide(tx, link, target, access.ftp!, true);
    if (digest(JSON.stringify([link.revision, ref, exact])) !== fingerprint)
      fail("Plan changed. Preview again.");
    const [row] = await tx
      .insert(sent)
      .values({
        athleteId,
        account: link.account,
        sessionRef: ref,
        requestKey: digest(op.idempotencyKey),
        fingerprint,
        snapshot: ride,
        status: "pending",
      })
      .onConflictDoNothing()
      .returning();
    if (!row) fail("This delivery or request is already reserved. Check status.");
    return row;
  });
  const created = await db().transaction(async (tx) => {
    // Serialise disconnect against the one permitted outbound attempt.
    const [active] = await tx
      .select()
      .from(tdLinks)
      .where(and(eq(tdLinks.athleteId, athleteId), eq(tdLinks.revision, link.revision)))
      .for("update");
    if (!active) return { rejected: 409, eventId: null };
    return createEvent(access.headers, ride, marker(receipt)).catch(() => ({
      rejected: null,
      eventId: null,
    }));
  });
  if (created.rejected) {
    const [row] = await db()
      .update(sent)
      .set({
        status: "rejected",
        issues: ["Calendar request declined (" + created.rejected + "). No automatic retry."],
        checkedAt: new Date(),
      })
      .where(eq(sent.receiptId, receipt.receiptId))
      .returning();
    return summary(row);
  }
  if (created.eventId) {
    await db().update(sent).set({ eventId: created.eventId }).where(eq(sent.receiptId, receipt.receiptId));
    receipt.eventId = created.eventId;
  }
  return check(receipt, access);
}
export async function trainerDay(op: Input) {
  try {
    return await perform(op);
  } catch (e) {
    if (e instanceof DomainError) throw e;
    fail("Could not verify TrainerDay. Check connection and delivery status before retrying.");
  }
}
