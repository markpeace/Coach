import { describe, expect, it } from "vitest";
import { collectStamps, type Fact } from "../src/domain/stamps";
import { entrySchema, key } from "../src/domain/everyday";

const date = "2027-01-15";
const id = "5237a38a-147a-46b1-9e3b-d57df15f9162";
const moment = { id, date, kind: "moment", activity: "walk", retired: false };
const facts: Fact[] = [
  { date: "2027-01-01", kind: "walk" },
  { date: "2027-01-04", kind: "rest" },
  { date: "2027-01-14", kind: "run" },
  { date: "2027-01-14", kind: "win" },
  { date: "2027-01-15", kind: "learn" },
  { date: "2027-01-15", kind: "record" },
  { date: "2027-01-15", kind: "review" },
];
describe("Coach stamp book", () => {
  it("keeps the same earnings regardless of replay, order or a long gap", () => {
    const stamps = collectStamps(facts, date);
    expect(collectStamps([...facts, ...facts].reverse(), "2027-09-30")).toEqual(stamps);
    expect(stamps.map((s) => s.id).sort()).toEqual([
      "learn",
      "mix",
      "move",
      "pause",
      "record",
      "return",
      "review",
      "rhythm",
      "win",
    ]);
    expect(stamps.find((s) => s.id === "rhythm")?.date).toBe("2027-01-14");
  });
  it("awards neither empty days nor future entries and counts distinct local days", () => {
    expect(collectStamps([], "2027-02-01")).toEqual([]);
    expect(collectStamps(facts, "2026-12-31")).toEqual([]);
    const same = collectStamps(
      facts.map((f) => ({ ...f, date })),
      date,
    );
    expect(same.some((a) => a.id === "rhythm" || a.id === "return")).toBe(false);
    const feb = facts.map((f) => ({ ...f, date: f.date.replace("01-", "02-") }));
    expect(collectStamps([...facts, ...feb], "2027-02-28").filter((a) => a.id === "rhythm")).toHaveLength(
      2,
    );
    expect(
      collectStamps(
        facts.filter((f) => f.kind !== "run"),
        date,
      ).some((a) => a.id === "mix"),
    ).toBe(false);
  });
  it("allows deliberate rest, keeps an honest journal and does not accept self-awarded stamps", () => {
    expect(key(entrySchema.parse(moment))).toBe("moment:" + id);
    expect(entrySchema.safeParse({ ...moment, activity: "rest", minutes: 10 }).success).toBe(false);
    expect(entrySchema.safeParse({ ...moment, activity: "win" }).success).toBe(false);
    expect(entrySchema.safeParse({ ...moment, award: "move" }).success).toBe(false);
    expect(key(entrySchema.parse({ kind: "recognition", enabled: false }))).toBe("recognition");
  });
});
