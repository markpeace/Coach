import { describe, expect, it } from "vitest";
import { entrySchema, key } from "../src/domain/everyday";
import { artSchema, sourceKey } from "../src/domain/stamps";
import { COACH_BEHAVIOURAL_CONTRACT as guide } from "../src/mcp/coach-context";

const date = "2026-12-01";
const id = "5237a38a-147a-46b1-9e3b-d57df15f9162";
const moment = { id, date, kind: "moment", activity: "walk", retired: false };
const art = {
  background: "#393841",
  caption: "MIST",
  alt: "A misty morning",
  layers: [{ ink: "#bafefa", path: "M 2 70 Q 45 50 100 74 L 100 100 L 2 100 Z" }],
};
const stamp = {
  kind: "stamp",
  id,
  title: "Through the mist",
  source: { type: "entry", key: "moment:" + id, version: 1 },
  inscription: "You noticed the light.",
  art,
  retired: false,
};

describe("A coach-authored stamp book", () => {
  it("allows deliberate rest and keeps reports separate from awards", () => {
    expect(key(entrySchema.parse(moment))).toBe("moment:" + id);
    expect(entrySchema.safeParse({ ...moment, activity: "rest", minutes: 10 }).success).toBe(false);
    expect(entrySchema.safeParse({ ...moment, activity: "win" }).success).toBe(false);
    expect(entrySchema.safeParse({ ...moment, award: "move" }).success).toBe(false);
    expect(key(entrySchema.parse({ kind: "recognition", enabled: false }))).toBe("recognition");
    expect(key(entrySchema.parse({ kind: "motivation", style: "mixed" }))).toBe("motivation");
  });
  it("requires a reason, an evidence reference and an original bounded design", () => {
    expect(key(entrySchema.parse(stamp))).toBe("stamp:" + id);
    for (const bad of [
      { art: null },
      { inscription: " " },
      { date },
      { source: null },
      { source: { type: "entry", key: "x", version: 0 } },
      { forStep: { trailId: id, step: 0, version: 1 } },
    ]) {
      expect(entrySchema.safeParse({ ...stamp, ...bad }).success).toBe(false);
    }
    expect(sourceKey({ type: "entry", key: "x", version: 1 })).toBe(
      sourceKey({ type: "entry", key: "x", version: 2 }),
    );
  });
  it("rejects arbitrary resources, invalid geometry, unbounded paths and markup", () => {
    const layer = art.layers[0];
    for (const layers of [
      [],
      Array(25).fill(layer),
      [{ ...layer, href: "https://example.com" }],
      [{ ...layer, ink: "url(#example)" }],
      [{ ...layer, stroke: 0 }],
      [{ ink: "#ffffff", x: 5, y: 2, r: 1e9 }],
      ...[
        "<svg/>",
        "M2 3",
        "M 0 0 L 2",
        "M0 0 L500 1",
        "M0 0 L1 2 " + "Z".repeat(33),
        "M2 2 Q4,5 5 4Z;",
      ].map((path) => [{ ...layer, path }]),
    ]) {
      expect(artSchema.safeParse({ ...art, layers }).success).toBe(false);
    }
    expect(
      artSchema.safeParse({
        ...art,
        layers: [
          layer,
          { ink: "#fff888", x: 4, y: 9, r: 2 },
          { ink: "#123abc", stroke: 1, path: "M0 0 C4 5 5 7 8 9" },
        ],
      }).success,
    ).toBe(true);
  });
  it("supports named invitations without a fixed motif or a roadmap of spoilers", () => {
    const v = {
      kind: "trail",
      id,
      step: 1,
      title: "Slow streets",
      why: "Notice more",
      status: "active",
      quiet: false,
      invitation: "Choose a different street",
      criterion: "Tried a different route",
    };
    expect(key(entrySchema.parse(v))).toBe("trail:" + id);
    expect(entrySchema.safeParse({ ...v, step: 0 }).success).toBe(false);
    expect(entrySchema.safeParse({ ...v, upcoming: [stamp] }).success).toBe(false);
  });
  it("teaches every phase through the discoverable runtime", () => {
    const flow = guide.stampCoaching.join(" ");
    for (const term of [
      "fresh chat",
      "feedback",
      "surprise",
      "saveEveryday",
      "coach_get_stamp",
      "coach_get_today",
      "book.held",
      "Never reward",
      "retired true",
      "pause",
    ])
      expect(flow).toContain(term);
    for (const key of ["trail", "motivation", "stamp", "art", "source"])
      expect(guide.everydayEntryGuide).toHaveProperty(key);
  });
});
