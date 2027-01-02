import "server-only";
import { and, count, desc, eq, gte, lt, lte, max, min, ne, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { stravaHistory as history, stravaLinks as links } from "@/db/schema";
import { modality, type SnapshotRow } from "@/domain/strava-evidence";
import { activitySummary, type ActivityRow, type ActivitySummary } from "./strava-activities";
import { hash, refuse, seal, unseal, type Link } from "./strava-oauth";

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
type Stored = typeof history.$inferSelect;
type ProtectedData = { providerId: number; summary: ActivitySummary };
const scope = (l: Link) => eq(history.athleteId, l.athleteId);
const context = (l: Link, k: string) => "strava-record:" + l.athleteId + ":" + l.account + ":" + k;
const key = (l: Link, id: number) => hash(l.account + ":" + id);
const tag = (l: Link, type: string) => hash(l.account + "/sport/" + type.toLowerCase());
export const historyLink = (l: Link) =>
  and(eq(links.athleteId, l.athleteId), eq(links.revision, l.revision), eq(links.historyEnabled, true));

export function protectedRow(l: Link, r: ActivityRow, scanId: string) {
  const sourceKey = key(l, r.providerId);
  return {
    athleteId: l.athleteId,
    sourceKey,
    startedAt: r.startedAt,
    day: r.day,
    seenIn: scanId,
    sportKey: tag(l, r.summary.sport),
    kindKey: tag(l, modality(r.summary.sport)),
    box: seal({ providerId: r.providerId, summary: r.summary }, context(l, sourceKey)),
  };
}
function open(l: Link, r: Stored) {
  const data = unseal<ProtectedData>(r.box, context(l, r.sourceKey));
  if (
    key(l, data.providerId) !== r.sourceKey ||
    r.athleteId !== l.athleteId ||
    (!l.includePrivate && data.summary.onlyYou)
  )
    throw Error("Invalid activity binding");
  return data;
}
export async function activityFor(l: Link, recordId: string) {
  if (!l.active || !l.historyEnabled) return refuse("Enable exercise history first.");
  const [row] = await db()
    .select()
    .from(history)
    .where(and(scope(l), eq(history.id, recordId)));
  if (!row) return refuse("This activity is no longer available for this profile.");
  return { row, ...open(l, row) };
}

type Get = (path: string) => Promise<unknown>;
export type Scan = { id: string; before: Date; nextPage: number; older: ActivityRow[]; complete: boolean };
// Freeze the upper date for a sweep. Always check the recent days separately.
// A short page can still be followed by data. Only an empty page ends a scan.
export async function olderBatch(
  get: Get,
  l: Link,
  owner: number,
  zone: string,
  before: Date,
): Promise<Scan> {
  const restart = !l.scanId || !l.scanBefore || +l.scanBefore !== +before;
  const id = restart ? crypto.randomUUID() : l.scanId!;
  let page = restart ? 1 : l.scanPage;
  const unique = new Map<number, ActivityRow>();
  for (let step = 0; step < 4; step++, page++) {
    const raw = await get(
      `/api/v3/athlete/activities?before=${Math.floor(+before / 1000)}&page=${page}&per_page=200`,
    );
    if (!Array.isArray(raw) || raw.length > 200) throw Error("Invalid history page");
    if (!raw.length) return { id, before, nextPage: 1, older: [...unique.values()], complete: true };
    for (const item of raw) {
      const r = activitySummary(item, owner, zone, l.includePrivate);
      if (!r) continue;
      if (r.startedAt >= before) throw Error("Unexpected page range");
      unique.set(r.providerId, r);
    }
  }
  return { id, before, nextPage: page, older: [...unique.values()], complete: false };
}

export async function applyBatch(tx: Tx, l: Link, scan: Scan, recent: ActivityRow[], now: Date) {
  const rows = new Map<number, ActivityRow>();
  for (const row of [...scan.older, ...recent]) rows.set(row.providerId, row);
  const stored = [...rows.values()].map((row) => protectedRow(l, row, scan.id));
  // Newer observations win. If a record moves across the boundary, use the same
  // unique key. Exclude missing recent records immediately, even mid-scan.
  const current = stored.filter((r) => r.startedAt >= scan.before);
  const currentKeys = current.map((r) => r.sourceKey);
  if (currentKeys.length > 0) {
    await tx.delete(history).where(
      and(
        scope(l),
        gte(history.startedAt, scan.before),
        sql`${history.sourceKey} not in (${sql.join(
          currentKeys.map((k) => sql`${k}`),
          sql`, `,
        )})`,
      ),
    );
  } else await tx.delete(history).where(and(scope(l), gte(history.startedAt, scan.before)));
  for (let i = 0; i < stored.length; i += 100)
    await tx
      .insert(history)
      .values(stored.slice(i, i + 100))
      .onConflictDoUpdate({
        target: [history.athleteId, history.sourceKey],
        set: {
          startedAt: sql`excluded.started_at`,
          box: sql`excluded.box`,
          day: sql`excluded.day`,
          seenIn: sql`excluded.seen_in`,
          sportKey: sql`excluded.sport_key`,
          kindKey: sql`excluded.kind_key`,
        },
      });
  if (scan.complete) await tx.delete(history).where(and(scope(l), ne(history.seenIn, scan.id)));
  return {
    scanId: scan.complete ? null : scan.id,
    scanBefore: scan.complete ? null : scan.before,
    scanPage: scan.nextPage,
    fullCheckedAt: scan.complete ? now : l.fullCheckedAt,
  };
}
export async function inventory(l: Link) {
  const [s] = await db()
    .select({ count: count(), oldest: min(history.day), latest: max(history.day) })
    .from(history)
    .where(scope(l));
  return {
    ...s,
    completedAt: l.fullCheckedAt?.toISOString() ?? null,
    inProgress: !!l.scanId || !l.fullCheckedAt,
    includesPrivate: l.includePrivate,
  };
}

export type Query = { from?: string; to?: string; cursor?: string; sport?: string };
export async function historyPage(l: Link, q: Query) {
  const size = 24;
  const restriction = and(
    scope(l),
    q.from ? gte(history.day, q.from) : undefined,
    q.to ? lte(history.day, q.to) : undefined,
    q.sport ? or(eq(history.sportKey, tag(l, q.sport)), eq(history.kindKey, tag(l, q.sport))) : undefined,
  );
  const [cursor] = q.cursor
    ? await db()
        .select({ start: history.startedAt, id: history.id })
        .from(history)
        .where(and(restriction, eq(history.id, q.cursor)))
    : [];
  if (q.cursor && !cursor) return refuse("Activity list changed. Start again without a cursor.");
  const found = await db()
    .select()
    .from(history)
    .where(
      and(
        restriction,
        cursor
          ? or(
              lt(history.startedAt, cursor.start),
              and(eq(history.startedAt, cursor.start), lt(history.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(history.startedAt), desc(history.id))
    .limit(size + 1);
  const items = found.slice(0, size);
  const rows: SnapshotRow[] = items.map((r) => ({
    recordId: r.id,
    day: r.day,
    start: r.startedAt.toISOString(),
    summary: open(l, r).summary,
  }));
  // An overlap spanning two pages must still count once. Include earlier
  // neighbours for comparison only, never as a second result.
  const ids = new Set(items.map((r) => r.id));
  if (items.length) {
    const oldest = items[items.length - 1];
    const neighbours = await db()
      .select()
      .from(history)
      .where(
        and(
          scope(l),
          gte(history.startedAt, new Date(+oldest.startedAt - 86400000)),
          lte(history.startedAt, oldest.startedAt),
        ),
      )
      .orderBy(desc(history.startedAt), desc(history.id))
      .limit(300);
    for (const n of neighbours)
      if (
        !ids.has(n.id) &&
        (n.startedAt < oldest.startedAt || (+n.startedAt === +oldest.startedAt && n.id < oldest.id))
      )
        rows.push({
          recordId: n.id,
          day: n.day,
          start: n.startedAt.toISOString(),
          summary: open(l, n).summary,
        });
  }
  return {
    rows,
    ids,
    more: found.length > size,
    nextCursor: found.length > size ? items[items.length - 1].id : null,
  };
}
