// Provider adapters discard coordinates, device identity, names and arbitrary extensions.
import { Decoder, Stream } from "@garmin/fitsdk";
import { SaxesParser } from "saxes";
import { gzipSync, gunzipSync } from "node:zlib";
import type { Reading, Trace, Pause, TraceInfo } from "./model";

type Raw = Partial<Reading> & { t: number };
export type Header = { startedAt: Date; ftp: number | null; rpe: number | null; minutes: number };
const stamp = (v?: unknown) => (v instanceof Date ? +v : NaN);
const valid = (v: number | null | undefined, max: number, min = 0) =>
  v != null && Number.isFinite(v) && v >= min && v <= max ? v : null;
const channels = ["hr", "w", "rpm", "mps", "m", "targetW", "targetRpm"] as const;
function normalise(
  source: string,
  header: Header,
  data: Raw[],
  originMs: number,
  events: [number, boolean][],
  laps: number[],
): Trace {
  if (data.length < 2 || data.length > 86402) throw Error("size");
  const warnings = new Set<string>();
  const first = data[0].t;
  if (!Number.isFinite(first) || Math.abs(first - +header.startedAt) > 300000) throw Error("time");
  // Exported timer origin wins. An export can contain just the time stamps of its records.
  if (!Number.isFinite(originMs) || originMs > first + 999 || first - originMs > 300000) {
    originMs = first;
    warnings.add("First sample used as export origin");
  }
  if (Math.abs(originMs - +header.startedAt) > 3000) warnings.add("File and list start times differ");
  const second = (t: number) => Math.round((t - originMs) / 1000);
  const samples: Reading[] = [],
    steps: number[] = [];
  for (const r of data) {
    const t = second(r.t);
    const prev = samples.at(-1);
    if (!Number.isFinite(t) || t < 0 || t > 86400 || (prev && prev.t > t)) throw Error("clock");
    if (prev?.t === t) {
      warnings.add("Duplicate seconds, earliest sample retained");
      continue;
    }
    if (prev) steps.push(t - prev.t);
    const a = {
      t,
      hr: valid(r.hr, 250, 20),
      w: valid(r.w, 4000),
      rpm: valid(r.rpm, 260),
      mps: valid(r.mps, 100),
      m: valid(r.m, 3000000),
      targetW: valid(r.targetW, 4000),
      targetRpm: valid(r.targetRpm, 260),
    };
    if (channels.some((k) => r[k] != null && a[k] == null))
      warnings.add("Invalid channel values mapped to missing");
    samples.push(a);
  }
  if (!steps.length || !samples.some((x) => x.w != null || x.hr != null || x.rpm != null))
    throw Error("missing");
  const step = steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)];
  const last = samples.at(-1)!.t;
  if (step > 30) warnings.add("Sparse recording");
  const pauses: Pause[] = [];
  let start: number | undefined;
  for (const [ms, on] of events) {
    const t = second(ms);
    if (!Number.isFinite(t) || t < 0 || t > last + 1) continue;
    if (!on) start ??= t;
    else if (start != null) {
      if (t > start) pauses.push([start, t]);
      start = undefined;
    }
  }
  if (start != null && last - start > step) pauses.push([start, last + 1]);
  const elapsed = last + step - pauses.reduce((s, [a, b]) => s + b - a, 0);
  if (Math.abs(header.minutes * 60 - elapsed) > Math.max(5, step * 2))
    warnings.add("Recording differs from reported duration");
  return {
    source,
    origin: new Date(originMs).toISOString(),
    samples,
    pauses,
    laps: [...new Set(laps.map(second).filter((t) => t >= 0 && t <= last))],
    step,
    warnings: [...warnings],
    ftp: header.ftp,
    rpe: header.rpe,
    ratingScale: "TrainerDay API 1–10. Check which scale the rider saw before comparing.",
  };
}

export function decodeFit(b: Uint8Array, h: Header) {
  const decoder = new Decoder(Stream.fromByteArray(b));
  if (!decoder.isFIT() || !decoder.checkIntegrity()) throw Error("invalid FIT");
  const { messages: m, errors } = decoder.read({
    convertDateTimesToDates: true,
    convertTypesToStrings: true,
    applyScaleAndOffset: true,
  });
  if (errors.length || (m.sessionMesgs?.length ?? 0) > 1) throw Error("unusable FIT");
  const records: Raw[] = [];
  for (const p of m.recordMesgs ?? []) {
    const extra = p as { targetPower?: number; targetCadence?: number };
    records.push({
      t: stamp(p.timestamp),
      w: p.power,
      hr: p.heartRate,
      rpm: p.cadence,
      mps: p.enhancedSpeed ?? p.speed,
      m: p.distance,
      targetW: extra.targetPower,
      targetRpm: extra.targetCadence,
    });
  }
  const events: [number, boolean][] = [];
  for (const p of m.eventMesgs ?? []) {
    if (p.event !== "timer") continue;
    if (p.eventType === "start" || String(p.eventType).startsWith("stop"))
      events.push([stamp(p.timestamp), p.eventType === "start"]);
  }
  const laps = (m.lapMesgs ?? []).map((l) => stamp(l.startTime));
  return normalise(
    "TrainerDay FIT",
    h,
    records,
    stamp(m.sessionMesgs?.[0]?.startTime ?? m.lapMesgs?.[0]?.startTime),
    events,
    laps,
  );
}

export function decodeTcx(b: Uint8Array, h: Header) {
  const document = new TextDecoder("utf-8", { fatal: true }).decode(b);
  if (/<!DOCTYPE|<!ENTITY/i.test(document)) throw Error("Unsupported XML");
  const parser = new SaxesParser();
  const data: Raw[] = [],
    laps: number[] = [],
    tags: string[] = [];
  let current: Raw | undefined,
    content = "",
    activities = 0,
    origin = NaN;
  const fields: Record<string, keyof Reading> = {
    watts: "w",
    power: "w",
    cadence: "rpm",
    speed: "mps",
    distancemeters: "m",
    targetpower: "targetW",
    targetwatts: "targetW",
    targetcadence: "targetRpm",
  };
  parser.on("opentag", (tag) => {
    const key = tag.name.split(":").pop()!.toLowerCase();
    if (tags.length > 64) throw Error("XML depth");
    tags.push(key);
    content = "";
    if (key === "activity" && ++activities > 1) throw Error("Multiple rides");
    if (key === "lap") laps.push(Date.parse(tag.attributes.StartTime));
    if (key === "trackpoint") current = { t: NaN };
  });
  parser.on("text", (v) => {
    content += v;
  });
  parser.on("closetag", () => {
    const key = tags.pop()!,
      s = content.trim();
    if (current) {
      if (key === "time") current.t = Date.parse(s);
      if (key === "value" && tags.at(-1) === "heartratebpm" && s) current.hr = Number(s);
      if (Object.hasOwn(fields, key) && s) current[fields[key]] = Number(s);
      if (key === "trackpoint") {
        data.push(current);
        current = undefined;
      }
    } else if (key === "id" && tags.at(-1) === "activity") origin = Date.parse(s);
    content = "";
  });
  parser.write(document).close();
  if (activities !== 1) throw Error("Invalid activity");
  return normalise("TrainerDay TCX", h, data, Number.isFinite(laps[0]) ? laps[0] : origin, [], laps);
}
export function pack(t: Trace) {
  const packed = gzipSync(JSON.stringify(t)).toString("base64");
  const info: TraceInfo = {
    source: t.source,
    origin: t.origin,
    step: t.step,
    count: t.samples.length,
    last: t.samples.at(-1)!.t,
    channels: channels.filter((k) => t.samples.some((p) => p[k] != null)),
    warnings: t.warnings,
    bytes: packed.length,
  };
  return { packed, info };
}
export function unpack(text: string): Trace {
  return JSON.parse(
    gunzipSync(Buffer.from(text, "base64"), { maxOutputLength: 24 * 1024 * 1024 }).toString(),
  );
}
