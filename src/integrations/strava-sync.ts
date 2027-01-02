import "server-only";
import { type SQL, and, eq, gte, inArray, isNull, lt, lte, or } from "drizzle-orm";
import { db } from "@/db/client";
import {
  athletes,
  stravaHistory as records,
  stravaLinks as links,
  stravaPairings as pairs,
  tdRides,
  workouts,
} from "@/db/schema";
import { localClock, offset, weekOf } from "@/domain/everyday";
import { reconcile, type SnapshotRow, type StravaEvidence } from "@/domain/strava-evidence";
import {
  activityFor,
  applyBatch,
  historyPage,
  inventory,
  olderBatch,
  protectedRow,
  type Query,
} from "./strava-history";
import { readDetail } from "./strava-details";
import { activityWindow } from "./strava-activities";
import {
  type Grant,
  type Link,
  available,
  decode,
  Denied,
  grantId,
  hash,
  host,
  linkFor,
  live,
  profile,
  provider,
  RateLimit,
  refuse,
  revoke,
  seal,
  tokens,
  unseal,
} from "./strava-oauth";

type Snapshot = { from: string; through: string; rows: SnapshotRow[] };
const scope = (l: Link) => and(eq(links.athleteId, l.athleteId), eq(links.revision, l.revision));
const leaseMs = 90000;
const ttl = 36 * 3600000;
const busy = (l: Link) => !!(l.lease && l.attemptedAt && Date.now() - l.attemptedAt.getTime() < leaseMs);
const cacheId = (l: Link) => "current:" + l.athleteId + ":" + l.revision;
const grantFor = (l: Link) => unseal<Grant>(l.grantBox, grantId(l));
const changeCode = (l: Link) => hash([l.athleteId, l.revision, l.active].join("/")).slice(0, 24);

async function connect(job: Link, owned: SQL | undefined) {
  let grant = grantFor(job);
  if (grant.expires < Date.now() + 120000) {
    grant = await tokens(grant.client, grant.refresh, grant.owner, job.includePrivate);
    const rotated = await db()
      .update(links)
      .set({ grantBox: seal(grant, grantId(job)) })
      .where(owned)
      .returning({ id: links.athleteId });
    if (!rotated.length) throw Error("Pairing changed");
  }
  const get = async (path: string) => {
    const res = await provider(path, { headers: { Authorization: "Bearer " + grant.access } });
    // Loss of permission for one activity or stream must never erase an account.
    if ((res.status === 404 || res.status === 403) && path.startsWith("/api/v3/activities/")) return null;
    return decode(res);
  };
  const who = await get("/api/v3/athlete");
  if (!Number.isSafeInteger(who?.id)) throw Error("No verified athlete");
  if (who?.id !== grant.owner || hash("strava:" + grant.owner) !== job.account) throw new Denied();

  return { get, grant };
}
export async function refresh(l: Link, zone: string) {
  if (!available() || !l.active) return "paused";
  const now = new Date(),
    lease = crypto.randomUUID();
  const [job] = await db()
    .update(links)
    .set({ lease, attemptedAt: now })
    .where(
      and(
        scope(l),
        eq(links.active, true),
        or(isNull(links.retryAt), lte(links.retryAt, now)),
        or(
          isNull(links.attemptedAt),
          and(isNull(links.lease), lt(links.attemptedAt, new Date(+now - 60000))),
          lt(links.attemptedAt, new Date(+now - leaseMs)),
        ),
      ),
    )
    .returning();
  if (!job) return "deferred";
  const owned = and(scope(job), eq(links.lease, lease), eq(links.active, true));
  try {
    const { get, grant } = await connect(job, owned);
    const through = localClock(zone, now).date,
      from = offset(weekOf(through), -7);
    const rangeStart = new Date(Date.parse(from + "T00:00:00Z") - 86400000);
    // Keep the cut between the rolling window and the backfill fixed while
    // paging. After a prolonged pause start a fresh sweep to avoid a growing window.
    const boundary =
      job.historyEnabled &&
      job.scanBefore &&
      +job.scanBefore <= +rangeStart &&
      +rangeStart - +job.scanBefore < 21 * 86400000
        ? job.scanBefore
        : rangeStart;
    const fetched = await activityWindow(
      get,
      grant.owner,
      zone,
      +boundary / 1000,
      Math.floor(+now / 1000) + 1,
      job.includePrivate,
    );
    const rows = fetched
      .filter((r) => r.day >= from && r.day <= through)
      .map((r) => ({ day: r.day, start: r.startedAt.toISOString(), summary: r.summary }));
    const scan = job.historyEnabled ? await olderBatch(get, job, grant.owner, zone, boundary) : null;
    return await db().transaction(async (tx) => {
      const [stillOwned] = await tx.select({ id: links.athleteId }).from(links).where(owned).for("update");
      if (!stillOwned) return "superseded";
      const changes = scan ? await applyBatch(tx, job, scan, fetched, now) : {};
      await tx
        .update(links)
        .set({
          ...changes,
          lease: null,
          checkedAt: now,
          issue: null,
          retryAt: null,
          cacheBox: scan ? null : seal({ from, through, rows }, cacheId(job)),
        })
        .where(owned);
      return "checked";
    });
  } catch (error) {
    if (error instanceof Denied) {
      await db().delete(links).where(owned);
      return "reconnect";
    }
    const limited = error instanceof RateLimit;
    const expired = !job.checkedAt || +now - +job.checkedAt >= ttl;
    await db()
      .update(links)
      .set({
        lease: null,
        issue: limited
          ? "Strava request limit reached. Try again after the reset."
          : "The check was interrupted. The latest activities are unknown.",
        retryAt: limited ? error.until : null,
        ...(expired ? { cacheBox: null } : {}),
      })
      .where(owned);
    return "failed";
  }
}

async function inspect(l: Link, zone: string, recordId: string, binMinutes?: number) {
  const source = await activityFor(l, recordId);
  const lease = crypto.randomUUID(),
    now = new Date();
  const [job] = await db()
    .update(links)
    .set({ lease, attemptedAt: now })
    .where(
      and(
        scope(l),
        eq(links.active, true),
        eq(links.historyEnabled, true),
        or(isNull(links.retryAt), lte(links.retryAt, now)),
        or(isNull(links.lease), lt(links.attemptedAt, new Date(+now - leaseMs))),
      ),
    )
    .returning();
  if (!job)
    return refuse("A check is in progress or Strava has limited requests. Check status before retrying.");
  const owned = and(scope(job), eq(links.lease, lease), eq(links.active, true));
  const condition = and(eq(records.id, recordId), eq(records.athleteId, job.athleteId));
  try {
    const { get, grant } = await connect(job, owned);
    const detail = await readDetail(get, job, grant.owner, zone, source.providerId, binMinutes);
    return await db().transaction(async (tx) => {
      const [ok] = await tx
        .update(links)
        .set({ lease: null, attemptedAt: l.attemptedAt, retryAt: null })
        .where(owned)
        .returning({ id: links.athleteId });
      if (!ok) return refuse("The account changed. Read the activity list again.");
      if (!detail) {
        await tx.delete(records).where(condition);
        return { result: "removed", connected: true };
      }
      const r = detail.record;
      const v = protectedRow(job, r, source.row.seenIn);
      const [updated] = await tx
        .update(records)
        .set({ box: v.box, startedAt: v.startedAt, day: v.day, sportKey: v.sportKey, kindKey: v.kindKey })
        .where(condition)
        .returning({ id: records.id });
      if (!updated) return refuse("This activity has been removed.");
      return {
        result: "inspected",
        connected: true,
        recordId,
        summary: r.summary,
        day: r.day,
        start: r.startedAt.toISOString(),
        series: detail.series,
      };
    });
  } catch (e) {
    if (e instanceof Denied) {
      await db().delete(links).where(owned);
      return { connected: false, result: "reconnect" };
    }
    await db()
      .update(links)
      .set({
        lease: null,
        attemptedAt: l.attemptedAt,
        ...(e instanceof RateLimit ? { retryAt: e.until } : {}),
      })
      .where(owned);
    return refuse(
      e instanceof RateLimit
        ? "Strava request limit reached. Check status before retrying."
        : "No fresh detail was available. Check the saved activity and retry later.",
    );
  }
}

export async function evidence(
  athleteId: string,
  from?: string,
  to?: string,
  query?: Query,
): Promise<StravaEvidence | undefined> {
  if (!available()) return;
  const link = await linkFor(athleteId);
  if (!link) return;
  const [athlete] = await db()
    .select({ zone: athletes.timezone })
    .from(athletes)
    .where(and(eq(athletes.id, athleteId), eq(athletes.active, true)));
  if (!athlete) return;
  const base: StravaEvidence = {
    timezone: athlete.zone,
    lastSuccess: link.checkedAt?.toISOString() ?? null,
    issue: link.issue,
    active: link.active,
    checking: busy(link),
    from: null,
    through: null,
    activities: [],
  };
  if (!link.active) return base;
  let rows: SnapshotRow[], displayIds: Set<string> | undefined;
  if (link.historyEnabled) {
    try {
      const stats = await inventory(link);
      const today = localClock(athlete.zone).date;
      const q = query ?? { from: from ?? offset(weekOf(today), -7), to: to ?? today };
      const page = await historyPage(link, q);
      base.history = stats;
      base.more = page.more;
      base.nextCursor = page.nextCursor;
      base.from = q.from ?? stats.oldest;
      base.through = q.to ?? stats.latest;
      rows = page.rows;
      displayIds = page.ids;
      if (!base.issue && (!link.checkedAt || Date.now() - link.checkedAt.getTime() >= ttl))
        base.issue = "Showing saved exercise history. Check Strava for recent changes.";
    } catch (e) {
      if (query?.cursor) throw e;
      return { ...base, issue: "Coach could not read this history. Check Strava again." };
    }
  } else {
    if (!link.checkedAt || !link.cacheBox) return base;
    if (Date.now() - link.checkedAt.getTime() >= ttl)
      return { ...base, issue: "Refresh Strava before using this period." };
    try {
      const snapshot = unseal<Snapshot>(link.cacheBox, cacheId(link));
      base.from = snapshot.from;
      base.through = snapshot.through;
      if ((from && from > snapshot.through) || (to && to < snapshot.from)) return base;
      rows = snapshot.rows;
    } catch {
      return { ...base, issue: "Coach could not read this snapshot. Check Strava again or reconnect." };
    }
  }
  if (!rows.length) return base;
  const start = new Date(Math.min(...rows.map((r) => Date.parse(r.start))) - 2 * 86400000);
  const end = new Date(Math.max(...rows.map((r) => Date.parse(r.start))) + 2 * 86400000);
  const [rides, logs] = await Promise.all([
    db()
      .select({
        day: tdRides.day,
        start: tdRides.startedAt,
        result: tdRides.result,
        workoutId: tdRides.workoutId,
      })
      .from(tdRides)
      .where(
        and(eq(tdRides.athleteId, athleteId), gte(tdRides.startedAt, start), lte(tdRides.startedAt, end)),
      ),
    db()
      .select({
        id: workouts.id,
        kind: workouts.modality,
        started: workouts.startedAt,
        ended: workouts.completedAt,
      })
      .from(workouts)
      .where(
        and(
          eq(workouts.athleteId, athleteId),
          inArray(workouts.status, ["completed", "partial"]),
          or(
            and(gte(workouts.startedAt, start), lte(workouts.startedAt, end)),
            and(gte(workouts.completedAt, start), lte(workouts.completedAt, end)),
          ),
        ),
      ),
  ]);
  const linked = new Set(rides.map((r) => r.workoutId));
  const others: Parameters<typeof reconcile>[1] = rides.map((r) => ({
    day: r.day,
    kind: "cycle",
    source: "TrainerDay",
    start: +r.start,
    seconds: r.result.durationMinutes * 60,
  }));
  for (const w of logs) {
    if (linked.has(w.id)) continue;
    const when = w.started ?? w.ended;
    if (when) others.push({ day: localClock(athlete.zone, when).date, kind: w.kind, source: "Coach" });
  }
  base.activities = reconcile(rows, others).filter(
    (r) =>
      (!displayIds || (r.recordId && displayIds.has(r.recordId))) &&
      (!from || r.day >= from) &&
      (!to || r.day <= to),
  );
  const [stillActive] = await db()
    .select({ id: links.athleteId })
    .from(links)
    .where(and(scope(link), eq(links.active, true)));
  return stillActive ? base : undefined;
}

type Input = {
  athleteId: string;
  action:
    | "status"
    | "sync"
    | "pause"
    | "resume"
    | "disconnect"
    | "importHistory"
    | "forgetHistory"
    | "inspect"
    | "history";
  recordId?: string;
  binMinutes?: number;
  cursor?: string;
  sport?: string;
  confirm?: string;
  from?: string;
  to?: string;
};
export async function strava(op: Input) {
  const { athleteId, action, from, to } = op;
  if (!available()) return { available: false, connected: false };
  if (from && to && from > to) return refuse("Choose a start date before the end date.");
  const person = await profile(athleteId);
  const setup = {
    available: true,
    profile: person.name,
    setupUrl: host() + "/athlete#strava",
    scheduled: live() && (process.env.CRON_SECRET?.length ?? 0) >= 24,
  };
  let link = await linkFor(athleteId);
  if (!link) return { ...setup, connected: false };
  if (action === "inspect") {
    if (!op.recordId) return refuse("Choose an activity from your history.");
    return { ...setup, ...(await inspect(link, person.zone, op.recordId, op.binMinutes)) };
  }
  if (action === "history" && !link.historyEnabled)
    return refuse("Enable exercise history before reading older activities.");
  if (["pause", "resume", "disconnect", "importHistory", "forgetHistory"].includes(action)) {
    if (op.confirm !== changeCode(link))
      return refuse("Check the latest Strava status before changing this connection.");
    const free = and(
      scope(link),
      eq(links.active, link.active),
      or(isNull(links.lease), lt(links.attemptedAt, new Date(Date.now() - leaseMs))),
    );
    if (action === "disconnect") {
      const removed = await db().transaction(async (tx) => {
        const [gone] = await tx.delete(links).where(free).returning();
        if (!gone) return refuse("A check is in progress or this connection changed. Try again.");
        await tx.delete(pairs).where(eq(pairs.athleteId, athleteId));
        return gone;
      });
      let revoked = false;
      try {
        revoked = await revoke(grantFor(removed));
      } catch {}
      return { ...setup, connected: false, revoked };
    }
    const toggle = action === "importHistory" || action === "forgetHistory";
    const enable = action === "importHistory";
    if (toggle ? link.historyEnabled === enable : link.active === (action === "resume"))
      return refuse("The connection is already in this state.");
    if (enable && !link.active) return refuse("Resume Strava before importing.");
    const changed = await db().transaction(async (tx) => {
      const [next] = await tx
        .update(links)
        .set({
          active: toggle ? link!.active : action === "resume",
          cacheBox: null,
          lease: null,
          checkedAt: null,
          issue: null,
          revision: crypto.randomUUID(),
          attemptedAt: null,
          ...(toggle
            ? { historyEnabled: enable, scanId: null, scanBefore: null, scanPage: 1, fullCheckedAt: null }
            : {}),
        })
        .where(free)
        .returning();
      if (!next) return refuse("A check is in progress or this connection changed. Try again.");
      if (action === "forgetHistory") await tx.delete(records).where(eq(records.athleteId, athleteId));
      return next;
    });
    link = changed;
  }
  const result =
    action === "sync" || action === "resume" || action === "importHistory"
      ? await refresh(link, person.zone)
      : undefined;
  const current = await linkFor(athleteId);
  if (!current || current.revision !== link.revision) return { ...setup, connected: false, result };
  const feed = await evidence(
    athleteId,
    from,
    to,
    action === "history" ? { from, to, sport: op.sport, cursor: op.cursor } : undefined,
  );
  return {
    ...setup,
    connected: true,
    historyEnabled: current.historyEnabled,
    includesPrivate: current.includePrivate,
    confirm: changeCode(current),
    result,
    retryAt: current.retryAt,
    feed,
  };
}

// Purge expired material independently of provider availability. No TrainerDay
// delivery or athlete write is required to run this job.
export async function checkStrava() {
  if (!available()) return { checked: 0, failed: 0 };
  await db().delete(pairs).where(lt(pairs.expiresAt, new Date()));
  await db()
    .update(links)
    .set({ cacheBox: null })
    .where(lt(links.checkedAt, new Date(Date.now() - ttl)));
  const jobs = await db()
    .select({ link: links, zone: athletes.timezone })
    .from(links)
    .innerJoin(athletes, eq(athletes.id, links.athleteId))
    .where(and(eq(links.active, true), eq(athletes.active, true)))
    .limit(5);
  const results = await Promise.all(jobs.map((j) => refresh(j.link, j.zone)));
  return {
    checked: results.filter((x) => x === "checked").length,
    failed: results.filter((x) => x === "failed" || x === "reconnect").length,
  };
}
