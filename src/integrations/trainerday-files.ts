import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { athletes, tdRides as rides, tdSync, cyclingStreams as streams } from "@/db/schema";
import { type Incoming, readRides } from "./trainerday-results";
import { type Link, session, provider, fail, digest } from "./trainerday-oauth";
import { decodeFit, decodeTcx, pack } from "@/cycling/files";
import type { Trace } from "@/cycling/model";

type Access = Awaited<ReturnType<typeof session>>;
export type Saved = typeof rides.$inferSelect;
type Grant = typeof tdSync.$inferSelect;
export const owner = (l: Link) =>
  and(
    eq(rides.athleteId, l.athleteId),
    eq(rides.account, l.account),
    inArray(rides.decision, ["linked", "unplanned"]),
  );
export const grant = (l: Link) => and(eq(tdSync.athleteId, l.athleteId), eq(tdSync.revision, l.revision));
export const currentStream = and(
  eq(streams.rideId, rides.id),
  eq(streams.athleteId, rides.athleteId),
  eq(streams.startAt, rides.startedAt),
);

async function bounded(res: Response, max: number) {
  if (!res.body || Number(res.headers.get("content-length") ?? 0) > max) throw Error("file size");
  const reader = res.body.getReader(),
    chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) throw Error("file size");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return new Uint8Array(Buffer.concat(chunks));
}
export async function readTrace(item: Incoming, access: Access) {
  const header = {
    startedAt: item.startedAt,
    minutes: item.result.durationMinutes,
    ftp: item.ftp,
    rpe: item.result.reportedRpe,
  };
  let best: Trace | undefined;
  const score = (s: Trace) =>
    s.samples.reduce((n, p) => n + Number(p.w != null) + Number(p.hr != null) + Number(p.rpm != null), 0);
  for (const format of ["fit", "tcx"] as const) {
    const res = await provider("/api/v2/activities/" + item.fileRef + "/" + format, {
      headers: access.headers,
    }).catch(() => null);
    if (!res) return best ? { trace: best } : { issue: "File request interrupted. Retry later." };
    if ([429, 403, 401].includes(res.status))
      return best
        ? { trace: best }
        : {
            issue: res.status === 429 ? "TrainerDay busy. Retry later." : "Check TrainerDay activity access.",
          };
    if (!res.ok) continue;
    try {
      const trace =
        format === "fit"
          ? decodeFit(await bounded(res, 6_000_000), header)
          : decodeTcx(await bounded(res, 24_000_000), header);
      if (!best || score(trace) > score(best)) best = trace;
      if (
        best.step === 1 &&
        best.samples.some((p) => p.hr != null && p.w != null && p.rpm != null) &&
        best.samples.length >= header.minutes * 59
      )
        break;
    } catch {
      continue;
    }
  }
  return best ? { trace: best } : { issue: "No usable native FIT or TCX recording. Summary preserved." };
}
export async function collect(
  l: Link,
  permission: Grant,
  r: Saved,
  item: Incoming,
  access: Access,
  previous: number,
) {
  if (
    item.sourceKey !== r.sourceKey ||
    digest(item.fileRef.toLowerCase()) !== r.sourceKey ||
    +item.startedAt !== +r.startedAt ||
    access.account !== l.account
  )
    fail("Ride identity changed. Check the summary first.");
  const result = await readTrace(item, access);
  const fields = result.trace ? pack(result.trace) : null;
  return db().transaction(async (tx) => {
    const [a] = await tx
      .select({ id: athletes.id })
      .from(athletes)
      .where(and(eq(athletes.id, l.athleteId), eq(athletes.active, true)))
      .for("update");
    const [enabled] = await tx
      .select()
      .from(tdSync)
      .where(and(grant(l), eq(tdSync.active, true), eq(tdSync.detailRevision, permission.detailRevision)))
      .for("update");
    const [owned] = await tx
      .select()
      .from(rides)
      .where(and(owner(l), eq(rides.id, r.id), eq(rides.version, r.version)))
      .for("update");
    if (!a || !enabled || !owned) fail("Connection, permission or ride changed.");
    const [old] = await tx
      .select({ version: streams.version, start: streams.startAt, info: streams.info })
      .from(streams)
      .where(and(eq(streams.rideId, r.id), eq(streams.athleteId, l.athleteId)))
      .for("update");
    if ((old?.version ?? 0) !== previous) fail("Detail changed. Read the saved recording again.");
    if (old && +old.start !== +r.startedAt)
      fail("The source start changed. Check the old recording before replacing it.");
    const issue = result.issue ?? null;
    if (
      old &&
      old.info &&
      fields &&
      (fields.info.count < old.info.count || old.info.channels.some((k) => !fields.info.channels.includes(k)))
    )
      return { saved: false, issue: "The new file has less detail. Previous recording preserved." };
    const write = { ...fields, capturedAt: new Date(), issue, version: previous + 1 };
    if (old)
      await tx
        .update(streams)
        .set(write)
        .where(and(eq(streams.rideId, r.id), eq(streams.athleteId, l.athleteId)));
    else
      await tx
        .insert(streams)
        .values({ ...write, rideId: r.id, athleteId: l.athleteId, startAt: r.startedAt });
    return {
      saved: !!fields,
      rideId: r.id,
      detailVersion: write.version,
      info: fields?.info ?? old?.info,
      issue,
    };
  });
}
export async function autoCollect(l: Link, permission: Grant, items: Incoming[], access: Access) {
  if (!permission.detailSince || !items.length) return;
  const candidates = await db()
    .select({ r: rides, version: streams.version })
    .from(rides)
    .leftJoin(streams, currentStream)
    .where(
      and(
        owner(l),
        inArray(
          rides.sourceKey,
          items.map((i) => i.sourceKey),
        ),
        sql`${rides.startedAt} >= ${permission.detailSince.toISOString()}::timestamptz`,
        sql`(${streams.rideId} IS NULL OR (${streams.info} IS NULL AND ${streams.capturedAt} < now()-interval '1 day' AND ${streams.version} < 4 AND ${streams.issue} <> 'Removed by rider'))`,
      ),
    )
    .orderBy(rides.startedAt)
    .limit(2);
  for (const row of candidates) {
    const item = items.find((i) => i.sourceKey === row.r.sourceKey);
    if (item) {
      const saved = await collect(l, permission, row.r, item, access, row.version ?? 0);
      if (saved.issue) break;
    }
  }
}
export async function backfill(l: Link, zone: string, permission: Grant, r: Saved, version: number) {
  if (!permission.active) fail("Ride retrieval is paused.");
  const access = await session(l);
  const { items } = await readRides(
    access,
    new Date(+r.startedAt - 1000),
    new Date(+r.startedAt + 1000),
    zone,
  );
  const item = items.find((i) => i.sourceKey === r.sourceKey);
  if (!item) fail("TrainerDay did not return this exact native activity. Saved ride unchanged.");
  return collect(l, permission, r, item, access, version);
}
