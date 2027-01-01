import { describe, it, expect } from "vitest";
import { acceptedRide, expandRide, rideSchema } from "../src/domain/cycling";
import { planPayloadSchema } from "../src/domain/contracts";
import { lockDraft } from "../src/domain/invariants";
import { coachingView, compareRide } from "../src/domain/ride-evidence";
import { readActivity, differences, calendarCandidate } from "../src/integrations/trainerday";
import { RideLab, asCalendar } from "../local/ride/lab";
import {
  draft,
  route,
  rideKey,
  connection as owner,
  secondRider,
  recording,
  nextDate,
  firstDate,
} from "../local/ride/fiction";
import { readXml } from "./ride-xml";

const other = { ...owner, athlete: secondRider };
const ready = () => {
  const lab = new RideLab(readXml);
  lab.send(owner, 1);
  return lab;
};
describe("Agreed ride", () => {
  it("preserves the repeated segments, distinct cues, last recovery and both ramp directions", () => {
    const ride = acceptedRide(lockDraft(draft(), 1), rideKey, 1, 200);
    const blocks = ride.steps;
    const notes = blocks.flatMap((s) => s.notes.map((n) => [s.start + n.timeOffset, n.text]));
    expect(blocks).toHaveLength(14);
    expect(ride.seconds).toBe(1800);
    expect(notes).toHaveLength(43);
    expect(notes[0][0]).toBe(15);
    expect(notes.at(-1)?.[0]).toBe(1782);
    expect(new Set(notes.map((n) => n[1])).size).toBe(43);
    expect(blocks[1]).toMatchObject({ start: 300, rpm: 84, startPct: 68 });
    expect(blocks[12]).toMatchObject({ kind: "recovery", end: 1560 });
    expect(blocks[13]).toMatchObject({ startPct: 55, endPct: 40, end: 1800 });
    const candidate = calendarCandidate(ride);
    expect(candidate.rampChecks).toEqual([
      { step: 1, from: 45, to: 62 },
      { step: 14, from: 55, to: 40 },
    ]);
    expect(candidate.preferred).toBe("private-zwo");
    expect(candidate.inline.embedWorkout.workoutBlocks[1].segments[0]).toMatchObject({
      controlMode: "erg",
      durationValue: 120,
      targets: [
        { min: 68, type: "primary" },
        { min: 84, type: "cadence" },
      ],
    });
    expect(
      candidate.inline.embedWorkout.workoutBlocks.flatMap((b) =>
        b.segments[0].notes.map((n) => [b.start + n.timeOffset, n.text]),
      ),
    ).toEqual(notes);
    expect(differences(ride, asCalendar(ride, readXml))).toEqual([]);
  });
  it("survives XML punctuation in names and cues", () => {
    const ride = new RideLab(readXml).current;
    ride.title = 'A & B <test> "x"';
    ride.steps[2].notes[0].text = 'It\'s the "A" < B & C ride 🚲';
    expect(differences(ride, asCalendar(ride, readXml))).toEqual([]);
  });
  it("reports dropped cues, changed cadence, reordered or flat ramps and unverified direction", () => {
    const ride = new RideLab(readXml).current;
    const changed = asCalendar(ride, readXml);
    changed.steps[0].directionKnown = false;
    changed.steps[1].rpm = 88;
    changed.steps[0].notes.shift();
    changed.steps[13].endPct = 55;
    const diff = differences(ride, changed).join(" ");
    for (const clue of ["Step 2 · rpm", "cue at 15s", "Step 14 · endPct", "ramp direction"])
      expect(diff).toContain(clue);
    expect(differences(ride, {})).toHaveLength(1);
  });
  it("keeps previous unstructured rides readable without auto-prescribing", () => {
    const baseline = draft();
    const session = baseline.payload.sessions[0];
    if (session.modality === "cycle") delete session.prescription.ride;
    expect(planPayloadSchema.safeParse(baseline.payload).success).toBe(true);
    expect(() => acceptedRide(lockDraft(baseline, 1), rideKey, 1, 200)).toThrow(/structured/);
  });
  it("requires a current cycling prescription and consistent FTP and duration", () => {
    const lab = new RideLab(readXml);
    expect(() => acceptedRide(draft(), rideKey, 1, 200)).toThrow(/agreed/);
    expect(() => lab.send(owner, 2)).toThrow(/agreed/);
    expect(() => lab.send({ ...owner, ftp: 215 }, 1)).toThrow(/FTP/);
    expect(lab.calendar).toHaveLength(0);
    const { payload } = draft();
    payload.sessions[0].durationMinutes = 35;
    expect(planPayloadSchema.safeParse(payload).success).toBe(false);
  });
  it.each([{ offset: 300 }, { offset: -1 }, { step: 2 }, { pass: 2 }, { text: "\u0003" }])(
    "rejects invalid cues %o",
    (patch) => {
      const r = route();
      Object.assign(r.groups[0].cues[0], patch);
      expect(rideSchema.safeParse(r).success).toBe(false);
    },
  );
  it("bounds expansion and refuses two prompts at once", () => {
    const r = route();
    r.groups[1].repeats = 100;
    expect(() => expandRide(r)).toThrow();
    const q = route();
    q.groups[1].cues.push(q.groups[1].cues[0]);
    expect(() => expandRide(q)).toThrow();
  });
});
describe("Calendar simulation", () => {
  it("recovers a lost reply and moves the same event without mutating history", () => {
    const lab = new RideLab(readXml);
    expect(lab.send(owner, 1, true)).toBe("uncertain");
    expect(lab.send(owner, 1)).toBe("verified");
    expect(lab.send(owner, 1)).toBe("already_sent");
    const id = lab.calendar[0].id;
    lab.move(owner, nextDate);
    expect(lab.send(owner, 2, true)).toBe("uncertain");
    expect(lab.send(owner, 2)).toBe("verified");
    expect(lab.writes).toBe(2);
    expect(lab.delivered.map((d) => d.ride.date)).toEqual([firstDate, nextDate]);
    expect(lab.baseline.payload.sessions[0].date).toBe(firstDate);
    expect(lab.calendar).toMatchObject([{ id, body: { date: nextDate }, completed: false }]);
    expect(lab.actuals).toHaveLength(0);
  });
  it("stops on external edits and on an unresolved send", () => {
    const lab = ready();
    lab.calendar[0].body.steps[2].rpm = 24;
    expect(() => lab.move(owner, nextDate)).toThrow(/externally/);
    const lost = new RideLab(readXml);
    lost.send(owner, 1, true);
    lost.calendar = [];
    expect(lost.send(owner, 1)).toBe("review");
    expect(lost.writes).toBe(1);
  });
  it("will not infer ownership from similar existing events", () => {
    const lab = new RideLab(readXml);
    lab.calendar = ready().calendar;
    expect(lab.send(owner, 1)).toBe("review");
    expect(lab.writes).toBe(0);
  });
  it("refuses edits after a completed ride and prevents a second send", () => {
    const lab = ready();
    lab.receive(owner, recording(lab.current));
    expect(() => lab.move(owner, nextDate)).toThrow();
    expect(() => lab.send(owner, 1)).toThrow();
  });
});
describe("Return and disclosure", () => {
  it.each(["complete", "short", "long", "no_hr", "no_streams"] as const)(
    "retrieves %s once and preserves athlete feedback",
    (mode) => {
      const lab = ready();
      const source = recording(lab.current, mode);
      lab.manual(owner, { difficulty: "hard", note: "Own words" });
      expect(lab.receive(owner, source)).toBe("imported");
      expect(lab.receive(owner, source)).toBe("already_imported");
      expect(lab.actuals).toHaveLength(1);
      expect(lab.actuals[0].feedback?.note).toBe("Own words");
      const c = lab.actuals[0].comparison!;
      expect(c.duration).toBe(mode === "short" ? "shorter" : mode === "long" ? "longer" : "as_planned");
      if (mode === "short") expect(c.steps).toHaveLength(13);
      if (mode === "no_hr") {
        expect(c.bpm).toBeNull();
        expect(c.steps?.[0].bpm).toEqual({ mean: null, secondsObserved: 0 });
      }
      if (mode === "no_streams") expect(c.steps).toBeNull();
      if (mode === "complete")
        expect(c.steps?.filter((x) => x.plannedSeconds === 60).map((x) => x.watts.mean)).toEqual([
          148, 151, 149,
        ]);
    },
  );
  it("excludes originals, identifiers and unknown sources from the chat view", () => {
    const lab = ready(),
      record = recording(lab.current);
    Object.assign(record.raw, { route: "sensitive", accessToken: "private", notes: "private", gps: [1, 2] });
    lab.receive(owner, record);
    expect(lab.view(owner)).toBeNull();
    const s = lab.view(owner, "summary");
    expect(Object.keys(s!).sort()).toEqual([
      "ftpMatches",
      "meanBpm",
      "meanRpm",
      "meanWatts",
      "plannedSeconds",
      "recordedSeconds",
    ]);
    const c = lab.actuals[0].comparison!;
    for (const source of ["strava", "unknown", "trainerday"] as const) {
      expect(
        coachingView(c, { source, grant: "intervals", consent: "intervals", connected: true }),
      ).toBeNull();
    }
    expect(
      coachingView(c, { source: "fictional", grant: "summary", consent: "intervals", connected: true }),
    ).toEqual(s);
    expect(JSON.stringify(lab.view(owner, "intervals"))).not.toMatch(
      /sensitive|private|route|userId|activityId|activeSecond"|accessToken/,
    );
    expect(JSON.stringify(lab.actuals)).not.toMatch(/sensitive|private|gps/);
  });
  it("rejects unverified origin, crossed identities and late traffic", () => {
    const lab = ready(),
      input = recording(lab.current);
    expect(() => lab.receive(other, input)).toThrow();
    expect(() => lab.send(other, 1)).toThrow();
    expect(() => lab.receive(owner, { ...input, source: "strava" })).toThrow();
    expect(() => lab.receive(owner, recording(lab.current, "complete", 555))).toThrow(/different account/);
    expect(() => lab.view(other, "summary")).toThrow();
    lab.disconnect(owner);
    expect(() => lab.receive(owner, input)).toThrow();
    expect(() => lab.view(owner, "intervals")).toThrow();
    expect(() => lab.send(owner, 1)).toThrow();
    expect(lab.actuals).toHaveLength(0);
  });
  it("uses the linked rider timezone at midnight, independently of the viewing device", () => {
    const lab = new RideLab(readXml, { ...owner, zone: "Asia/Tokyo" });
    lab.send(owner, 1);
    const input = recording(lab.current);
    input.raw.startDateUTC = "2027-01-06T23:55:00Z";
    expect(lab.receive(owner, input)).toBe("imported");
    const uk = ready();
    expect(uk.receive(owner, input)).toBe("review");
  });
  it("asks about ambiguous or unplanned activities with no new actual", () => {
    const lab = ready(),
      input = recording(lab.current);
    lab.calendar.push({ ...structuredClone(lab.calendar[0]), id: "ambiguous" });
    expect(lab.receive(owner, input)).toBe("review");
    expect(lab.actuals).toHaveLength(0);
    input.raw.name = "Different ride";
    expect(lab.receive(owner, input)).toBe("review");
  });
  it("distinguishes zero values, missing readings, skipped steps, conflicting FTP and invalid time samples", () => {
    const ride = ready().current;
    const input = recording(ride);
    const r = readActivity(input.raw, owner.account);
    const samples = [
      { activeSecond: 0, watts: 0, bpm: null, rpm: null },
      { activeSecond: 6, watts: null, bpm: null, rpm: null },
    ];
    const comparison = compareRide(ride, r, samples, "active-time");
    expect(comparison.steps?.[0].watts).toEqual({ mean: 0, secondsObserved: 1 });
    expect(comparison.steps?.[1].watts.mean).toBeNull();
    expect(compareRide(ride, r, input.samples, "unknown").steps).toBeNull();
    expect(compareRide(ride, { ...r, ftp: 203 }, input.samples, "active-time").steps).toBeNull();
    expect(() => compareRide(ride, r, [samples[1], samples[0]], "active-time")).toThrow();
  });
});
