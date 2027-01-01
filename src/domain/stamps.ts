import { z } from "zod";

export const activities = {
  strength: "Strength",
  cycle: "Ride",
  run: "Run",
  walk: "Walk",
  other: "Other activity",
  rest: "Rest",
  win: "Small win",
} as const;

const note = (limit: number) => z.string().trim().min(1).max(limit);
const id = z.uuid();
const number = z.int().positive();
const ink = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const point = z.number().min(0).max(100);

// The model draws. The renderer only accepts a bounded sequence of absolute
// drawing commands, never markup, styles, remote resources or executable text.
function validPath(d: string) {
  if (!/^M[MLQCZ\d .,\-]+$/.test(d)) return false;
  const commands = d.match(/[MLQCZ][^MLQCZ]*/g) ?? [];
  if (commands.length < 2 || commands.length > 32) return false;
  let draws = false;
  for (const part of commands) {
    const op = part[0];
    const count = op === "C" ? 6 : op === "Q" ? 4 : op === "Z" ? 0 : 2;
    if (op !== "Z" && op !== "M") draws = true;
    const body = part.slice(1).trim();
    if (op === "Z") {
      if (body) return false;
      continue;
    }
    const points = body.split(/ *, *| +/);
    if (
      points.length !== count ||
      points.some((p) => !/^-?\d{1,3}(\.\d{1,2})?$/.test(p) || Number(p) < -25 || Number(p) > 125)
    )
      return false;
  }
  return draws;
}
const paint = { ink, stroke: z.number().min(0.25).max(12).optional() };
export const artSchema = z.strictObject({
  background: ink,
  caption: note(12).regex(/^[A-Za-z0-9 .&'!-]+$/),
  alt: note(180),
  layers: z
    .array(
      z.union([
        z.strictObject({ ...paint, x: point, y: point, r: z.number().positive().max(80) }),
        z.strictObject({
          ...paint,
          path: note(360).refine(validPath, "Use absolute M L Q C Z with one command per segment"),
        }),
      ]),
    )
    .min(1)
    .max(24),
});
export type Artwork = z.infer<typeof artSchema>;

export const motivation = z.strictObject({
  kind: z.literal("motivation"),
  style: z.enum(["mixed", "invitations", "surprises"]),
  preferences: note(400).optional(),
});
export const trail = z.strictObject({
  kind: z.literal("trail"),
  id,
  title: note(60),
  why: note(240),
  status: z.enum(["offered", "active", "paused", "closed"]),
  quiet: z.boolean(),
  step: number,
  invitation: note(240),
  criterion: note(240),
  feedback: note(350).optional(),
});
const source = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("entry"), key: note(100), version: number }),
  z.strictObject({ type: z.literal("workout"), id }),
  z.strictObject({ type: z.literal("review"), id }),
]);
export const stamp = z.strictObject({
  kind: z.literal("stamp"),
  id,
  title: note(48),
  inscription: note(350),
  series: note(60).optional(),
  art: artSchema,
  source,
  forStep: z.strictObject({ trailId: id, step: number, version: number }).optional(),
  feedback: note(240).optional(),
  retired: z.boolean(),
});
export type Stamp = z.infer<typeof stamp>;
export type Trail = z.infer<typeof trail>;
export type Award = Pick<Stamp, "id" | "title" | "inscription" | "series" | "art"> & { date: string };
export type Invitation = Pick<Trail, "id" | "title" | "why" | "status" | "invitation"> & {
  awarded: boolean;
};

export function sourceKey(s: Stamp["source"]) {
  return s.type + ":" + (s.type === "entry" ? s.key : s.id);
}
