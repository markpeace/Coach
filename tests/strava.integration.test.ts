import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { createCoachMcpHandler } from "@/mcp/server";
import { executeOperation } from "@/domain/service";
import { localClock } from "@/domain/everyday";
import {
  activate,
  begin,
  exchange,
  host,
  linkFor,
  grantId,
  unseal,
  type Grant,
} from "@/integrations/strava-oauth";
import { strava } from "@/integrations/strava-sync";
import { GET as cron } from "@/app/api/cron/strava/route";
import { GET as callback, POST as submit } from "@/app/api/strava/[step]/route";
import { NextRequest } from "next/server";

const pg = new PGlite(),
  database = drizzle(pg, { schema });
vi.mock("@/db/client", () => ({ db: () => database }));
const browser = "one-local-browser",
  secret = "fictional-client-secret",
  creds = { client_id: "123456", client_secret: secret };
const scope = "read,activity:read",
  owner = 61195,
  initial = new Date(Date.now() - 3600000);
const when = initial.toISOString(),
  date = localClock("Europe/London", initial).date;
const fake = {
  id: 20000000001,
  athlete: { id: owner },
  sport_type: "Ride",
  start_date: when,
  elapsed_time: 1800,
  moving_time: 1482,
  commute: true,
  average_heartrate: 118,
  distance: 7200,
  name: "fake private title",
  map: { polyline: "hidden path" },
};
let items = [fake],
  rotate = false,
  mode = "ok",
  signedIn = true,
  revoked = false;
vi.mock("@/lib/auth", () => ({ hasHouseholdSession: async () => signedIn }));
let one: string,
  two: string,
  req = 0;
let older: unknown[][] = [],
  failPage = 0;
const oldRide = {
  ...fake,
  id: 70991823,
  start_date: "2024-03-11T11:00:00Z",
  average_watts: 142,
  weighted_average_watts: 151,
  max_watts: 315,
  kilojoules: 251,
  device_watts: true,
  average_cadence: 82,
  max_heartrate: 166,
  average_speed: 7.2,
  max_speed: 9.3,
  trainer: true,
};
const fakeFetch = vi.fn(async (url: string, init: RequestInit) => {
  expect(init.cache).toBe("no-store");
  expect(init.redirect).toBe("error");
  const u = new URL(url);
  expect(u.origin).toBe("https://www.strava.com");
  expect(u.search).not.toMatch(/secret|token|access|refresh/);
  const headers = new Headers(init.headers);
  if (u.pathname === "/oauth/token") {
    const body = init.body as URLSearchParams;
    expect(body.get("client_secret")).toBe(secret);
    rotate = body.has("refresh_token");
    return Response.json({
      access_token: rotate ? "rotated-access" : "private-access",
      refresh_token: rotate ? "rotated-refresh" : "private-refresh",
      expires_at: Math.floor(Date.now() / 1000) + (rotate ? 21600 : 90),
      ...(!rotate ? { athlete: { id: owner } } : {}),
    });
  }
  if (u.pathname === "/oauth/revoke") {
    expect(headers.get("authorization")).toBe(
      "Basic " + Buffer.from(creds.client_id + ":" + secret).toString("base64"),
    );
    revoked = (init.body as URLSearchParams).get("token") === "rotated-refresh";
    return new Response(null, { status: 200 });
  }
  expect(headers.get("authorization")).toBe("Bearer rotated-access");
  if (u.pathname === "/api/v3/athlete")
    return Response.json({ id: mode === "different" ? owner + 1 : owner });
  if (u.pathname === "/api/v3/activities/" + oldRide.id) {
    if (mode === "missing") return new Response(null, { status: 404 });
    return Response.json({ ...oldRide, calories: 333, description: "secret notes" });
  }
  if (u.pathname === "/api/v3/activities/" + oldRide.id + "/streams") {
    if (mode === "no-stream") return new Response(null, { status: 403 });
    expect(u.searchParams.get("keys")).not.toMatch(/latlng/);
    expect(u.searchParams.get("key_by_type")).toBe("true");
    return Response.json({
      time: { data: [0, 1, 2, 3, 4, 301, 302, 303] },
      heartrate: { data: [102, 106, 110, 114, 119, 135, 141, 145] },
      watts: { data: [0, 200, 160, 120, 0, 200, 160, 100] },
      latlng: { data: [[1, 2]] },
    });
  }
  expect(u.pathname).toBe("/api/v3/athlete/activities");
  if (!u.searchParams.has("after")) {
    const n = Number(u.searchParams.get("page"));
    if (n === failPage) return new Response(null, { status: 503 });
    return Response.json(older[n - 1] ?? []);
  }
  if (mode === "limit")
    return new Response(null, {
      status: 429,
      headers: { "x-readratelimit-limit": "100,1000", "x-readratelimit-usage": "100,145" },
    });
  if (mode === "error") return new Response("secret provider data", { status: 503 });
  if (mode === "denied") return new Response(null, { status: 401 });
  return Response.json(u.searchParams.get("page") === "1" ? items : []);
});
beforeAll(async () => {
  for (const f of (await readdir("drizzle")).filter((f) => f.endsWith(".sql")).sort())
    await pg.exec(await readFile("drizzle/" + f, "utf8"));
  for (const [k, v] of Object.entries({
    VERCEL_ENV: "production",
    VERCEL_GIT_COMMIT_REF: "main",
    COACH_RUNTIME_ENV: "production",
    SESSION_SECRET: "a".repeat(40),
    CRON_SECRET: "e".repeat(30),
    GPT_ACTION_API_KEY: "x".repeat(32),
    DATABASE_URL: "postgresql://fiction@localhost/unused",
    HOUSEHOLD_PASSPHRASE: "test-only",
  }))
    vi.stubEnv(k, v);
  vi.stubGlobal("fetch", fakeFetch);
  const ids = await database
    .insert(schema.athletes)
    .values(["One", "Two"].map((name) => ({ name, displayName: name })))
    .returning({ id: schema.athletes.id });
  one = ids[0].id;
  two = ids[1].id;
}, 90000);
afterAll(async () => {
  await pg.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function mcp(name: string, args: Record<string, unknown>) {
  const handler = createCoachMcpHandler();
  const response = await handler.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++req,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );
  const text = await response.text();
  const parsed = JSON.parse(
    text
      .split("\n")
      .find((l) => l.startsWith("data:"))
      ?.slice(5) ?? text,
  );
  expect(parsed.result?.isError, text.slice(0, 280)).not.toBe(true);
  return parsed.result.structuredContent.data;
}
const write = (action: string, other = {}) =>
  mcp("coach_write", {
    athleteId: one,
    operation: "strava",
    action,
    idempotencyKey: crypto.randomUUID(),
    ...other,
  });
async function pair(id: string) {
  const u = await begin(id, creds, browser),
    s = u.searchParams.get("state")!;
  expect(u.searchParams.get("scope")).toBe(scope);
  expect(u.searchParams.get("redirect_uri")).toBe(host() + "/api/strava/callback");
  expect(u.href).not.toContain(secret);
  await expect(exchange(s, "wrong-browser", "code", scope)).rejects.toThrow();
  const p = await exchange(s, browser, "code", scope);
  await expect(exchange(s, browser, "code", scope)).rejects.toThrow();
  await expect(activate(p.confirm, "other-browser")).rejects.toThrow();
  await activate(p.confirm, browser);
  await expect(activate(p.confirm, browser)).rejects.toThrow();
}
const allow = () =>
  database
    .update(schema.stravaLinks)
    .set({ attemptedAt: null, retryAt: null })
    .where(eq(schema.stravaLinks.athleteId, one));
const request = (ok = true) =>
  new Request(host() + "/api/cron/strava", {
    headers: { authorization: "Bearer " + (ok ? process.env.CRON_SECRET : "invalid") },
  });
const step = (step: string) => ({ params: Promise.resolve({ step }) });
it("rejects cross-site setup, signed-out callbacks, wrong environments and excessive scopes", async () => {
  const req = new NextRequest(host() + "/api/strava/start", {
    method: "POST",
    headers: { origin: "https://unrelated.invalid" },
  });
  expect((await submit(req, step("start"))).status).toBe(403);
  signedIn = false;
  expect((await callback(new NextRequest(host() + "/api/strava/callback"), step("callback"))).status).toBe(
    403,
  );
  signedIn = true;
  vi.stubEnv("VERCEL_ENV", "preview");
  expect((await strava({ athleteId: one, action: "status" })).available).toBe(false);
  expect((await cron(request())).status).toBe(401);
  vi.stubEnv("VERCEL_ENV", "production");
  expect((await cron(request(false))).status).toBe(401);
  const u = await begin(one, creds, browser);
  await expect(
    exchange(u.searchParams.get("state")!, browser, "code", "activity:read,activity:write"),
  ).rejects.toThrow(/permissions/);
  expect(fakeFetch).not.toHaveBeenCalled();
});
it("binds profiles with a single-use approval and rotates an expiring grant without exposing credentials", async () => {
  await pair(one);
  expect((await strava({ athleteId: two, action: "status" })).connected).toBe(false);
  await expect(pair(two)).rejects.toThrow(/already linked/);
  await expect(
    executeOperation(
      { operation: "strava", action: "sync", athleteId: one, idempotencyKey: crypto.randomUUID() },
      false,
    ),
  ).rejects.toThrow(/profile/);
  const ctx = await mcp("coach_get_context", {});
  expect(JSON.stringify(ctx)).toContain("strava");
  const report = await write("sync");
  expect(report.result).toBe("checked");
  expect(report.feed.activities[0]).toMatchObject({
    day: date,
    possibleDuplicateOf: null,
    summary: { commute: true, meanBpm: 118 },
  });
  const link = (await linkFor(one))!;
  expect(unseal<Grant>(link.grantBox, grantId(link)).refresh).toBe("rotated-refresh");
  expect(JSON.stringify([report, link])).not.toMatch(
    /private title|hidden path|rotated-refresh|private-access|client-secret|20000000001/,
  );
  const count = fakeFetch.mock.calls.length;
  expect((await write("sync")).result).toBe("deferred");
  expect(fakeFetch).toHaveBeenCalledTimes(count);
});
it("reconciles a later TrainerDay result on a fresh read without making a shadow workout", async () => {
  const check = async () => mcp("coach_get_today", { athleteId: one, date });
  expect((await check()).stravaFeed.activities).toHaveLength(1);
  expect((await mcp("coach_get_today", { athleteId: two, date })).stravaFeed).toBeUndefined();
  expect(await executeOperation({ operation: "getToday", athleteId: one, date }, false)).not.toHaveProperty(
    "stravaFeed.activities",
  );
  await database.insert(schema.tdRides).values({
    athleteId: one,
    account: "x",
    sourceKey: "fiction",
    startedAt: initial,
    day: date,
    decision: "unplanned",
    result: {
      averageCadence: null,
      averageHeartRate: 124,
      averagePower: 108,
      maximumHeartRate: null,
      distanceKm: 7.2,
      durationMinutes: 30,
      reportedRpe: null,
    },
  });
  const day = await check();
  expect(day.stravaFeed.activities[0].possibleDuplicateOf).toBe("TrainerDay");
  const progress = await mcp("coach_get_progress", { athleteId: one, periodStart: date, periodEnd: date });
  expect(progress.stravaFeed.activities).toEqual(day.stravaFeed.activities);
  expect(progress.rideResults).toHaveLength(1);
  expect(await database.select().from(schema.workouts)).toHaveLength(0);
});
it("daily sync sees edits and deletion, handles throttling and hides stale evidence", async () => {
  items = [{ ...fake, distance: 8000 }];
  await allow();
  expect((await cron(request())).status).toBe(200);
  expect((await write("status")).feed.activities[0].summary.metres).toBe(8000);
  mode = "limit";
  await allow();
  const limited = await write("sync");
  expect(limited.result).toBe("failed");
  expect(limited.retryAt).toBeTruthy();
  expect(limited.feed.activities).toHaveLength(1);
  expect((await write("sync")).result).toBe("deferred");
  mode = "error";
  await allow();
  await database.update(schema.stravaLinks).set({ checkedAt: new Date(Date.now() - 38 * 3600000) });
  expect((await write("sync")).feed.activities).toHaveLength(0);
  expect((await linkFor(one))!.cacheBox).toBeNull();
  mode = "ok";
  await allow();
  items = [fake];
  expect((await write("sync")).feed.activities).toHaveLength(1);
  await allow();
  items = [];
  expect((await write("sync")).feed.activities).toEqual([]);
});
it("clears cached data on pause, prevents stale actions, resumes, and revokes locally and remotely", async () => {
  const status = await write("status");
  await expect(strava({ athleteId: one, action: "disconnect", confirm: "wrong" })).rejects.toThrow(/status/);
  const paused = await write("pause", { confirm: status.confirm });
  expect(paused.feed.active).toBe(false);
  expect((await linkFor(one))!.cacheBox).toBeNull();
  expect((await write("sync")).result).toBe("paused");
  await expect(strava({ athleteId: one, action: "resume", confirm: status.confirm })).rejects.toThrow();
  items = [fake];
  const resumed = await write("resume", { confirm: paused.confirm });
  expect(resumed.feed.activities).toHaveLength(1);
  expect((await write("disconnect", { confirm: resumed.confirm })).revoked).toBe(true);
  expect(revoked).toBe(true);
  expect(await linkFor(one)).toBeUndefined();
  expect(await database.select().from(schema.tdRides)).toHaveLength(1);
});
it("clears grants and snapshots if permission is lost or the account changes", async () => {
  for (const failure of ["different", "denied"]) {
    mode = failure;
    await pair(one);
    expect((await write("sync")).result).toBe("reconnect");
    expect(await linkFor(one)).toBeUndefined();
  }
});
it("follows the web redirect and requires explicit pairing before the first read", async () => {
  mode = "ok";
  function post(path: string, body: Record<string, string>, cookie = "") {
    return submit(
      new NextRequest(host() + "/api/strava/" + path, {
        method: "POST",
        headers: { origin: host(), cookie },
        body: new URLSearchParams(body),
      }),
      step(path),
    );
  }
  const noConsent = await post("start", { ...creds, athleteId: one });
  expect(noConsent.status).toBe(400);
  const res = await post("start", { ...creds, athleteId: one, consent: "personal" });
  expect(res.status).toBe(303);
  const url = new URL(res.headers.get("location")!);
  expect(url.origin).toBe("https://www.strava.com");
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  const next =
    host() +
    "/api/strava/callback?" +
    new URLSearchParams({ state: url.searchParams.get("state")!, scope, code: "sample" });
  const screen = await callback(new NextRequest(next, { headers: { cookie } }), step("callback"));
  const html = await screen.text();
  expect(screen.status).toBe(200);
  expect(html).not.toContain(secret);
  const confirm = html.match(/name="confirm" value="([^"]+)"/)![1];
  expect(await linkFor(one)).toBeUndefined();
  const good = await post("confirm", { confirm }, cookie);
  expect(await good.text()).toContain("Your activities are ready");
  expect((await post("confirm", { confirm }, cookie)).status).toBe(400);
  const current = await write("status");
  await database
    .update(schema.stravaLinks)
    .set({ cacheBox: "corrupt" })
    .where(eq(schema.stravaLinks.athleteId, one));
  const day = await mcp("coach_get_today", { athleteId: one, date });
  expect(day.stravaFeed.activities).toHaveLength(0);
  expect(day.stravaFeed.issue).toMatch(/snapshot/);
  await write("disconnect", { confirm: current.confirm });
});
it("imports multiple years, pauses on a failed page, resumes and uses saved metrics in fresh Coach reads", async () => {
  mode = "ok";
  items = [fake];
  await pair(one);
  const status = await write("status");
  await expect(strava({ athleteId: one, action: "importHistory", confirm: "wrong" })).rejects.toThrow(
    /status/,
  );
  const oldWalk = { ...oldRide, id: 442019, start_date: "2024-02-03T15:15:00Z", sport_type: "Walk" };
  const oldRun = { ...oldRide, id: 442018, start_date: "2023-05-19T05:15:00Z", sport_type: "Run" };
  const oldGym = { ...oldRide, id: 442017, start_date: "2022-06-12T11:00:00Z", sport_type: "WeightTraining" };
  const early = { ...oldWalk, id: 442011, start_date: "2018-07-12T11:00:00Z" };
  older = [[oldRide], [oldWalk], [oldRun], [oldGym], [early, { ...early, id: 442001, private: true }]];
  const initial = await write("importHistory", { confirm: status.confirm });
  expect(initial.result).toBe("checked");
  expect(initial.feed.history).toMatchObject({
    count: 5,
    inProgress: true,
    completedAt: null,
    includesPrivate: false,
  });
  expect(initial.feed.activities[0].possibleDuplicateOf).toBe("TrainerDay");
  expect((await linkFor(one))!.scanPage).toBe(5);
  failPage = 6;
  await allow();
  const fail = await write("sync");
  expect(fail.result).toBe("failed");
  expect(fail.feed.history.count).toBe(5);
  expect((await linkFor(one))!.scanPage).toBe(5);
  failPage = 0;
  await allow();
  expect((await cron(request())).status).toBe(200);
  const list = await write("history", { from: "2018-01-01", to: "2024-12-30", sport: "cycle" });
  expect(list.feed.history).toMatchObject({ count: 6, inProgress: false, oldest: "2018-07-12" });
  expect(list.feed.activities).toHaveLength(1);
  const found = list.feed.activities[0];
  expect(found.summary).toMatchObject({
    meanWatts: 142,
    peakWatts: 315,
    weightedWatts: 151,
    workKj: 251,
    meanCadence: 82,
    meanSpeedMps: 7.2,
    peakBpm: 166,
    trainer: true,
  });
  expect(JSON.stringify(list)).not.toMatch(/70991823|hidden path|private title/);
  const saved = await database.select().from(schema.stravaHistory);
  expect(JSON.stringify(saved)).not.toMatch(/70991823|meanWatts|WeightTraining|hidden path|private title/);
  const progress = await mcp("coach_get_progress", {
    athleteId: one,
    periodStart: "2024-03-11",
    periodEnd: "2024-03-17",
  });
  expect(progress.stravaFeed.activities[0].recordId).toBe(found.recordId);
  const planning = await mcp("coach_get_planning_context", { athleteId: one, weekStart: "2024-03-18" });
  expect(
    planning.stravaFeed.activities.some((a: { recordId: string }) => a.recordId === found.recordId),
  ).toBe(true);
  const day = await mcp("coach_get_today", { athleteId: one, date: "2018-07-12" });
  expect(day.stravaFeed.activities).toHaveLength(1);
  const detail = await write("inspect", { recordId: found.recordId });
  expect(detail.result).toBe("inspected");
  expect(detail.summary.caloriesKcal).toBe(333);
  mode = "no-stream";
  const summaryOnly = await write("inspect", { recordId: found.recordId });
  expect(summaryOnly.connected).toBe(true);
  expect(summaryOnly.series).toBeNull();
  expect(summaryOnly.summary.meanWatts).toBe(142);
  mode = "ok";
  expect(detail.series.windows[0].bpm).toEqual({ mean: 108, peak: 114, seconds: 4 });
  expect(detail.series.windows[0].watts.mean).toBe(120);
  expect(detail.series.windows[1].bpm.mean).toBe(138);
  expect(detail.series.windows[2].bpm.mean).toBeNull();
  expect(JSON.stringify(detail)).not.toMatch(/latlng|secret notes|70991823/);
  expect(await strava({ athleteId: two, action: "inspect", recordId: found.recordId })).toMatchObject({
    connected: false,
  });
  older = [[{ ...oldRide, average_watts: 157 }], [oldWalk, oldRun], [early]];
  await allow();
  await write("sync");
  const fixed = await write("history", { sport: "cycle", to: "2025-12-31" });
  expect(fixed.feed.history.count).toBe(5);
  expect(fixed.feed.activities[0].recordId).toBe(found.recordId);
  expect(fixed.feed.activities[0].summary.meanWatts).toBe(157);
  expect((await write("history", { sport: "strength" })).feed.activities).toEqual([]);
  mode = "missing";
  expect((await write("inspect", { recordId: found.recordId })).result).toBe("removed");
  expect((await write("history", { sport: "cycle", to: "2025-12-31" })).feed.activities).toEqual([]);
  mode = "ok";
  const paused = await write("pause", { confirm: fixed.confirm });
  expect(paused.feed.activities).toEqual([]);
  expect((await database.select().from(schema.stravaHistory)).length).toBe(4);
  const forgotten = await write("forgetHistory", { confirm: paused.confirm });
  expect(forgotten.historyEnabled).toBe(false);
  expect(await database.select().from(schema.stravaHistory)).toEqual([]);
  await write("disconnect", { confirm: forgotten.confirm });
});
it("includes Only You with explicit scope, pages through results and erases imports on revocation", async () => {
  const options = { historyEnabled: true, includePrivate: true };
  const bad = await begin(one, creds, browser, options);
  await expect(exchange(bad.searchParams.get("state")!, browser, "code", scope)).rejects.toThrow(
    /permissions/,
  );
  const u = await begin(one, creds, browser, options);
  expect(u.searchParams.get("scope")).toBe("read,activity:read_all");
  const auth = await exchange(u.searchParams.get("state")!, browser, "code", "read,activity:read_all");
  expect(auth.includePrivate).toBe(true);
  await activate(auth.confirm, browser);
  older = [
    Array.from({ length: 28 }, (_, i) => ({
      ...oldRide,
      id: 9010 + i,
      private: true,
      visibility: "only_me",
      start_date: new Date(Date.UTC(2025, 5, 28 - i, 10)).toISOString(),
    })),
  ];
  await write("sync");
  const first = await write("history", { from: "2025-01-01", to: "2025-12-31" });
  expect(first.feed.activities).toHaveLength(24);
  expect(first.feed.more).toBe(true);
  const second = await write("history", {
    from: "2025-01-01",
    to: "2025-12-31",
    cursor: first.feed.nextCursor,
  });
  expect(second.feed.activities).toHaveLength(4);
  expect(second.feed.more).toBe(false);
  expect(second.feed.activities[0].summary.onlyYou).toBe(true);
  expect(new Set([...first.feed.activities, ...second.feed.activities].map((r) => r.recordId)).size).toBe(28);
  mode = "denied";
  await allow();
  await write("sync");
  expect(await database.select().from(schema.stravaHistory)).toEqual([]);
  expect(await database.select().from(schema.tdRides)).toHaveLength(1);
});
it("imports 801 older private sessions in two passes only after the signed-in profile confirms the selection", async () => {
  mode = "ok";
  items = [];
  older = Array.from({ length: 5 }, (_, p) =>
    Array.from({ length: p === 4 ? 1 : 200 }, (_, i) => ({
      ...oldRide,
      id: 900000 + p * 200 + i,
      private: true,
      visibility: "only_me",
      start_date: new Date(Date.UTC(2024, 2, 10 - p * 200 - i, 11)).toISOString(),
    })),
  );
  const post = (path: string, fields: Record<string, string>, cookie = "") =>
    submit(
      new NextRequest(host() + "/api/strava/" + path, {
        method: "POST",
        headers: { origin: host(), cookie },
        body: new URLSearchParams(fields),
      }),
      step(path),
    );
  const res = await post("start", {
    ...creds,
    athleteId: one,
    consent: "personal",
    visibility: "all",
    history: "import",
  });
  expect(res.status).toBe(303);
  const url = new URL(res.headers.get("location")!);
  expect(url.searchParams.get("scope")).toBe("read,activity:read_all");
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  const next =
    host() +
    "/api/strava/callback?" +
    new URLSearchParams({
      state: url.searchParams.get("state")!,
      scope: "read,activity:read_all",
      code: "example",
    });
  const screen = await callback(new NextRequest(next, { headers: { cookie } }), step("callback"));
  const html = await screen.text();
  expect(html).toContain("Only You");
  expect(html).toContain("Import all available exercise history");
  expect(await linkFor(one)).toBeUndefined();
  expect(await database.select().from(schema.stravaHistory)).toEqual([]);
  const confirm = html.match(/name="confirm" value="([^"]+)"/)![1];
  expect((await post("confirm", { confirm }, cookie)).status).toBe(200);
  const current = await write("status");
  expect(current.feed.history).toMatchObject({
    includesPrivate: true,
    count: 800,
    inProgress: true,
    completedAt: null,
  });
  await allow();
  expect((await cron(request())).status).toBe(200);
  const final = await write("history", { sport: "cycle" });
  expect(final.feed.history).toMatchObject({ count: 801, inProgress: false });
  expect(final.feed.activities).toHaveLength(24);
  expect(final.feed.activities[0].summary.onlyYou).toBe(true);
  await write("disconnect", { confirm: final.confirm });
  expect(await database.select().from(schema.stravaHistory)).toEqual([]);
});
