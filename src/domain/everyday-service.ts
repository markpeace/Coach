import "server-only";
import { and, asc, between, inArray, desc, eq, isNull, or } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db } from "@/db/client";
import { athletes, everydayRecords as records, idempotency } from "@/db/schema";
import { type CoachOperation } from "./contracts";
import {
  active,
  due,
  group,
  key,
  localClock,
  offset,
  summary,
  weekOf,
  type Entry,
  type Goal,
  type RecordView,
} from "./everyday";
import { isVisible, resolveStamps, stampsIn, validateTrailWrite } from "./trail-service";
import { DomainError } from "./invariants";

export async function everyday(athleteId: string, date?: string, zone?: string) {
  if (!zone) {
    const [profile] = await db()
      .select({ zone: athletes.timezone })
      .from(athletes)
      .where(eq(athletes.id, athleteId));
    if (!profile) throw new DomainError("NOT_FOUND", "Athlete not found");
    zone = profile.zone;
  }
  const now = localClock(zone);
  const start = weekOf(date ?? now.date);
  const previous = offset(start, -7);
  const rows = await db()
    .selectDistinctOn([records.itemKey], {
      itemKey: records.itemKey,
      version: records.version,
      payload: records.payload,
    })
    .from(records)
    .where(
      and(
        eq(records.athleteId, athleteId),
        or(
          isNull(records.onDate),
          between(records.onDate, previous, offset(start, 6)),
          eq(records.onDate, now.date),
        ),
      ),
    )
    .orderBy(asc(records.itemKey), desc(records.version));
  const goals = rows.flatMap((r) => (r.payload.kind === "goal" ? [r.payload] : []));
  const tracking = goals.filter((g) => !g.paused && g.mode !== "support");
  const changed = rows.filter((r) => r.payload.kind === "goal" && r.version > 1).map((r) => r.itemKey);
  const versions = changed.length
    ? await db()
        .select()
        .from(records)
        .where(and(eq(records.athleteId, athleteId), inArray(records.itemKey, changed)))
        .orderBy(desc(records.version))
    : [];
  function forWeek(g: Goal, first: string) {
    const history = versions.filter((v) => v.itemKey === "goal:" + g.id);
    const asOf =
      history.find((v) => localClock(zone!, v.createdAt).date <= offset(first, 6)) ?? history.at(-1);
    return summary(asOf?.payload.kind === "goal" ? asOf.payload : g, first, rows);
  }
  const enabled = isVisible(rows);
  const selected = rows.filter(
    ({ payload: p }) =>
      !("retired" in p && p.retired) && (enabled || (p.kind !== "trail" && p.kind !== "stamp")),
  );
  const book = enabled ? await resolveStamps(db(), athleteId, zone, now.date, stampsIn(selected)) : null;
  return {
    athleteId,
    now,
    zone,
    start,
    rows: selected,
    book,
    week: tracking.map((g) => forWeek(g, start)),
    previous: tracking.map((g) => forWeek(g, previous)),
    due: goals.filter((g) => due(g, now, rows)).map((g) => g.id),
  };
}
export type Context = Awaited<ReturnType<typeof everyday>>;
export function brief(ctx: Context) {
  const visible = ctx.rows.flatMap((r) =>
    r.payload.kind === "goal" && !r.payload.paused ? [r.payload] : [],
  );
  return {
    ...ctx,
    book: ctx.book && {
      held: ctx.book.held,
      recent: ctx.book.earned.slice(0, 6).map(({ id, date }) => {
        const s = ctx.rows.find((r) => r.itemKey === "stamp:" + id)?.payload;
        if (s?.kind === "stamp")
          return {
            id,
            date,
            title: s.title,
            series: s.series,
            inscription: s.inscription,
            forStep: s.forStep,
            feedback: s.feedback,
          };
      }),
    },
    rows: ctx.rows
      .filter(({ payload: p }) => {
        if (p.kind === "motivation") return true;
        if (p.kind === "trail") return p.status !== "closed";
        if (p.kind === "moment" || p.kind === "recognition") return true;
        if (p.kind === "goal") return !p.paused;
        if (p.kind === "strategy") return visible.some((g) => g.id === p.goalId && g.mode !== "log");
        if (p.kind === "meals")
          return visible.some((g) => group(g.measure) === "meals") && p.items.some((i) => i.planned);
        return false;
      })
      .map((r) =>
        r.payload.kind === "meals"
          ? {
              ...r,
              payload: {
                kind: "meals",
                date: r.payload.date,
                planned: r.payload.items.filter((i) => i.planned),
              },
            }
          : r,
      ),
  };
}

function validateLink(v: Entry, goals: Goal[], now: string, old?: RecordView) {
  if (v.kind === "goal") {
    if (old?.payload.kind === "goal" && (old.payload.measure !== v.measure || old.payload.unit !== v.unit))
      throw new DomainError("VALIDATION", "Use a new goal for a different measure");
    return;
  }
  if (
    v.kind === "favourite" ||
    v.kind === "recognition" ||
    v.kind === "motivation" ||
    v.kind === "trail" ||
    v.kind === "stamp"
  )
    return;
  if (v.kind === "moment") {
    if (v.date > now) throw new DomainError("VALIDATION", "Use today or an earlier day for your journal");
    if (old?.payload.kind === "moment" && old.payload.date !== v.date)
      throw new DomainError("CONFLICT", "A journal entry cannot move between days");
    if (v.retired && !old) throw new DomainError("NOT_FOUND", "No such journal entry");
    return;
  }
  if ("goalId" in v) {
    const g = goals.find((g) => g.id === v.goalId);
    if (!g) throw new DomainError("NOT_FOUND", "Choose a goal for this athlete");
    if (old && "goalId" in old.payload && old.payload.goalId !== g.id)
      throw new DomainError("CONFLICT", "A strategy cannot move to another goal");
    if (v.kind === "strategy") {
      if ((g.mode === "log" || g.paused) && !v.retired)
        throw new DomainError("VALIDATION", "Resume coaching before saving a strategy");
      return;
    }
    if (v.kind === "dismiss" && v.date !== now)
      throw new DomainError("VALIDATION", "Dismiss today’s reminder only");
    if (
      v.kind === "action" &&
      (!active(g, v.date) ||
        group(g.measure) !== "action" ||
        g.mode === "support" ||
        (g.measure === "habit" && v.value !== null && v.value !== 0 && v.value !== 1))
    )
      throw new DomainError("VALIDATION", "Check the action, schedule and tracking mode");
  } else if (
    !goals.some(
      (g) => !g.paused && group(g.measure) === v.kind && g.start <= v.date && (!g.end || v.date <= g.end),
    )
  ) {
    throw new DomainError("VALIDATION", "Enable a matching goal for this date first");
  }
  if (v.date > now && !(v.kind === "meals" && !v.complete && v.items.every((i) => i.planned)))
    throw new DomainError("VALIDATION", "Only planned meals can be entered ahead of time");
}

export async function writeEveryday(op: Extract<CoachOperation, { operation: "saveEveryday" }>) {
  const { athleteId, idempotencyKey, entry, expectedVersion } = op;
  const itemKey = key(entry);
  const requestHash = createHash("sha256").update(JSON.stringify(op)).digest("hex");
  return db().transaction(async (tx) => {
    const [athlete] = await tx.select().from(athletes).where(eq(athletes.id, athleteId)).for("update");
    if (!athlete) throw new DomainError("NOT_FOUND", "Athlete not found");
    const [retry] = await tx.select().from(idempotency).where(eq(idempotency.key, idempotencyKey));
    if (retry) {
      if (retry.athleteId !== athleteId || retry.requestHash !== requestHash || !retry.response)
        throw new DomainError("CONFLICT", "Use a new key for a changed entry");
      return retry.response;
    }
    const [old] = await tx
      .select()
      .from(records)
      .where(and(eq(records.athleteId, athleteId), eq(records.itemKey, itemKey)))
      .orderBy(desc(records.version))
      .limit(1);
    if ((old?.version ?? 0) !== expectedVersion)
      throw new DomainError("CONFLICT", "This entry changed. Refresh and check it before saving.");
    const settings = await tx
      .selectDistinctOn([records.itemKey])
      .from(records)
      .where(and(eq(records.athleteId, athleteId), isNull(records.onDate)))
      .orderBy(asc(records.itemKey), desc(records.version));
    if (entry.kind === "stamp" || entry.kind === "trail" || entry.kind === "motivation")
      await validateTrailWrite(
        tx,
        athleteId,
        athlete.timezone,
        localClock(athlete.timezone).date,
        entry,
        settings,
        old,
      );
    else
      validateLink(
        entry,
        settings.flatMap((r) => (r.payload.kind === "goal" ? [r.payload] : [])),
        localClock(athlete.timezone).date,
        old,
      );
    const result = { itemKey, version: expectedVersion + 1 };
    await tx
      .insert(records)
      .values({ athleteId, ...result, payload: entry, onDate: "date" in entry ? entry.date : null });
    const saved = await tx
      .insert(idempotency)
      .values({ key: idempotencyKey, athleteId, operation: op.operation, requestHash, response: result })
      .onConflictDoNothing()
      .returning({ key: idempotency.key });
    if (!saved.length) throw new DomainError("CONFLICT", "Retry with the same key to reconcile");
    return result;
  });
}
