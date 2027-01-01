import type { AcceptedRide } from "./cycling";
export type Week = { planId: string; version: number };
export type PendingChange = {
  id: string;
  kind: "create" | "update" | "remove";
  ride: AcceptedRide;
  at: string;
};
export type WeekRow = {
  key: string;
  title: string;
  date: string;
  previousDate?: string;
  message: string;
  status: "sent" | "updated" | "unchanged" | "skipped" | "review" | "failed" | "uncertain" | "removed";
  resolution?: "remove" | "overwrite";
  confirm?: string;
};
export type WeekReport = Week & { rows: WeekRow[]; checkedAt: string; message?: string };
export type WeekStatus = {
  tracking: boolean;
  automatic: boolean;
  pending: boolean;
  report: WeekReport | null;
};

export function sameRide(a: AcceptedRide, b: AcceptedRide) {
  // A plan version can change for reasons unrelated to cycling. Ignore only that field.
  const normal = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(normal)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([k], [j]) => k.localeCompare(j))
              .map(([k, x]) => [k, normal(x)]),
          )
        : v;
  return JSON.stringify(normal({ ...a, version: 0 })) === JSON.stringify(normal({ ...b, version: 0 }));
}
