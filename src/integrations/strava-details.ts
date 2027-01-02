import "server-only";
import { z } from "zod";
import { activitySummary } from "./strava-activities";
import type { Link } from "./strava-oauth";

const stream = z.object({ data: z.array(z.number().nullable()).max(200000) });
const inputs = z.object({
  time: stream,
  watts: stream.optional(),
  heartrate: stream.optional(),
  cadence: stream.optional(),
  velocity_smooth: stream.optional(),
  moving: z.object({ data: z.array(z.boolean()).max(200000) }).optional(),
});
type Sensor = { sum: number; covered: number; peak: number | null };
const newSensor = (): Sensor => ({ sum: 0, covered: 0, peak: null });
function add(a: Sensor, n: number | null | undefined, seconds: number, min: number, max: number) {
  if (n == null || n < min || n > max) return;
  a.sum += n * seconds;
  a.covered += seconds;
  a.peak = Math.max(a.peak ?? n, n);
}
const result = (s: Sensor) => ({
  mean: s.covered ? Math.round((s.sum / s.covered) * 100) / 100 : null,
  peak: s.peak,
  seconds: s.covered,
});
// Only short, timestamped intervals contribute. Keep real zeros for coasting.
// Do not interpolate across dropouts, or guess HR from a calorie estimate.
export function intervals(raw: unknown, duration: number, minutes = 5, allowHeart = true) {
  const parsed = inputs.safeParse(raw);
  if (!parsed.success || duration <= 0) return null;
  const d = parsed.data,
    t = d.time.data;
  if (
    t.length < 2 ||
    (d.moving && d.moving.data.length !== t.length) ||
    t.some(
      (v, i) => v === null || v < 0 || v > duration + 1 || !Number.isInteger(v) || (i > 0 && v <= t[i - 1]!),
    )
  )
    return null;
  const width = Math.max(minutes * 60, Math.ceil(duration / 60 / 60) * 60);
  const bins = Array.from({ length: Math.ceil(duration / width) }, (_, i) => ({
    start: i * width,
    end: Math.min(duration, (i + 1) * width),
    heart: newSensor(),
    power: newSensor(),
    cadence: newSensor(),
    speed: newSensor(),
  }));
  const sample = (key: "watts" | "heartrate" | "cadence" | "velocity_smooth", i: number) =>
    d[key]?.data.length === t.length ? d[key]!.data[i] : null;
  for (let i = 0; i < t.length - 1; i++) {
    const a = t[i]!,
      b = t[i + 1]!;
    if (b - a > 10 || (d.moving?.data.length === t.length && !d.moving.data[i])) continue;
    let now = a;
    while (now < b && now < duration) {
      const bin = bins[Math.floor(now / width)];
      const seconds = Math.min(b, bin.end) - now;
      if (allowHeart) add(bin.heart, sample("heartrate", i), seconds, 20, 260);
      add(bin.power, sample("watts", i), seconds, 0, 5000);
      add(bin.cadence, sample("cadence", i), seconds, 0, 400);
      add(bin.speed, sample("velocity_smooth", i), seconds, 0, 150);
      now += seconds;
    }
  }
  if (!bins.some((b) => b.heart.covered || b.power.covered || b.speed.covered || b.cadence.covered))
    return null;
  return {
    binMinutes: width / 60,
    excludesRecordedStops: d.moving?.data.length === t.length,
    windows: bins.map((b) => ({
      fromSecond: b.start,
      toSecond: b.end,
      bpm: result(b.heart),
      watts: result(b.power),
      cadence: result(b.cadence),
      speedMps: result(b.speed),
    })),
  };
}
export async function readDetail(
  get: (path: string) => Promise<unknown>,
  l: Link,
  owner: number,
  zone: string,
  providerId: number,
  binMinutes?: number,
) {
  const path = "/api/v3/activities/" + providerId;
  const raw = await get(path + "?include_all_efforts=false");
  if (raw === null) return null;
  const record = activitySummary(raw, owner, zone, l.includePrivate);
  if (!record) return null;
  if (record.providerId !== providerId) throw Error("Wrong activity");
  const heart =
    (raw as { has_heartrate?: boolean }).has_heartrate !== false &&
    !(raw as { heartrate_opt_out?: boolean }).heartrate_opt_out;
  const keys = heart
    ? "time,moving,watts,cadence,velocity_smooth,heartrate"
    : "time,moving,watts,cadence,velocity_smooth";
  const data = record.summary.manual ? null : await get(path + "/streams?keys=" + keys + "&key_by_type=true");
  return { record, series: data ? intervals(data, record.summary.elapsedSeconds, binMinutes, heart) : null };
}
