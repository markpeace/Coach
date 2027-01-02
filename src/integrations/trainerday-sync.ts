import "server-only";
import { and, eq, isNull, lt, or, asc } from "drizzle-orm";
import { db } from "@/db/client";
import { athletes, tdLinks, tdSync as sync } from "@/db/schema";
import { DomainError } from "@/domain/invariants";
import { fail, session, type Link } from "./trainerday-oauth";
import { inbox, ingest, resolve, type Input } from "./trainerday-ledger";
import { autoCollect } from "./trainerday-files";
import { readRides } from "./trainerday-results";

const scope = (l: Link) => and(eq(sync.athleteId, l.athleteId), eq(sync.revision, l.revision));
const day = 86400000;
export async function permissions(l: Link) {
  const [s] = await db().select().from(sync).where(scope(l));
  return s
    ? {
        enabled: true,
        detailEnabled: !!s.detailSince,
        detailSince: s.detailSince,
        detailVersion: s.detailRevision,
        zones: s.detailZones,
        active: s.active,
        since: s.since,
        lastSuccess: s.checkedAt,
        lastAttempt: s.attemptedAt,
        checking: !!s.lease && !!s.attemptedAt && Date.now() - s.attemptedAt.getTime() < 120000,
        issue: s.issue,
      }
    : { enabled: false, active: false };
}
export async function syncOnce(l: Link, zone: string, automatic = false) {
  const now = new Date(),
    lease = crypto.randomUUID();
  const [claim] = await db()
    .update(sync)
    .set({ lease, attemptedAt: now })
    .where(
      and(
        scope(l),
        eq(sync.active, true),
        or(isNull(sync.lease), lt(sync.attemptedAt, new Date(+now - 120000))),
        or(isNull(sync.attemptedAt), lt(sync.attemptedAt, new Date(+now - (automatic ? 180000 : 10000)))),
      ),
    )
    .returning();
  if (!claim) return "unchanged";
  const owned = and(scope(l), eq(sync.lease, lease), eq(sync.active, true));
  try {
    const access = await session(l);
    const start = new Date(Math.max(+claim.since, +(claim.checkedAt ?? claim.since) - 7 * day));
    const until = new Date(Math.min(+now, +start + 15 * day));
    const { items, skipped } = await readRides(access, start, until, zone);
    const state = await db().transaction(async (tx) => {
      const [rider] = await tx
        .select()
        .from(athletes)
        .where(and(eq(athletes.id, l.athleteId), eq(athletes.active, true)))
        .for("update");
      if (!rider || rider.timezone !== zone) fail("Profile changed. Check again.");
      const [kept] = await tx.select().from(sync).where(owned).for("update");
      if (!kept) return "cancelled";
      await ingest(tx, l, items);
      const issue = skipped
        ? "Some activities had no usable cycling category or duration. Check TrainerDay."
        : until < now
          ? "Catching up on older rides. Refresh again for newer results."
          : null;
      await tx.update(sync).set({ checkedAt: until, lease: null, issue }).where(owned);
      return issue ? "incomplete" : "checked";
    });
    if (state !== "cancelled" && claim.detailSince) {
      // The summary is committed independently, even when file download fails.
      try {
        await autoCollect(l, claim, items, access);
      } catch {
        return "incomplete";
      }
    }
    return state;
  } catch (e) {
    const issue =
      e instanceof DomainError
        ? e.message
        : "Ride check interrupted. Previous results are unchanged. Try again later.";
    await db().update(sync).set({ lease: null, issue }).where(owned);
    return "failed";
  }
}

export async function rideAction(l: Link, zone: string, op: Input) {
  if (op.action === "pauseRides" || op.action === "resumeRides") {
    const active = op.action === "resumeRides";
    const [s] = await db()
      .update(sync)
      .set({
        active,
        lease: null,
        attemptedAt: null,
        ...(active ? { since: new Date(), checkedAt: null, issue: null } : {}),
      })
      .where(and(scope(l), eq(sync.active, !active)))
      .returning();
    if (!s && !(await permissions(l)).enabled) fail("Allow access to completed rides first.");
  }
  if (op.action === "resolveRide")
    await db().transaction(async (tx) => {
      const [valid] = await tx
        .select()
        .from(tdLinks)
        .where(and(eq(tdLinks.athleteId, l.athleteId), eq(tdLinks.revision, l.revision)))
        .for("update");
      if (!valid) fail("Connection changed.");
      await resolve(tx, l, op);
    });
  const refresh = op.action === "syncRides" ? await syncOnce(l, zone) : undefined;
  return {
    refresh,
    rideSync: await permissions(l),
    results: await inbox(l, op.calendarDate, op.rideId),
    coverage:
      "These are TrainerDay summaries. Use rideDetail for a saved recording before interpreting intervals, sensor coverage or recovery. Power and cadence targets are time-weighted plan estimates. End times are approximate. Empty or stale results do not mean a missed ride.",
  };
}

export async function daily() {
  const list = await db()
    .select({ link: tdLinks, zone: athletes.timezone })
    .from(sync)
    .innerJoin(tdLinks, and(eq(tdLinks.athleteId, sync.athleteId), eq(tdLinks.revision, sync.revision)))
    .innerJoin(athletes, eq(athletes.id, sync.athleteId))
    .where(and(eq(athletes.active, true), eq(sync.active, true)))
    .orderBy(asc(sync.attemptedAt))
    .limit(10);
  const states = await Promise.all(list.map(({ link, zone }) => syncOnce(link, zone, true)));
  return {
    checked: states.filter((s) => s === "checked").length,
    failed: states.filter((s) => s === "failed").length,
    incomplete: states.filter((s) => s === "incomplete").length,
  };
}
