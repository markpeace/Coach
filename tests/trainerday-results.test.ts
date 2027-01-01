import { it, vi, expect, afterEach } from "vitest";
import { readRides, comparison } from "@/integrations/trainerday-results";
import { provider } from "@/integrations/trainerday-oauth";
vi.mock("@/integrations/trainerday-oauth", async (original) => ({
  ...(await original<typeof import("@/integrations/trainerday-oauth")>()),
  provider: vi.fn(),
}));
afterEach(() => {
  vi.resetAllMocks();
});
const access = {
  headers: { Authorization: "fixture" },
  account: "fixture",
  username: "rider",
  userId: "14",
  ftp: 180,
};
const read = () =>
  readRides(access, new Date("2027-07-02T12:00:00Z"), new Date("2027-07-03T19:00:00Z"), "Europe/London");
const row = {
  id: crypto.randomUUID(),
  userId: 14,
  sportType: "Indoor Cycling",
  durationMinutes: 25,
  startDateUTC: "2027-07-02T23:15:00Z",
  averageWatts: 128,
  averageRpm: 0,
  averageBpm: 0,
};
it("uses rider-local summer dates, excludes pre-consent data, other sports and unknown sensors", async () => {
  const data = [
    row,
    { ...row, id: crypto.randomUUID(), sportType: "Run" },
    { ...row, id: crypto.randomUUID(), startDateUTC: "2027-07-02T11:55:00Z" },
    { ...row, id: crypto.randomUUID(), durationMinutes: 0 },
  ];
  vi.mocked(provider).mockResolvedValueOnce(Response.json({ count: 4, pages: 1, data }));
  const result = await read();
  expect(result.skipped).toBe(1);
  expect(result.items).toHaveLength(1);
  expect(result.items[0]).toMatchObject({
    day: "2027-07-03",
    result: { averageHeartRate: null, averageCadence: null, averagePower: 128 },
  });
  const plan = {
    modality: "cycle",
    date: "2027-07-03",
    title: "Rolling",
    intendedStimulus: "Endurance",
    key: "hill",
    durationMinutes: 30,
    prescription: {
      durationMinutes: 30,
      intensity: "easy",
      ride: {
        ftpWatts: 200,
        groups: [
          {
            repeats: 2,
            cues: [],
            steps: [
              { name: "A", kind: "effort", seconds: 300, startPct: 70, endPct: 90, rpm: 90 },
              { name: "B", kind: "recovery", seconds: 600, startPct: 50 },
            ],
          },
        ],
      },
    },
  };
  expect(comparison(plan, result.items[0].result)).toMatchObject({
    deltaMinutes: -5,
    targetWatts: 120,
    targetRpm: null,
  });
});
it("refuses an incomplete page and never substitutes the calendar or a file", async () => {
  vi.mocked(provider)
    .mockResolvedValueOnce(Response.json({ count: 2, pages: 2, data: [row] }))
    .mockResolvedValueOnce(Response.json({ count: 2, pages: 2, data: [] }));
  await expect(read()).rejects.toThrow(/incomplete/);
  expect(vi.mocked(provider).mock.calls.every(([path]) => path.startsWith("/api/v2/activities?"))).toBe(true);
});
