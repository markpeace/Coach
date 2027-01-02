import { expandRide, type Ride } from "@/domain/cycling";
import {
  type Trace,
  type Reading,
  type Annotation,
  type Query,
  type Zones,
  round,
  mean,
  numbers,
  diff,
} from "./model";

type Frame = {
  t: number;
  u: number;
  sample: Reading | null;
  target: number | null;
  cadence: number | null;
  flags: string[];
};
type Window = { kind: string; name: string; start: number; end: number };
type Signal = "hr" | "w" | "rpm";
function values(a: Frame[], k: Signal) {
  return numbers(a.map((f) => f.sample?.[k]));
}
const avg = (a: Frame[], k: Signal) => mean(values(a, k));
function stats(a: number[]) {
  const average = mean(a);
  if (average == null) return { mean: null, max: null, cvPct: null, seconds: 0 };
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - average) ** 2, 0) / a.length);
  return {
    mean: average,
    max: Math.max(...a),
    cvPct: average > 0 ? round((100 * sd) / average) : null,
    seconds: a.length,
  };
}
const bad = (f: Frame) => f.flags.some((s) => s !== "cadence gap" && s !== "HR gap");
const clean = (a: Frame[]) =>
  a.length > 0 &&
  !a.some(bad) &&
  values(a, "hr").length >= a.length * 0.95 &&
  values(a, "w").length >= a.length * 0.95;
const reasons = (a: Frame[]) => [...new Set(a.flatMap((f) => f.flags))];
function intervals(a: Frame[], fn: (f: Frame) => boolean) {
  const out: [number, number][] = [];
  for (const f of a)
    if (fn(f)) {
      const last = out.at(-1);
      if (last && last[1] === f.t) last[1]++;
      else out.push([f.t, f.t + 1]);
    }
  return out;
}
function prepare(trace: Trace, ride: Ride | undefined, notes: Annotation[]) {
  const plan = ride ? expandRide(ride) : [];
  const spacing = Math.min(5, trace.step),
    rows = trace.samples;
  const elapsed = rows.at(-1)!.t + spacing;
  const active: Frame[] = [],
    wall: Frame[] = [];
  let i = 0,
    j = 0,
    k = 0,
    u = 0;
  const hasHr = rows.some((p) => p.hr != null),
    hasRpm = rows.some((p) => p.rpm != null);
  for (let t = 0; t < elapsed; t++) {
    while (i + 1 < rows.length && rows[i + 1].t <= t) i++;
    while (j < plan.length && plan[j].end <= u) j++;
    while (k < trace.pauses.length && trace.pauses[k][1] <= t) k++;
    const paused = k < trace.pauses.length && trace.pauses[k][0] <= t;
    const s = paused ? undefined : plan[j],
      p = rows[i],
      sample = p.t <= t && t - p.t < spacing ? p : null;
    const target = s
      ? round(((s.startPct + ((s.endPct - s.startPct) * (u - s.start)) / s.seconds) * ride!.ftpWatts) / 100)
      : null;
    const flags: string[] = [];
    if (paused) flags.push("timer paused");
    if (!sample) flags.push("recording gap");
    else {
      if (sample.hr == null && hasHr) flags.push("HR gap");
      if (sample.w == null) flags.push("power gap");
      if (sample.rpm == null && hasRpm) flags.push("cadence gap");
      if (
        sample.t === t &&
        i > 0 &&
        p.hr != null &&
        rows[i - 1].hr != null &&
        t - rows[i - 1].t <= 3 &&
        Math.abs(p.hr - rows[i - 1].hr!) > 20
      )
        flags.push("HR discontinuity");
    }
    for (const n of notes)
      if (
        n.start != null &&
        n.end != null &&
        t >= n.start &&
        t < n.end &&
        n.kind !== "effort" &&
        n.kind !== "passive"
      )
        flags.push("reported " + n.kind);
    const f = { t, u, sample, target, cadence: s?.rpm ?? null, flags };
    wall.push(f);
    if (!paused) {
      if (t && wall[t - 1].flags.includes("timer paused")) flags.push("timer restart");
      active.push(f);
      u++;
    }
  }
  // Zero pairs may be coasting or a genuine stop. Never turn them into a pause.
  for (const [a, b] of intervals(
    active,
    (f) => f.sample?.w === 0 && (f.sample.rpm === 0 || f.sample.rpm == null),
  )) {
    if (
      b - a >= 5 &&
      !notes.some((n) => n.kind === "passive" && n.start != null && n.start <= a && n.end! >= b)
    )
      for (let t = a; t < b; t++) wall[t].flags.push("possible stop or coasting");
  }
  const timing =
    trace.step > 5 ||
    trace.warnings.includes("File and list start times differ") ||
    (trace.warnings.includes("Recording differs from reported duration") &&
      intervals(active, (f) => !f.sample).some(([a, b]) => b - a >= 5));
  if (timing) for (const f of active) f.flags.push("uncertain clock alignment");
  return { wall, active, plan, timing };
}
function energy(a: Frame[], ftp: number | null) {
  const p = values(a, "w");
  if (
    p.length < 600 ||
    p.length !== a.length ||
    a.some((f) => f.flags.includes("uncertain clock alignment") || f.flags.includes("timer restart"))
  )
    return { np: null, if: null, tss: null, reason: "Need 10 continuous minutes of complete, aligned power" };
  let roll = 0,
    sum = 0;
  for (let i = 0; i < p.length; i++) {
    roll += p[i] - (p[i - 30] ?? 0);
    if (i >= 29) sum += (roll / 30) ** 4;
  }
  const np = (sum / (p.length - 29)) ** 0.25;
  return {
    np: round(np),
    if: ftp ? round(np / ftp) : null,
    tss: ftp ? round((p.length * (np / ftp) ** 2) / 36) : null,
  };
}
function zoneCounts(a: Frame[], k: Signal, edges?: number[]) {
  if (!edges) return null;
  const counts: number[] = Array(edges.length + 1).fill(0);
  const data = values(a, k);
  for (const v of data) counts[edges.filter((x) => v >= x).length]++;
  return { lowerInclusive: [0, ...edges], seconds: counts, unknown: a.length - data.length };
}
function drift(a: Frame[]) {
  const cv = stats(values(a, "w")).cvPct;
  if (
    a.length < 1200 ||
    !clean(a) ||
    cv == null ||
    cv > 5 ||
    values(a, "hr").length !== a.length ||
    values(a, "w").length !== a.length
  )
    return null;
  const middle = Math.floor(a.length / 2),
    early = a.slice(0, middle),
    late = a.slice(middle);
  const ratio = (v: Frame[]) => avg(v, "w")! / avg(v, "hr")!;
  if (ratio(early) <= 0 || Math.abs(avg(early, "w")! - avg(late, "w")!) / avg(early, "w")! > 0.03)
    return null;
  return {
    earlyWPerBeat: round(ratio(early)),
    lateWPerBeat: round(ratio(late)),
    decouplingPct: round(100 * (1 - ratio(late) / ratio(early))),
  };
}
const at = (a: Frame[], i: number) => a.at(i)?.sample?.hr ?? null;
function basics(a: Frame[]) {
  const power = stats(values(a, "w")),
    cadence = stats(values(a, "rpm")),
    hr = stats(values(a, "hr"));
  const pairs = a.filter((f) => f.target != null && f.sample?.w != null),
    cp = a.filter((f) => f.cadence != null && f.sample?.rpm != null);
  const deltaW = pairs.map((f) => f.sample!.w! - f.target!);
  return {
    seconds: a.length,
    power,
    cadence,
    hr: { ...hr, start: at(a, 0), end: at(a, -1) },
    targetW: mean(numbers(a.map((f) => f.target))),
    targetRpm: mean(numbers(a.map((f) => f.cadence))),
    deltaW: mean(deltaW),
    meanAbsoluteErrorW: mean(deltaW.map(Math.abs)),
    deltaRpm: mean(cp.map((f) => f.sample!.rpm! - f.cadence!)),
    flags: reasons(a),
  };
}
function response(a: Frame[], prev: Frame[]) {
  const base = avg(prev, "hr"),
    from = avg(prev, "w"),
    to = avg(a.slice(0, 15), "w");
  if (
    !clean(a) ||
    !clean(prev) ||
    prev.length < 10 ||
    base == null ||
    from == null ||
    to == null ||
    to - from < 5
  )
    return null;
  let run = 0;
  for (let i = 0; i < a.length; i++) {
    run = (at(a, i) ?? 0) >= base + 5 ? run + 1 : 0;
    if (run === 5) return { baseline: base, seconds: i - 4 };
  }
  return { baseline: base, seconds: null };
}
function recovery(work: Frame[], rest: Frame[], step: number) {
  if (!rest.length || !work.length) return null;
  const end = at(work, -1),
    watts = avg(rest, "w"),
    rpm = avg(rest, "rpm");
  const type =
    values(rest, "w").length < rest.length * 0.9 || values(rest, "rpm").length < rest.length * 0.9
      ? "unknown"
      : rest.filter((f) => (f.sample?.w ?? 0) > 5 && (f.sample?.rpm ?? 0) > 15).length >= rest.length * 0.8
        ? "active"
        : rest.filter((f) => f.sample?.w === 0 && f.sample.rpm === 0).length >= rest.length * 0.9
          ? "passive"
          : "mixed";
  const tail = work.slice(-15),
    first = rest.slice(0, 30);
  const peak = stats(values(first, "hr")).max;
  const peakIndex =
    peak != null && end != null && peak > end ? first.findIndex((f) => f.sample?.hr === peak) : -1;
  const start = rest[0].t;
  function points(index: number, reference: number | null) {
    return [30, 60, 90, 120].map((after) => {
      const pos = index + after;
      // A point on the boundary is the final available second inside this recovery.
      const f = pos <= rest.length ? rest[Math.min(pos, rest.length - 1)] : null;
      const hr = f?.sample?.hr ?? null;
      const piece = rest.slice(0, pos + 1);
      const compromised =
        !clean(tail) ||
        !clean(piece) ||
        !f ||
        reference == null ||
        hr == null ||
        start !== work.at(-1)!.t + 1 ||
        f.t - start > pos ||
        Math.abs(f.sample!.t - start - pos) > step;
      return { after, observedAt: f?.sample?.t ?? null, hr, drop: compromised ? null : diff(reference, hr) };
    });
  }
  const falling = diff(avg(tail, "w"), avg(first, "w"));
  return {
    type,
    seconds: rest.length,
    watts,
    rpm,
    flags: reasons(rest),
    observedReductionW: falling,
    effortEndHr: end,
    latePeak:
      peakIndex >= 0
        ? {
            hr: peak,
            after: peakIndex,
            observedAt: first[peakIndex].sample!.t,
            credible: clean(tail) && clean(first) && falling != null && falling > 0,
          }
        : null,
    fromEnd: points(0, end),
    fromPeak: peakIndex >= 0 ? points(peakIndex, peak) : null,
  };
}
function windows(plan: Window[]) {
  const out: Window[] = [];
  plan.forEach((s, i) => {
    const last = out.at(-1);
    if (s.kind === "effort") {
      if (last && plan[i - 1]?.kind === "effort") last.end = s.end;
      else out.push({ name: "Effort " + (out.length + 1), kind: "effort", start: s.start, end: s.end });
    }
  });
  return out;
}
function segment(active: Frame[], s: Window, next: Window | undefined, step: number) {
  const a = active.slice(s.start, s.end),
    before = active.slice(Math.max(0, s.start - 15), s.start);
  const rest =
    next && ["recovery", "cooldown"].includes(next.kind) && s.kind === "effort"
      ? active.slice(next.start, next.end)
      : [];
  const metrics = basics(a);
  const usable = a.length === s.end - s.start && clean(a);
  return {
    name: s.name,
    kind: s.kind,
    start: s.start,
    end: s.end,
    elapsedStart: a[0]?.t ?? null,
    elapsedLast: a.at(-1)?.t ?? null,
    usable,
    ...metrics,
    response: usable ? response(a, before) : null,
    recovery: recovery(a, rest, step),
    drift: drift(a),
  };
}
function bands(a: Frame[], q: Query) {
  const atPower = q.atPower,
    atHr = q.atHr;
  const select = (key: Signal, goal: number, epsilon: number, other: Signal) => {
    const list: number[] = [];
    for (let i = 30; i + 30 <= a.length; i += 30) {
      const b = a.slice(i, i + 30),
        v = avg(b, key),
        w = avg(b, other);
      const prev = avg(a.slice(i - 30, i), key);
      if (
        clean(b) &&
        clean(a.slice(i - 30, i)) &&
        prev != null &&
        v != null &&
        w != null &&
        Math.abs(v - goal) <= epsilon &&
        Math.abs(prev - goal) <= epsilon &&
        (stats(values(b, "w")).cvPct ?? 100) <= 10
      )
        list.push(w);
    }
    return { blocks: list.length, mean: list.length >= 2 ? mean(list) : null };
  };
  return {
    hrAtPower: atPower ? select("w", atPower, 5, "hr") : null,
    powerAtHr: atHr ? select("hr", atHr, 3, "w") : null,
  };
}
export function analyse(
  trace: Trace,
  ride: Ride | undefined,
  notes: Annotation[],
  q: Query = {},
  zones: Zones = {},
) {
  const { wall, active, plan, timing } = prepare(trace, ride, notes);
  const ftp = trace.ftp ?? ride?.ftpWatts ?? null;
  const work = windows(plan);
  const efforts = work.map((s, i) => {
    const v = segment(
      active,
      s,
      plan.find((x) => x.start === s.end),
      trace.step,
    );
    const r = v.recovery;
    return {
      n: i + 1,
      start: v.start,
      end: v.end,
      elapsedStart: v.elapsedStart,
      usable: v.usable,
      targetW: v.targetW,
      actualW: v.power.mean,
      deltaW: v.deltaW,
      rpm: v.cadence.mean,
      meanHr: v.hr.mean,
      endHr: v.hr.end,
      peakHr: v.hr.max,
      flags: v.flags,
      recovery: r?.type ?? null,
      recoveryW: r?.watts ?? null,
      drop60: r?.fromEnd[1].drop ?? null,
    };
  });
  const first = efforts[0],
    last = efforts.at(-1);
  const compare =
    first &&
    last &&
    first !== last &&
    first.usable &&
    last.usable &&
    first.end - first.start === last.end - last.start
      ? {
          powerChange: diff(last.actualW, first.actualW),
          targetChange: diff(last.targetW, first.targetW),
          errorChange: diff(last.deltaW, first.deltaW),
          rpmChange: diff(last.rpm, first.rpm),
          hrChange: diff(last.meanHr, first.meanHr),
          drop60Change:
            first.recovery === last.recovery && Math.abs(diff(last.recoveryW, first.recoveryW) ?? 100) <= 5
              ? diff(last.drop60, first.drop60)
              : null,
          caution: "Compare targets, pedal rate, recovery load and rider comments before inferring fatigue.",
        }
      : null;
  const n = active.length,
    split = Math.floor(n / 2);
  const half = (a: Frame[]) => ({
    watts: avg(a, "w"),
    hr: avg(a, "hr"),
    rpm: avg(a, "rpm"),
    usable: clean(a),
  });
  const unlocated = notes.some(
    (n) => (n.kind === "equipment" || n.kind === "interruption") && n.start == null,
  );
  const base = {
    elapsedSeconds: wall.length,
    timerSeconds: n,
    planSeconds: plan.at(-1)?.end ?? null,
    step: trace.step,
    source: trace.source,
    clock: timing
      ? "Uncertain timer alignment. Inspect elapsed samples only."
      : "Elapsed seconds from file origin. Prescription uses timer seconds. Only explicit timer pauses stop the programme clock.",
    warnings: [
      ...trace.warnings,
      ...(unlocated ? ["Reported interruption without exact times. Treat comparisons as provisional."] : []),
    ],
    ftp,
    ftpSource: trace.ftp ? "recorded" : ride ? "effective prescription" : null,
    ftpMismatch: !!(trace.ftp && ride && ride.ftpWatts !== trace.ftp),
    rpe: trace.rpe,
    ratingScale: trace.ratingScale,
    intervals: plan.length,
    effortCount: work.length,
  };
  const cuts = {
    hr: q.zones?.hr ?? zones.hr,
    watts:
      q.zones?.watts ??
      zones.watts ??
      (ftp ? [0.55, 0.75, 0.9, 1.05, 1.2, 1.5].map((p) => round(ftp * p)) : undefined),
  };
  const measures = (a: Frame[]) => ({
    ...basics(a),
    powerLoad: energy(a, ftp),
    drift: drift(a),
    zones: { hr: zoneCounts(a, "hr", cuts.hr), power: zoneCounts(a, "w", cuts.watts) },
  });
  const whole = measures(active);
  const report = {
    ...base,
    ...whole,
    early: half(active.slice(0, split)),
    late: half(active.slice(split)),
    efforts: efforts.slice(0, 10),
    compare,
    ...bands(active, q),
    suitableForTrend:
      !unlocated &&
      !(trace.ftp && ride && trace.ftp !== ride.ftpWatts) &&
      !timing &&
      clean(active) &&
      !notes.some((n) => n.kind === "discomfort") &&
      (!ride || Math.abs(n - (plan.at(-1)?.end ?? 0)) <= 5),
  };
  function select() {
    const { view = "summary", start = 0, end = wall.length } = q;
    if (view === "summary") return report;
    if (view === "intervals") {
      const i = (q.interval ?? 1) - 1,
        limit = Math.min(8, q.limit ?? (q.interval ? 1 : 6));
      return {
        count: plan.length,
        steps: plan.slice(i, i + limit).map((s, j) => ({
          number: i + j + 1,
          group: s.group,
          pass: s.pass,
          step: s.step,
          prescribed: {
            fromW: round((s.startPct * ride!.ftpWatts) / 100),
            toW: round((s.endPct * ride!.ftpWatts) / 100),
            rpm: s.rpm ?? null,
          },
          ...segment(active, s, plan[i + j + 1], trace.step),
        })),
        next: i + limit < plan.length ? i + limit + 1 : null,
      };
    }
    if (view === "quality") {
      const flags = reasons(wall);
      const spans = flags
        .flatMap((flag) =>
          intervals(wall, (f) => f.flags.includes(flag)).map(([start, end]) => ({ flag, start, end })),
        )
        .sort((a, b) => a.start - b.start);
      const index = q.offset ?? 0,
        limit = Math.min(q.limit ?? 30, 100);
      return {
        flags,
        windows: spans.slice(index, index + limit),
        next: index + limit < spans.length ? index + limit : null,
        total: spans.length,
        pauses: trace.pauses.slice(0, 64),
        fileLapStarts: trace.laps.slice(0, 64),
        warnings: base.warnings,
      };
    }
    if (view === "range") {
      const a = wall.slice(start, end);
      return {
        start,
        end: Math.min(wall.length, end),
        pausedSeconds: a.filter((f) => f.flags.includes("timer paused")).length,
        ...measures(a.filter((f) => !f.flags.includes("timer paused"))),
      };
    }
    const rows = trace.samples.filter((s) => s.t >= start && s.t < end);
    const limit = q.limit ?? (view === "chart" ? 180 : 90);
    if (view === "samples") {
      return {
        columns: [
          "elapsed",
          "hr",
          "watts",
          "rpm",
          "m/s",
          "metres",
          "fileW",
          "fileRpm",
          "planW",
          "planRpm",
          "timer",
          "flags",
        ],
        origin: trace.origin,
        rows: rows.slice(0, limit).map((s) => {
          const f = wall[s.t];
          return [
            s.t,
            s.hr,
            s.w,
            s.rpm,
            s.mps,
            s.m,
            s.targetW,
            s.targetRpm,
            f.target,
            f.cadence,
            f.u,
            f.flags,
          ];
        }),
        nextStart: rows[limit]?.t ?? null,
      };
    }
    const span = Math.min(end, wall.length) - start,
      width = Math.max(1, Math.ceil(span / limit));
    const bins = [];
    for (let t = start; t < Math.min(end, wall.length); t += width) {
      const b = wall.slice(t, Math.min(t + width, end));
      const p = values(b, "w"),
        h = values(b, "hr");
      bins.push([
        t,
        mean(p),
        mean(h),
        avg(b, "rpm"),
        mean(numbers(b.map((f) => f.target))),
        mean(numbers(b.map((f) => f.cadence))),
        h.length ? Math.min(...h) : null,
        h.length ? Math.max(...h) : null,
        p.length ? Math.min(...p) : null,
        p.length ? Math.max(...p) : null,
        reasons(b),
      ]);
    }
    return {
      binSeconds: width,
      columns: [
        "elapsed",
        "watts",
        "hr",
        "rpm",
        "planW",
        "planRpm",
        "hrMin",
        "hrMax",
        "wMin",
        "wMax",
        "flags",
      ],
      bins,
      description:
        "Mean of observed seconds in each bin. Gaps are null. Do not bridge flagged sections. Use samples for exact readings.",
    };
  }
  return { report, select };
}
