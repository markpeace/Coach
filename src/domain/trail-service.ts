import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { db } from "@/db/client";
import { everydayRecords as records, reviews, workouts } from "@/db/schema";
import { localClock, type Entry, type Of, type RecordView } from "./everyday";
import { DomainError } from "./invariants";
import { sourceKey, type Stamp, type Trail } from "./stamps";

type Reader = Pick<ReturnType<typeof db>, "select" | "selectDistinctOn">;
export function stampsIn(rows: RecordView[]) {
  return rows.flatMap((r) => (r.payload.kind === "stamp" && !r.payload.retired ? [r.payload] : []));
}
export function isVisible(rows: RecordView[]) {
  return rows.every((r) => r.payload.kind !== "recognition" || r.payload.enabled);
}

// Only resolve the actual records referenced by the book. An undated strategy
// uses its feedback date. Later diary corrections must be checked by Coach.
export async function resolveStamps(
  reader: Reader,
  athleteId: string,
  zone: string,
  today: string,
  stamps: Stamp[],
) {
  const sources = stamps.map((s) => s.source);
  const keys = sources.flatMap((s) => (s.type === "entry" ? [s.key] : []));
  const ids = sources.flatMap((s) => (s.type === "workout" ? [s.id] : []));
  const reviewIds = sources.flatMap((s) => (s.type === "review" ? [s.id] : []));
  const [entries, sessions, reflections] = await Promise.all([
    keys.length
      ? reader
          .selectDistinctOn([records.itemKey], {
            key: records.itemKey,
            version: records.version,
            payload: records.payload,
            saved: records.createdAt,
          })
          .from(records)
          .where(and(eq(records.athleteId, athleteId), inArray(records.itemKey, keys)))
          .orderBy(asc(records.itemKey), desc(records.version))
      : [],
    ids.length
      ? reader
          .select({ id: workouts.id, at: workouts.completedAt })
          .from(workouts)
          .where(
            and(
              eq(workouts.athleteId, athleteId),
              inArray(workouts.id, ids),
              inArray(workouts.status, ["completed", "partial"]),
            ),
          )
      : [],
    reviewIds.length
      ? reader
          .select({ id: reviews.id, at: reviews.createdAt })
          .from(reviews)
          .where(and(eq(reviews.athleteId, athleteId), inArray(reviews.id, reviewIds)))
      : [],
  ]);
  const dates = new Map<string, string>();
  for (const { key, payload: p, version, saved } of entries) {
    const label = "entry:" + key + ":" + version;
    if (
      (p.kind === "moment" && !p.retired) ||
      (p.kind === "action" && p.value !== null) ||
      (p.kind === "meals" && p.complete && p.items.some((i) => !i.planned)) ||
      (p.kind === "drinks" && p.complete)
    )
      dates.set(label, p.date);
    if (p.kind === "strategy" && !p.retired && (p.feedback === "helped" || p.feedback === "unhelpful"))
      dates.set(label, localClock(zone, saved).date);
  }
  for (const s of sessions) if (s.at) dates.set("workout:" + s.id, localClock(zone, s.at).date);
  for (const r of reflections) dates.set("review:" + r.id, localClock(zone, r.at).date);
  const held: string[] = [];
  const earned = stamps
    .flatMap(({ id, source }) => {
      const date = dates.get(sourceKey(source) + (source.type === "entry" ? ":" + source.version : ""));
      if (!date || date > today) {
        held.push(id);
        return [];
      }
      return [{ id, date }];
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  return { earned, held };
}

const conflict = (message: string): never => {
  throw new DomainError("CONFLICT", message);
};
export function matchesStep(s: Stamp, t: Trail) {
  return s.forStep?.trailId === t.id && s.forStep.step === t.step;
}
export async function validateTrailWrite(
  reader: Reader,
  athleteId: string,
  zone: string,
  today: string,
  v: Extract<Entry, { kind: "trail" | "stamp" | "motivation" }>,
  rows: RecordView[],
  old?: RecordView,
) {
  if (v.kind === "motivation") return;
  const previous = old?.payload;
  if (v.kind === "stamp" && v.retired) {
    if (previous?.kind !== "stamp" || previous.retired) conflict("No current stamp to withdraw");
    return;
  }
  if (!isVisible(rows)) conflict("Stamps are hidden. Only restore them by request.");
  const preference = rows.find((r) => r.payload.kind === "motivation")?.payload as
    Of<"motivation"> | undefined;
  const style = preference?.style ?? "mixed";
  const stamps = stampsIn(rows);
  if (v.kind === "trail") {
    if (v.status === "active" || v.status === "offered") {
      if (style === "surprises" && !v.quiet) conflict("This athlete prefers surprises");
      if ((style === "invitations" || v.status === "offered") && v.quiet)
        conflict("Use a visible invitation");
    }
    if (previous?.kind !== "trail") {
      if (v.step !== 1 || !["offered", "active"].includes(v.status))
        conflict("Start with one invitation or an agreed first step");
    } else {
      if (previous.status === "closed") conflict("This trail has finished. Start a new one.");
      if (previous.status === "offered" && v.status === "paused")
        conflict("Accept or decline the invitation first");
      if (previous.status !== "offered" && v.status === "offered")
        conflict("Adjust or pause the current step instead");
      if (
        v.step !== previous.step &&
        (v.step !== previous.step + 1 || previous.status !== "active" || v.status !== "active")
      )
        conflict("Advance an active trail one step at a time");
      if (
        v.step === previous.step &&
        stamps.some((s) => matchesStep(s, previous)) &&
        (v.criterion !== previous.criterion || v.invitation !== previous.invitation)
      )
        conflict("Keep the recognised step intact and start the next step");
    }
    return;
  }
  if (previous?.kind === "stamp") {
    if (previous.retired) conflict("This stamp was withdrawn");
    if (
      sourceKey(v.source) !== sourceKey(previous.source) ||
      v.forStep?.trailId !== previous.forStep?.trailId ||
      v.forStep?.step !== previous.forStep?.step ||
      v.forStep?.version !== previous.forStep?.version
    )
      conflict("Keep the original source and trail. Withdraw a mistaken stamp first.");
  } else if (v.forStep) {
    const link = v.forStep;
    const t = rows.find((r) => r.itemKey === "trail:" + link.trailId);
    if (
      t?.payload.kind !== "trail" ||
      t.version !== link.version ||
      t.payload.step !== link.step ||
      t.payload.status !== "active"
    )
      return conflict("Read the current active trail and step first");
    const active = t.payload;
    if ((style === "invitations" && active.quiet) || (style === "surprises" && !active.quiet))
      conflict("Respect the current motivation preference");
    if (stamps.some((s) => matchesStep(s, active))) conflict("This step already has a stamp");
  } else if (style === "invitations") conflict("Only award an agreed trail step");
  if (stamps.some((s) => s.id !== v.id && sourceKey(s.source) === sourceKey(v.source)))
    conflict("This moment already has a stamp. Revisit the existing one.");
  if (!(await resolveStamps(reader, athleteId, zone, today, [v])).earned.length)
    throw new DomainError(
      "VALIDATION",
      "Use a current, confirmed record from this athlete on or before today",
    );
}
