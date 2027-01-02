import { it, expect } from "vitest";
import { Encoder, type Encodable, type EventMesg, type RecordMesg } from "@garmin/fitsdk";
import { decodeFit, decodeTcx, pack, unpack } from "@/cycling/files";
import { analyse } from "@/cycling/analysis";
import { type Trace, zoneSchema, annotationSchema, querySchema } from "@/cycling/model";
import { type Ride } from "@/domain/cycling";
const origin = new Date("2031-06-11T07:30:00Z");
const header = { startedAt: origin, minutes: 1, ftp: 190, rpe: 4 };
const time = (i: number) => new Date(+origin + 1000 * i);
function recording(n = 600): Trace {
  return {
    source: "simulator",
    origin: origin.toISOString(),
    step: 1,
    warnings: [],
    pauses: [],
    laps: [],
    rpe: 3,
    ratingScale: "1 to 5",
    ftp: 200,
    samples: Array.from({ length: n }, (_, t) => ({
      t,
      w: 150,
      hr: 125,
      rpm: 90,
      m: null,
      mps: null,
      targetW: null,
      targetRpm: null,
    })),
  };
}
const ride: Ride = {
  ftpWatts: 200,
  groups: [
    {
      repeats: 2,
      cues: [],
      steps: [
        { kind: "warmup", name: "Roll", seconds: 30, startPct: 30 },
        { kind: "effort", name: "Press", seconds: 90, startPct: 75, rpm: 90 },
        { kind: "recovery", name: "Easy", seconds: 150, startPct: 35 },
      ],
    },
  ],
};
function structured() {
  const r = recording(540);
  for (const s of r.samples) {
    const t = s.t % 270;
    s.w = t < 30 ? 60 : t < 120 ? 150 : 70;
    s.hr =
      t < 40
        ? 100
        : t < 120
          ? Math.min(140, 105 + (t - 40) * 2)
          : t < 130
            ? 141 + t - 120
            : 150 - Math.floor((t - 129) / 3);
  }
  return r;
}
it("round-trips whitelisted FIT samples, including real zero and timer events", () => {
  const e = new Encoder();
  for (let t = 0; t < 60; t++) {
    if ([0, 12, 20].includes(t))
      e.writeMesg({
        mesgNum: 21,
        timestamp: time(t),
        event: "timer",
        eventType: t === 12 ? "stopAll" : "start",
      } as Encodable<EventMesg>);
    e.writeMesg({
      mesgNum: 20,
      timestamp: time(t),
      power: t,
      heartRate: t ? 125 : undefined,
      cadence: 78,
      distance: t * 4,
      speed: 4,
      positionLat: 1245678,
    } as Encodable<RecordMesg>);
  }
  const data = e.close(),
    a = decodeFit(data, header),
    s = pack(a);
  expect(unpack(s.packed)).toEqual(a);
  expect(a.samples[0]).toMatchObject({ t: 0, w: 0, hr: null, rpm: 78 });
  expect(a.samples[12]).toMatchObject({ mps: 4, m: 48 });
  expect(a.pauses).toEqual([[12, 20]]);
  expect(JSON.stringify(a)).not.toContain("position");
  expect(analyse(a, ride, []).report.timerSeconds).toBe(52);
  data[48] ^= 4;
  expect(() => decodeFit(data, header)).toThrow();
});
it("accepts TCX namespaces, preserves cadence gaps and excludes routes", () => {
  const xml =
    '<Activity><Lap StartTime="' +
    time(0).toISOString() +
    '"><Track>' +
    [0, 3, 6, 12]
      .map(
        (t) =>
          "<Trackpoint><Time>" +
          time(t).toISOString() +
          "</Time><HeartRateBpm><Value>111</Value></HeartRateBpm><Extensions><ns:TPX><ns:Watts>124</ns:Watts><ns:Speed>7</ns:Speed></ns:TPX></Extensions><LatitudeDegrees>51.54321</LatitudeDegrees></Trackpoint>",
      )
      .join("") +
    "</Track></Lap></Activity>";
  const a = decodeTcx(Buffer.from(xml), header);
  expect(a.step).toBe(3);
  expect(a.samples[2]).toMatchObject({ w: 124, mps: 7, t: 6, hr: 111, rpm: null });
  expect(JSON.stringify(a)).not.toContain("51.54321");
  expect(analyse(a, undefined, []).report.power.seconds).toBe(12);
  expect(() => decodeTcx(Buffer.from("<!DOCTYPE x>" + xml), header)).toThrow();
  expect(() => decodeTcx(Buffer.from(xml), { ...header, startedAt: time(400) })).toThrow();
});
it("weights seconds, zones and sustained effort, suppressing incomplete load", () => {
  const a = recording(1200);
  for (const p of a.samples.slice(600)) p.hr = 135;
  const r = analyse(a, undefined, [], { zones: { hr: [130], watts: [100, 150] } }).report;
  expect(r.powerLoad).toMatchObject({ np: 150, if: 0.75, tss: 18.75 });
  expect(r.zones.hr?.seconds).toEqual([600, 600]);
  expect(r.zones.power?.seconds).toEqual([0, 0, 1200]);
  expect(r.drift?.decouplingPct).toBeCloseTo(7.41);
  a.samples.splice(20, 6);
  const b = analyse(a, ride, []).report;
  expect(b.power.seconds).toBe(1194);
  expect(b.powerLoad.np).toBeNull();
  expect(b.drift).toBeNull();
  expect(b.suitableForTrend).toBe(false);
  expect(analyse(recording(599), undefined, []).report.powerLoad.np).toBeNull();
});
it("uses distinct end and post-effort clocks, checks recovery load and preserves gaps", () => {
  const a = structured(),
    read = () =>
      JSON.parse(JSON.stringify(analyse(a, ride, [], { view: "intervals", interval: 2 }).select())).steps[0];
  const s = read();
  expect(s.response.seconds).toBe(10);
  expect(s.hr).toMatchObject({ start: 100, end: 140, max: 140 });
  expect(s.recovery).toMatchObject({ latePeak: { after: 9, hr: 150 }, type: "active", watts: 70, rpm: 90 });
  expect(s.recovery.fromEnd.map((v: { after: number }) => v.after)).toEqual([30, 60, 90, 120]);
  expect(s.recovery.fromEnd[0]).toMatchObject({ drop: -3, observedAt: 150 });
  expect(s.recovery.fromPeak[0]).toMatchObject({ drop: 10, observedAt: 159 });
  expect(analyse(a, ride, []).report.compare?.errorChange).toBe(0);
  for (const p of a.samples.slice(120, 270)) {
    p.w = 0;
    p.rpm = 0;
  }
  expect(read().recovery.type).toBe("passive");
  expect(read().recovery.fromEnd[0].drop).toBeNull();
  a.samples[170].hr = null;
  expect(analyse(a, ride, [], { view: "quality" }).select()).toMatchObject({
    flags: expect.arrayContaining(["HR gap", "possible stop or coasting"]),
  });
});
it("returns bounded raw samples, marks affected intervals and reports comparable blocks", () => {
  const a = structured(),
    notes = [annotationSchema.parse({ kind: "equipment", note: "Slipped pedal", start: 75, end: 80 })];
  const q = analyse(a, ride, notes, { view: "samples", start: 72, end: 88, limit: 4 });
  expect(q.select()).toMatchObject({ rows: expect.any(Array), nextStart: 76 });
  expect(q.report.efforts[0].usable).toBe(false);
  expect(q.report.efforts[1].usable).toBe(true);
  expect(q.report.compare).toBeNull();
  expect(analyse(a, ride, [], { view: "chart", limit: 10 }).select()).toMatchObject({ binSeconds: 54 });
  expect(analyse(recording(), undefined, [], { atHr: 125, atPower: 150 }).report).toMatchObject({
    hrAtPower: { mean: 125 },
    powerAtHr: { mean: 150 },
  });
  expect(zoneSchema.safeParse({ hr: [130, 100] }).success).toBe(false);
  expect(querySchema.safeParse({ limit: 251 }).success).toBe(false);
  expect(
    annotationSchema.safeParse({
      kind: "effort",
      note: "Calm",
      rating: { min: 1, max: 5, value: 6, meaning: "Easy" },
    }).success,
  ).toBe(false);
});
it("flags an abrupt HR jump and separates a confirmed passive rest from an unplanned interruption", () => {
  const a = structured();
  a.samples[40].hr = 147;
  const invalid = analyse(a, ride, [], { view: "intervals", interval: 2 }).select();
  expect(invalid).toMatchObject({ steps: [{ usable: false, response: null, flags: ["HR discontinuity"] }] });
  const b = structured();
  for (const p of b.samples.slice(120, 270)) {
    p.w = 0;
    p.rpm = 0;
  }
  expect(
    analyse(b, ride, [{ kind: "passive", start: 120, end: 270, note: "Confirmed seated recovery" }], {
      view: "intervals",
      interval: 2,
    }).select(),
  ).toMatchObject({
    steps: [
      {
        recovery: {
          type: "passive",
          fromEnd: expect.arrayContaining([expect.objectContaining({ after: 60, drop: 7 })]),
        },
      },
    ],
  });
});
it("keeps a stop of unknown timing out of comparisons without discarding measured performance", () => {
  const a = structured();
  const report = analyse(a, ride, [{ kind: "interruption", note: "Had to leave the bike" }]).report;
  expect(report.suitableForTrend).toBe(false);
  expect(report.efforts[0].actualW).toBe(150);
  expect(report.warnings.join(" ")).toContain("provisional");
  const q = analyse(a, ride, [], { view: "range", start: 480, end: 540 }).select();
  expect(q).toMatchObject({ seconds: 60, power: { mean: 70 }, drift: null });
});
it("counts target changes separately from performance changes and keeps timing inside the recovery", () => {
  const a = structured();
  const next: Ride = {
    ftpWatts: 200,
    groups: [0, 1].map((i) => ({
      repeats: 1,
      cues: [],
      steps: ride.groups[0].steps.map((s) =>
        s.kind === "effort" ? { ...s, startPct: s.startPct + i * 5 } : s,
      ),
    })),
  };
  for (const p of a.samples.slice(300, 390)) p.w = 160;
  const b = analyse(a, next, []);
  expect(b.report.compare).toMatchObject({ powerChange: 10, targetChange: 10, errorChange: 0 });
  const cut = analyse({ ...a, samples: a.samples.slice(0, 235) }, next, [], {
    view: "intervals",
    interval: 2,
  });
  expect(cut.select()).toMatchObject({
    steps: [
      {
        recovery: {
          fromEnd: expect.arrayContaining([
            expect.objectContaining({ after: 120, drop: null, observedAt: null }),
          ]),
        },
      },
    ],
  });
});
it("returns a valid stress estimate for a continuous steady hour at FTP", () => {
  const a = recording(3600);
  a.ftp = 150;
  expect(analyse(a, undefined, []).report.powerLoad).toEqual({ np: 150, if: 1, tss: 100 });
});
