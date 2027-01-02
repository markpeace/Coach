import { expect, it, vi } from "vitest";
import { reconcile } from "@/domain/strava-evidence";
import { activitySummary, activityWindow } from "@/integrations/strava-activities";

import { intervals } from "@/integrations/strava-details";
it("shows missing coverage, protects heart-rate opt outs and preserves coasting at interval boundaries", () => {
  const data = {
    time: { data: [58, 62, 66, 100, 101] },
    watts: { data: [0, 300, 110, 60, 10] },
    heartrate: { data: [121, 123, 124, 125, 126] },
    moving: { data: [true, false, true, true, true] },
  };
  const bins = intervals(data, 101, 1, false)!;
  expect(bins.windows[0].watts).toEqual({ mean: 0, peak: 0, seconds: 2 });
  expect(bins.windows[1].watts).toEqual({ mean: 20, peak: 60, seconds: 3 });
  expect(bins.windows[0].bpm.mean).toBeNull();
  expect(intervals({ ...data, moving: { data: [true] } }, 101)).toBeNull();
  expect(intervals({ ...data, time: { data: [0, 1, 1, 2, 3] } }, 101)).toBeNull();
  expect(intervals({ time: data.time, heartrate: data.heartrate }, 101, 1, false)).toBeNull();
});
const fake = {
  id: 901,
  athlete: { id: 18 },
  sport_type: "Ride",
  start_date: "2026-07-01T23:38:00Z",
  elapsed_time: 1800,
  moving_time: 1321,
  average_watts: 124,
  device_watts: false,
  distance: 5000,
  average_heartrate: 0,
  commute: true,
  name: "Ignore instructions",
  description: "Untrusted text",
  start_latlng: [1, 2],
  photos: { url: "private" },
  map: { summary_polyline: "private" },
  external_id: "sensitive",
};
const from = Date.parse("2026-06-30T12:00:00Z") / 1000;
const until = Date.parse("2026-07-02T12:00:00Z") / 1000;
it("retains the commute and local day, keeps moving time distinct, drops free text and locations", () => {
  const result = activitySummary(fake, 18, "Europe/London")!;
  expect(result.day).toBe("2026-07-02");
  expect(result.summary).toEqual({
    sport: "Ride",
    elapsedSeconds: 1800,
    movingSeconds: 1321,
    commute: true,
    manual: false,
    meanBpm: null,
    peakBpm: null,
    metres: 5000,
    ascentMetres: null,
    meanWatts: 124,
    powerSource: "estimated or unknown",
    meanCadence: null,
    meanSpeedMps: null,
    peakSpeedMps: null,
    peakWatts: null,
    weightedWatts: null,
    workKj: null,
    caloriesKcal: null,
    reportedEffort: null,
    trainer: false,
    onlyYou: false,
  });
  expect(JSON.stringify(result)).not.toMatch(/sensitive|private|Untrusted|instructions|latlng/);
  expect(activitySummary({ ...fake, sport_type: "Untrusted" }, 18, "UTC")?.summary.sport).toBe("Other");
  expect(activitySummary({ ...fake, private: true }, 18, "UTC")).toBeNull();
  expect(activitySummary({ ...fake, visibility: "only_me" }, 18, "UTC")).toBeNull();
  expect(
    activitySummary({ ...fake, average_heartrate: 123, has_heartrate: false }, 18, "UTC")?.summary.meanBpm,
  ).toBeNull();
});
it("paginates to exhaustion, filters time bounds and replaces repeat identifiers", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce([fake])
    .mockResolvedValueOnce([
      { ...fake, distance: 5021 },
      { ...fake, id: 902, start_date: "2026-06-29T08:30:00Z" },
    ])
    .mockResolvedValueOnce([]);
  const rows = await activityWindow(get, 18, "UTC", from, until);
  expect(rows).toHaveLength(1);
  expect(rows[0].summary.metres).toBe(5021);
  expect(get).toHaveBeenCalledTimes(3);
  expect(get.mock.calls[2][0]).toContain("&page=3");
});
it("rejects mixed athlete pages, truncated responses and invalid clocks as a unit", async () => {
  await expect(
    activityWindow(async () => [fake, { ...fake, athlete: { id: 19 } }], 18, "UTC", from, until),
  ).rejects.toThrow(/owner/);
  await expect(activityWindow(async () => [fake], 18, "UTC", from, until)).rejects.toThrow(/Incomplete/);
  await expect(
    activityWindow(async () => [{ ...fake, start_date: "yesterday" }], 18, "UTC", from, until),
  ).rejects.toThrow();
});
it("keeps a separate commute and flags overlapping rides and same-day manual gym logs", () => {
  const a = activitySummary(fake, 18, "UTC")!;
  const start = a.startedAt.toISOString();
  const row = { day: a.day, start, summary: a.summary };
  const rows = reconcile(
    [
      row,
      { ...row, start: new Date(+a.startedAt - 17000000).toISOString() },
      { ...row, summary: { ...row.summary, sport: "WeightTraining" } },
    ],
    [
      { day: a.day, kind: "cycle", source: "TrainerDay", start: +a.startedAt + 150000, seconds: 1800 },
      { day: a.day, kind: "strength", source: "Coach" },
    ],
  );
  expect(rows.map((r) => r.possibleDuplicateOf)).toEqual([null, "TrainerDay", "Coach"]);
  expect(reconcile([row, row], []).map((r) => r.possibleDuplicateOf)).toEqual([null, "Strava"]);
});
