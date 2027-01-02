import type { ActivitySummary } from "@/integrations/strava-activities";

export type SnapshotRow = { recordId?: string; day: string; start: string; summary: ActivitySummary };
type Other = {
  source: "TrainerDay" | "Coach" | "Strava";
  day: string;
  kind: string;
  start?: number;
  seconds?: number;
};

export function modality(sport: string) {
  if (/Ride$|^(Handcycle|Velomobile)$/.test(sport)) return "cycle";
  if (sport.endsWith("Run")) return "run";
  if (sport === "WeightTraining") return "strength";
  return sport;
}
function possibleDuplicate(row: SnapshotRow, other: Other) {
  const kind = modality(row.summary.sport);
  if (
    kind !== other.kind &&
    !["Workout", "Other"].includes(kind) &&
    !["Workout", "Other"].includes(other.kind)
  )
    return false;
  if (other.start === undefined) return other.day === row.day;
  const start = Date.parse(row.start);
  if (Math.abs(start - other.start) <= 120000) return true;
  if (!other.seconds) return false;
  const overlap =
    Math.min(start + row.summary.elapsedSeconds * 1000, other.start + other.seconds * 1000) -
    Math.max(start, other.start);
  return overlap >= Math.min(row.summary.elapsedSeconds, other.seconds) * 500;
}
// Reconcile at read time so a later TrainerDay result or manual log immediately
// takes precedence. Nothing here completes a plan or writes to the workout ledger.
export function reconcile(rows: SnapshotRow[], others: Other[]) {
  const list: Other[] = [...others];
  return [...rows]
    .sort((a, b) => a.start.localeCompare(b.start) || (a.recordId ?? "").localeCompare(b.recordId ?? ""))
    .map((row) => {
      const match = list.find((o) => possibleDuplicate(row, o));
      const hint = match?.source ?? null;
      list.push({
        source: "Strava",
        day: row.day,
        kind: modality(row.summary.sport),
        start: Date.parse(row.start),
        seconds: row.summary.elapsedSeconds,
      });
      return { ...row, possibleDuplicateOf: hint };
    });
}
export type StravaEvidence = {
  timezone?: string;
  lastSuccess: string | null;
  issue: string | null;
  active: boolean;
  checking: boolean;
  from: string | null;
  through: string | null;
  activities: ReturnType<typeof reconcile>;
  history?: {
    count: number;
    oldest: string | null;
    latest: string | null;
    completedAt: string | null;
    inProgress: boolean;
    includesPrivate: boolean;
  };
  nextCursor?: string | null;
  more?: boolean;
};
