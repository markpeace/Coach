import { z } from "zod";

export type Reading = {
  t: number; // elapsed seconds from file origin, independent of programme time
  hr: number | null;
  w: number | null;
  rpm: number | null;
  mps: number | null;
  m: number | null;
  targetW: number | null;
  targetRpm: number | null;
};
export type Pause = [number, number];
export type Trace = {
  source: string;
  origin: string;
  samples: Reading[];
  pauses: Pause[];
  laps: number[];
  step: number;
  warnings: string[];
  ftp: number | null;
  rpe: number | null;
  ratingScale: string;
};
const edges = (max: number) =>
  z
    .array(z.number().positive().max(max))
    .min(1)
    .max(12)
    .refine(
      (a) => a.every((v, i) => !i || v > a[i - 1]),
      "Use strictly increasing lower bounds for zones 2 onwards",
    );
export const zoneSchema = z.strictObject({ hr: edges(260).optional(), watts: edges(4000).optional() });
export type Zones = z.infer<typeof zoneSchema>;
const sec = z.int().min(0).max(86400);
export const annotationSchema = z
  .strictObject({
    kind: z.enum(["interruption", "equipment", "discomfort", "effort", "context", "passive"]),
    note: z.string().trim().min(1).max(350),
    start: sec.optional(),
    end: sec.optional(),
    rating: z
      .strictObject({
        value: z.number(),
        min: z.number(),
        max: z.number(),
        meaning: z.string().min(1).max(100),
      })
      .refine((r) => r.min < r.max && r.value >= r.min && r.value <= r.max)
      .optional(),
  })
  .refine((n) => (n.start == null ? n.end == null : n.end != null && n.start < n.end));
export type Annotation = z.infer<typeof annotationSchema>;
export const querySchema = z
  .strictObject({
    view: z.enum(["summary", "intervals", "samples", "chart", "quality", "range"]).optional(),
    start: sec.optional(),
    end: sec.optional(),
    interval: z.int().min(1).max(400).optional(),
    limit: z.int().min(1).max(250).optional(),
    zones: zoneSchema.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    atPower: z.number().min(10).max(2500).optional(),
    atHr: z.number().min(35).max(240).optional(),
    metricKeys: z
      .array(z.string().regex(/^[a-z0-9_]{1,50}$/))
      .max(4)
      .optional(),
    offset: z.int().min(0).max(10000).optional(),
  })
  .refine((q) => (q.end == null || q.end > (q.start ?? 0)) && (!q.from || !q.to || q.from <= q.to));
export type Query = z.infer<typeof querySchema>;
export type TraceInfo = {
  source: string;
  origin: string;
  step: number;
  count: number;
  last: number;
  channels: string[];
  warnings: string[];
  bytes: number;
};
export const round = (n: number) => Math.round(n * 100) / 100;
export const mean = (a: number[]) => (a.length ? round(a.reduce((s, v) => s + v, 0) / a.length) : null);
export const numbers = (a: (number | null | undefined)[]) =>
  a.filter((v): v is number => v != null && Number.isFinite(v));
export const diff = (a: number | null | undefined, b: number | null | undefined) =>
  a != null && b != null ? round(a - b) : null;
