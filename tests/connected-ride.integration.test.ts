import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
import { createCoachMcpHandler } from "@/mcp/server";
import { executeOperation } from "@/domain/service";
import { workoutActualSchema } from "@/domain/contracts";
import { RideLab } from "../local/ride/lab";
import { connection, draft, nextDate, firstDate, rideKey, recording } from "../local/ride/fiction";
import { readXml } from "./ride-xml";

// Only this disposable in-process database is reachable. No URL, credentials or server.
const pg = new PGlite();
const database = drizzle(pg, { schema });
vi.mock("@/db/client", () => ({ db: () => database }));
beforeAll(async () => {
  for (const file of (await readdir("drizzle")).filter((f) => f.endsWith(".sql")).sort())
    await pg.exec(await readFile("drizzle/" + file, "utf8"));
}, 60000);
afterAll(async () => pg.close());
let id = 0;
function localClient() {
  const handler = createCoachMcpHandler();
  return async (name: string, args: Record<string, unknown>) => {
    const response = await handler.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
    );
    const text = await response.text();
    const parsed = JSON.parse(
      text
        .split("\n")
        .find((line) => line.startsWith("data:"))
        ?.slice(5) ?? text,
    );
    if (parsed.error || parsed.result?.isError) throw Error(JSON.stringify(parsed).slice(0, 500));
    return parsed.result.structuredContent.data;
  };
}
it("a moved fictional ride appears exactly once in local Coach Today, MCP and Progress", async () => {
  const client = localClient();
  await client("coach_get_context", {});
  const write = (args: Record<string, unknown>) =>
    client("coach_write", { ...args, idempotencyKey: crypto.randomUUID() });
  const makeRider = async (displayName: string) =>
    (await write({ operation: "createAthlete", name: displayName, displayName, timezone: connection.zone }))
      .id;
  const athleteId = await makeRider("Fixture North"),
    second = await makeRider("Fixture South");
  const binding = { ...connection, athlete: athleteId };
  const { id: planId } = await write({
    operation: "createDraftPlan",
    athleteId,
    weekStart: "2027-01-04",
    plan: draft().payload,
  });
  const locked = await write({
    operation: "lockPlan",
    athleteId,
    planId,
    expectedVersion: 1,
    confirmation: "lock",
  });
  const lab = new RideLab(readXml, binding, {
    status: locked.status,
    version: locked.version,
    baselineVersion: locked.baselineVersion,
    payload: locked.baseline,
  });
  lab.send(binding, 1, true);
  lab.send(binding, 1);
  const before = await client("coach_get_today", { athleteId, date: firstDate });
  expect(before.workout).toBeNull();
  expect(before.journal.stamps ?? []).toEqual([]);
  lab.move(binding, nextDate);
  const adapted = await write({
    operation: "adaptPlan",
    athleteId,
    planId,
    expectedVersion: 1,
    reason: "Move to Friday",
    accepted: true,
    plan: lab.plan.payload,
  });
  expect(adapted.baseline.sessions[0].date).toEqual(firstDate);
  expect(adapted.current).toEqual(lab.plan.payload);
  lab.send(binding, 2);
  const input = recording(lab.current, "short");
  expect(lab.receive(binding, input)).toBe("imported");
  const a = lab.actuals[0],
    summary = lab.view(binding, "summary")!;
  const result = a.result!;
  const actual = workoutActualSchema.parse({
    source: { kind: "system", label: "Synthetic cycling fixture" },
    durationMinutes: summary.recordedSeconds / 60,
    averagePower: summary.meanWatts,
    averageHeartRate: summary.meanBpm,
  });
  // A test fixture for the existing ledger shape, not a production import endpoint.
  const row = {
    athleteId,
    planId,
    sessionKey: rideKey,
    modality: "cycle",
    status: "partial" as const,
    originalPrescription: locked.baseline.sessions[0],
    effectivePrescription: adapted.current.sessions[0],
    actual,
    startedAt: new Date(result.start),
    completedAt: new Date(Date.parse(result.start) + summary.recordedSeconds * 1000),
  };
  const insert = () =>
    database
      .insert(schema.workouts)
      .values(row)
      .onConflictDoNothing({ target: [schema.workouts.planId, schema.workouts.sessionKey] })
      .returning();
  const writes = await Promise.all([insert(), insert()]);
  expect(writes.flat()).toHaveLength(1);
  expect(lab.receive(binding, input)).toBe("already_imported");
  const fresh = localClient();
  await fresh("coach_get_context", {});
  const day = await fresh("coach_get_today", { athleteId, date: nextDate });
  const app = await executeOperation({ operation: "getToday", athleteId, date: nextDate });
  expect(day).toEqual(JSON.parse(JSON.stringify(app)));
  expect(day.workout.actual.durationMinutes).toBe(26);
  expect(day.workout.completedAt).toBe(nextDate + "T10:26:00.000Z");
  expect(day.workout.originalPrescription.date).toBe(firstDate);
  expect(day.workout.effectivePrescription.date).toBe(nextDate);
  expect(day.journal.stamps ?? []).toEqual([]);
  expect((await fresh("coach_get_today", { athleteId: second, date: nextDate })).sessions).toHaveLength(0);
  expect((await fresh("coach_get_today", { athleteId, date: firstDate })).sessions).toHaveLength(0);
  const progress = await fresh("coach_get_progress", {
    athleteId,
    periodStart: "2027-01-04",
    periodEnd: "2027-01-10",
  });
  expect(progress.factualSummary).toMatchObject({ partial: 1, completed: 0, planned: 1 });
  expect(progress.planReality).toHaveLength(1);
  expect(progress.planReality[0].workout.id).toBe(day.workout.id);
  expect(JSON.stringify(progress)).not.toContain(input.raw.id);
}, 30000);

it.each(["production", "preview"])(
  "%s pairs once, sends an agreed plan once after a lost response, checks fidelity and revokes",
  async (runtime) => {
    const client = localClient();
    const { activate, begin, exchange, showTicket } = await import("@/integrations/trainerday-oauth");
    const write = (args: Record<string, unknown>) =>
      client("coach_write", { ...args, idempotencyKey: crypto.randomUUID() });
    await client("coach_get_context", {});
    const make = async (name: string) =>
      (await write({ operation: "createAthlete", name, displayName: name, timezone: connection.zone })).id;
    const athleteId = await make("Test pair"),
      other = await make("Other test");
    const td = (action: string, extra: Record<string, unknown> = {}) =>
      write({ operation: "trainerDay", athleteId, action, ...extra });
    let sends = 0,
      account = runtime === "production" ? 120 : 130,
      refresh = 0,
      revoke = 0,
      ftp = 200;
    const prod = runtime === "production";
    const base = prod
      ? "https://coach-mark-peaces-projects-a5248ac1.vercel.app"
      : "https://coach-git-preview-coach-mvp-owner-mark-peaces-projects-a5248ac1.vercel.app";
    const ref = prod ? "main" : "preview/coach-mvp-owner";
    const otherEnv = prod ? "preview" : "production";
    const activities: Record<string, unknown>[] = [];
    let downloads = 0;
    let activityFailure = false,
      failPage = false;
    const events: Array<{ date: string; workoutBlocks: { segments: { notes: unknown[] }[] }[] }> = [];
    try {
      for (const [k, v] of Object.entries({
        VERCEL_ENV: runtime,
        COACH_RUNTIME_ENV: runtime,
        VERCEL_GIT_COMMIT_REF: ref,
        TRAINERDAY_CLIENT_ID: "fiction",
        TRAINERDAY_CLIENT_SECRET: "test-only",
        SESSION_SECRET: "a".repeat(42),
        GPT_ACTION_API_KEY: "b".repeat(35),
        DATABASE_URL: "postgresql://localhost/synthetic",
        HOUSEHOLD_PASSPHRASE: "fictional",
      }))
        vi.stubEnv(k, v);
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init: RequestInit) => {
          const url = new URL(input);
          if (url.host !== "api.trainerday.com") throw Error("Unexpected host");
          if (url.pathname === "/oauth/token") {
            const renewal = String(init.body).includes("grant_type=refresh_token");
            if (renewal) refresh++;
            return Response.json({
              access_token: "opaque-access-fixture",
              refresh_token: "opaque-refresh-fixture",
              expires_in: renewal ? 21600 : 5,
            });
          }
          if (url.pathname === "/api/v1/athlete")
            return Response.json({ userId: account, athleteId: 23, username: "Test cycle", ftp });
          if (url.pathname.endsWith("/fit")) return new Response(null, { status: 404 });
          if (url.pathname.endsWith("/tcx")) {
            downloads++;
            const src = activities.find((a) => url.pathname.includes(String(a.id)))!;
            const start = Date.parse(String(src.startDateUTC));
            const xml =
              "<Activity><Lap><Track>" +
              Array.from(
                { length: 180 },
                (_, i) =>
                  "<Trackpoint><Time>" +
                  new Date(start + i * 1000).toISOString() +
                  "</Time><HeartRateBpm><Value>123</Value></HeartRateBpm><Cadence>86</Cadence><Watts>121</Watts></Trackpoint>",
              ).join("") +
              "</Track></Lap></Activity>";
            return new Response(xml);
          }
          if (url.pathname === "/api/v2/activities") {
            expect(init.method ?? "GET").toBe("GET");
            if (activityFailure) return new Response(null, { status: 429 });
            const index = Number(url.searchParams.get("page")) - 1;
            if (failPage && index === 1) return new Response(null, { status: 503 });
            return Response.json({
              data: activities.slice(index, index + 1),
              pages: activities.length,
              count: activities.length,
            });
          }
          if (url.pathname === "/api/v2/calendar")
            return Response.json(events.filter((e) => e.date === url.searchParams.get("startDate")));
          if (url.pathname === "/api/v2/calendar/events" && init.method === "POST") {
            sends++;
            const { embedWorkout, calendarDate } = JSON.parse(String(init.body));
            events.push({
              ...embedWorkout,
              date: calendarDate,
              eventId: "unique" + sends,
              workoutId: sends,
              intensityUnit: "percentOfFtp",
            });
            throw Error("Lost response after provider commit");
          }
          if (url.pathname === "/oauth/token/revoke") {
            revoke++;
            return Response.json({});
          }
          throw Error("Unexpected request");
        }),
      );
      const { connectUrl } = await td("connect"),
        browser = "browser-test";
      expect(new URL(connectUrl).origin).toBe(base);
      const t = new URL(connectUrl).searchParams.get("ticket")!;
      expect(await showTicket(t)).toBe("Test pair");
      const url = await begin(t, browser);
      expect(url.searchParams.get("scope")).toBe("athlete:read calendar:read calendar:write");
      expect(url.searchParams.get("redirect_uri")).toBe(base + "/api/trainerday/callback");
      const state = url.searchParams.get("state")!;
      await expect(begin(t, browser)).rejects.toThrow();
      await expect(exchange(state, "wrong", "code")).rejects.toThrow();
      const proposed = await exchange(state, browser, "code");
      expect(proposed).toMatchObject({ name: "Test pair", ftp, username: "Test cycle" });
      await expect(exchange(state, browser, "code")).rejects.toThrow();
      await expect(activate(proposed.next, "wrong")).rejects.toThrow();
      await activate(proposed.next, browser);
      await expect(activate(proposed.next, browser)).rejects.toThrow();
      const status = await td("status");
      expect(status).toMatchObject({ connected: true, ready: true, ftpWatts: ftp });
      expect(refresh).toBe(1);
      expect(JSON.stringify([status, await database.select().from(schema.tdLinks)])).not.toContain("opaque-");
      expect((await td("status", { athleteId: other })).connected).toBe(false);
      expect(status.environment).toBe(runtime);
      await expect(td("preview", { target: { type: "test", date: "2099-01-01" } })).rejects.toThrow();
      await expect(td("send", { target: { type: "test", date: "2099-01-01" } })).rejects.toThrow();
      const first = draft().payload;
      const cycle = first.sessions[0];
      cycle.date = "2099-01-01";
      if (cycle.modality !== "cycle") throw Error("Expected structured ride");
      for (const g of cycle.prescription.ride!.groups) for (const s of g.steps) delete s.endPct;
      const firstPlan = await write({
        operation: "createDraftPlan",
        athleteId,
        weekStart: "2098-12-29",
        plan: first,
      });
      await write({
        operation: "lockPlan",
        athleteId,
        planId: firstPlan.id,
        expectedVersion: 1,
        confirmation: "lock",
      });
      const target = { type: "plan", planId: firstPlan.id, sessionKey: rideKey, version: 1 };
      expect((await td("status", { calendarDate: cycle.date })).calendar).toEqual({
        date: cycle.date,
        eventCount: 0,
      });
      const preview = await td("preview", { target });
      expect(preview.ride.seconds).toBe(1800);
      const args = { target, confirm: preview.confirm };
      await expect(td("send", { ...args, athleteId: other })).rejects.toThrow();
      await expect(td("send", { target })).rejects.toThrow();
      account++;
      await expect(td("send", args)).rejects.toThrow();
      account--;
      ftp++;
      await expect(td("send", args)).rejects.toThrow();
      ftp--;
      expect(sends).toBe(0);
      expect(await td("send", args)).toMatchObject({ status: "verified", eventId: "unique1" });
      expect(await td("send", args)).toMatchObject({ alreadyReserved: true });
      expect(sends).toBe(1);
      expect((await td("status", { calendarDate: cycle.date })).calendar).toEqual({
        date: cycle.date,
        eventCount: 1,
      });
      events[0].workoutBlocks[0].segments[0].notes = [];
      expect((await td("check", { target })).status).toBe("review");
      expect(
        (await database.select().from(schema.workouts)).filter((w) => w.athleteId === athleteId),
      ).toHaveLength(0);
      const plan = draft().payload;
      plan.sessions[0].date = "2099-01-08";
      const { id: planId } = await write({
        operation: "createDraftPlan",
        athleteId,
        weekStart: "2099-01-05",
        plan,
      });
      const pt = { type: "plan", planId, sessionKey: rideKey, version: 1 };
      await expect(td("preview", { target: pt })).rejects.toThrow();
      await write({ operation: "lockPlan", athleteId, planId, expectedVersion: 1, confirmation: "lock" });
      expect((await td("preview", { target: pt })).status).toBe("fileOnly");
      const s = plan.sessions[0];
      if (s.modality !== "cycle") throw Error("Fixture must be a ride");
      for (const g of s.prescription.ride!.groups) for (const k of g.steps) delete k.endPct;
      await write({
        operation: "adaptPlan",
        athleteId,
        planId,
        expectedVersion: 1,
        plan,
        accepted: true,
        reason: "Steady steps",
      });
      await expect(td("preview", { target: pt })).rejects.toThrow();
      pt.version++;
      const p = await td("preview", { target: pt });
      expect(await td("send", { target: pt, confirm: p.confirm })).toMatchObject({
        status: "verified",
        eventId: "unique2",
        version: 2,
      });
      expect(sends).toBe(2);
      expect((await td("rideReview")).rideSync.enabled).toBe(false);
      const upgrade = async () => {
        const link = await td("connectRides");
        const u = await begin(new URL(link.connectUrl).searchParams.get("ticket")!, browser);
        expect(u.searchParams.get("scope")).toBe("athlete:read calendar:read calendar:write activities:read");
        return exchange(u.searchParams.get("state")!, browser, "code");
      };
      account++;
      await expect(upgrade()).rejects.toThrow();
      account--;
      expect((await td("status")).ready).toBe(true);
      const approved = await upgrade();
      await activate(approved.next, browser);
      expect((await td("status")).rideSync.active).toBe(true);
      await expect(td("disconnect", { confirm: status.disconnectCode })).rejects.toThrow();
      status.disconnectCode = (await td("status")).disconnectCode;
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2099-01-08T15:00:00Z"));
      await pg.query("UPDATE trainerday_sync SET since='2099-01-01' where athlete_id=$1", [athleteId]);
      let ticks = 0;
      async function pull() {
        vi.setSystemTime(new Date(Date.parse("2099-01-08T15:00:00Z") + ++ticks * 250000));
        return td("syncRides");
      }
      expect((await pull()).results).toEqual([]);
      const record = {
        id: crypto.randomUUID(),
        userId: account,
        name: s.title,
        sportType: "VirtualRide",
        durationMinutes: 22,
        averageWatts: 161,
        averageBpm: 0,
        startDateUTC: "2099-01-08T09:30:00Z",
        averageRpm: 87,
        coordinates: "private-route",
        rpe: 7,
      };
      activities.push(record);
      const initial = await pull();
      expect(initial.refresh).toBe("checked");
      expect(initial.results).toHaveLength(1);
      expect(initial.results[0]).toMatchObject({
        decision: "linked",
        date: s.date,
        summary: { averageHeartRate: null, averageCadence: 87, averagePower: 161 },
        comparison: { plannedMinutes: 30, deltaMinutes: -8 },
      });
      expect(JSON.stringify(initial)).not.toContain(record.id);
      expect(JSON.stringify(initial)).not.toContain("private-route");
      expect((await pull()).results).toEqual(initial.results);
      const today = () => client("coach_get_today", { athleteId, date: s.date });
      expect((await today()).workout.status).toBe("partial");
      expect((await today()).journal.stamps ?? []).toEqual([]);
      expect((await client("coach_get_today", { athleteId: other, date: s.date })).rideResults).toEqual([]);
      record.durationMinutes = 31;
      record.averageBpm = 135;
      const edited = (await pull()).results[0];
      expect(edited.workoutId).toBe(initial.results[0].workoutId);
      expect((await today()).workout.status).toBe("completed");
      expect((await today()).rideResults[0].summary.averageHeartRate).toBe(135);
      const progress = await client("coach_get_progress", {
        athleteId,
        periodStart: "2099-01-05",
        periodEnd: "2099-01-11",
      });
      expect(progress.rideResults).toHaveLength(1);
      expect(progress.modality.find((m: { kind: string }) => m.kind === "cycle").workouts).toHaveLength(1);
      expect(downloads).toBe(0);
      const focus = {
        rideId: edited.rideId,
        rideVersion: edited.rideVersion,
        accepted: true,
        detailVersion: 0,
      };
      const beforeDetail = (await today()).workout;
      await expect(td("enrichRide", { ...focus, accepted: undefined })).rejects.toThrow();
      await expect(td("rideDetail", { ...focus, athleteId: other })).rejects.toThrow();
      expect((await td("enrichRide", focus)).saved).toBe(true);
      expect((await td("enrichRide", focus)).alreadySaved).toBe(true);
      expect(downloads).toBe(1);
      expect(
        (
          await td("rideDetail", { ...focus, query: { view: "samples", start: 34, end: 37 } })
        ).data.rows[0].slice(0, 4),
      ).toEqual([34, 123, 121, 86]);
      expect(
        (await td("rideDetail", { ...focus, query: { view: "intervals", interval: 1 } })).data.steps,
      ).toHaveLength(1);
      const context = {
        ...focus,
        detailVersion: 1,
        annotations: [{ kind: "interruption", note: "Bell", start: 36, end: 40 }],
      };
      expect((await td("rideContext", context)).saved).toBe(true);
      await expect(td("rideContext", context)).rejects.toThrow();
      expect((await td("rideDetail", focus)).annotations[0].note).toBe("Bell");
      expect(
        (await td("rideTrends", { query: { from: "2099-01-01", to: "2099-01-13" } })).rows[0].priorDayUnits,
      ).toBeNull();
      expect((await today()).workout).toEqual(beforeDetail);
      expect((await td("forgetDetail", { ...focus, detailVersion: 2 })).removed).toBe(true);
      expect((await td("rideDetail", focus)).available).toBe(false);
      expect(
        (
          await td("setRideDetail", {
            accepted: true,
            detailEnabled: true,
            detailVersion: 0,
            zones: { hr: [100, 140] },
          })
        ).detailEnabled,
      ).toBe(true);
      await pg.query("UPDATE trainerday_sync SET detail_since='2099-01-01' WHERE athlete_id=$1", [athleteId]);
      await pull();
      expect(downloads).toBe(1);
      const second = {
        ...record,
        id: crypto.randomUUID(),
        name: "private workout name",
        userId: account + 1,
        startDateUTC: "2099-01-07T08:00:00Z",
      };
      activities.push(second);
      expect((await pull()).refresh).toBe("failed");
      second.userId = account;
      failPage = true;
      const incomplete = await pull();
      expect(incomplete.results).toHaveLength(1);
      expect(incomplete.refresh).toBe("failed");
      failPage = false;
      const delayed = await pull();
      expect(delayed.results).toHaveLength(2);
      expect(JSON.stringify(delayed)).not.toContain(second.name);
      const item = delayed.results[0];
      expect(item.decision).toBe("review");
      const decide = (row: typeof item, decision: string, extra = {}) =>
        td("resolveRide", { rideId: row.rideId, rideVersion: row.rideVersion, decision, ...extra });
      await expect(decide(item, "link", { target: pt })).rejects.toThrow();
      const extra = (await decide(item, "unplanned")).results[0];
      await expect(decide(item, "unplanned")).rejects.toThrow();
      expect((await client("coach_get_today", { athleteId, date: extra.date })).rideResults[0].decision).toBe(
        "unplanned",
      );
      await pull();
      expect(downloads).toBe(2);
      expect((await td("rideDetail", { rideId: extra.rideId })).available).toBe(true);
      const reopened = (await decide(extra, "reopen")).results[0];
      await decide(reopened, "ignore");
      expect((await pull()).results.find((r: typeof item) => r.rideId === item.rideId).decision).toBe(
        "ignored",
      );
      const correction = (await decide(edited, "reopen")).results[0];
      expect((await today()).workout).toBeNull();
      const manual = await write({
        operation: "startWorkout",
        athleteId,
        planId,
        sessionKey: rideKey,
        expectedPlanVersion: 2,
      });
      await write({
        operation: "completeWorkout",
        athleteId,
        workoutId: manual.id,
        expectedVersion: manual.version,
        outcome: "completed",
        feedback: { difficulty: "hard", note: "Kept my own notes" },
      });
      await decide(correction, "link", { target: pt });
      record.averageBpm = 130;
      await pull();
      expect((await today()).workout.feedback.note).toBe("Kept my own notes");
      expect((await today()).rideResults[0].session.manual).toBe(true);
      const { GET } = await import("@/app/api/cron/trainerday/route");
      vi.stubEnv("CRON_SECRET", "e".repeat(30));
      const cron = (key: string) =>
        GET(new Request(base + "/api/cron/trainerday", { headers: { authorization: "Bearer " + key } }));
      expect((await cron("no")).status).toBe(401);
      vi.setSystemTime(new Date(Date.now() + 200000));
      expect((await cron("e".repeat(30))).status).toBe(prod ? 200 : 401);
      activityFailure = true;
      const failure = await pull();
      expect(failure.refresh).toBe("failed");
      expect(failure.results).toHaveLength(2);
      expect((await td("pauseRides")).rideSync.active).toBe(false);
      expect((await pull()).refresh).toBe("unchanged");
      activityFailure = false;
      expect((await td("resumeRides")).rideSync.active).toBe(true);
      vi.useRealTimers();
      for (const [name, wrong, correct] of [
        ["VERCEL_ENV", otherEnv, runtime],
        ["VERCEL_GIT_COMMIT_REF", "feature/sandbox", ref],
        ["COACH_RUNTIME_ENV", otherEnv, runtime],
        ["TRAINERDAY_CLIENT_SECRET", "", "test-only"],
      ]) {
        vi.stubEnv(name, wrong);
        expect((await td("status")).enabled).toBe(false);
        await expect(td("send", args)).rejects.toThrow();
        vi.stubEnv(name, correct);
      }
      // Even with the same test master secret and DB, a grant from another origin cannot be opened.
      vi.stubEnv("VERCEL_ENV", otherEnv);
      vi.stubEnv("VERCEL_GIT_COMMIT_REF", prod ? "preview/coach-mvp-owner" : "main");
      vi.stubEnv("COACH_RUNTIME_ENV", otherEnv);
      expect((await td("status")).ready).toBe(false);
      await expect(td("send", args)).rejects.toThrow();
      vi.stubEnv("VERCEL_ENV", runtime);
      vi.stubEnv("VERCEL_GIT_COMMIT_REF", ref);
      vi.stubEnv("COACH_RUNTIME_ENV", runtime);
      await expect(td("disconnect", { confirm: "other" })).rejects.toThrow();
      expect(await td("disconnect", { confirm: status.disconnectCode })).toMatchObject({
        connected: false,
        revoked: true,
      });
      expect(revoke).toBe(1);
      await expect(td("send", args)).rejects.toThrow();
      await expect(td("check", { target })).rejects.toThrow();
      expect(sends).toBe(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  },
  60000,
);
it("keeps an agreed week in sync through chat, preserving edits and requiring explicit removal", async () => {
  const client = localClient();
  await client("coach_get_context", {});
  const write = (args: Record<string, unknown>) =>
    client("coach_write", { idempotencyKey: crypto.randomUUID(), ...args });
  const { activate, begin, exchange } = await import("@/integrations/trainerday-oauth");
  const { id: athleteId } = await write({
    operation: "createAthlete",
    name: "Week fixture",
    displayName: "Week fixture",
    timezone: "Europe/London",
  });
  const td = (action: string, extra: Record<string, unknown> = {}) =>
    write({ operation: "trainerDay", athleteId, action, ...extra });
  const events = new Map<
    string,
    { eventId: string; date: string; title: string; description: string; isMarkedAsCompleted?: boolean }
  >();
  const changes: string[] = [];
  let reject = true,
    unclear = false,
    loseRead = false;
  const plan = draft().payload;
  const a = plan.sessions[0];
  a.date = "2099-02-03";
  if (a.modality !== "cycle") throw Error();
  for (const g of a.prescription.ride!.groups) for (const s of g.steps) delete s.endPct;
  const b = { ...structuredClone(a), date: "2099-02-05", key: "hills", title: "Short hills" };
  plan.sessions.push(b, {
    ...a,
    key: "run",
    date: "2099-02-04",
    modality: "run",
    prescription: { intensity: "easy" },
  });
  try {
    for (const [k, v] of Object.entries({
      VERCEL_ENV: "production",
      COACH_RUNTIME_ENV: "production",
      VERCEL_GIT_COMMIT_REF: "main",
      TRAINERDAY_CLIENT_ID: "test",
      TRAINERDAY_CLIENT_SECRET: "example",
      SESSION_SECRET: "x".repeat(42),
      GPT_ACTION_API_KEY: "y".repeat(35),
      DATABASE_URL: "postgresql://localhost/synthetic",
      HOUSEHOLD_PASSPHRASE: "fictional",
    }))
      vi.stubEnv(k, v);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const url = new URL(input);
        if (url.host !== "api.trainerday.com") throw Error("Wrong host");
        if (url.pathname === "/oauth/token")
          return Response.json({ access_token: "a", refresh_token: "b", expires_in: 3600 });
        if (url.pathname === "/api/v1/athlete")
          return Response.json({ userId: 191, athleteId: 2, ftp: 200, username: "Fiction" });
        if (url.pathname === "/api/v2/calendar") {
          if (loseRead) {
            loseRead = false;
            throw Error("read unavailable");
          }
          return Response.json(
            [...events.values()].filter((e) => e.date === url.searchParams.get("startDate")),
          );
        }
        if (url.pathname === "/oauth/token/revoke") return Response.json({});
        if (!url.pathname.startsWith("/api/v2/calendar/events")) throw Error("Unexpected route");
        const id = init.method === "POST" ? "ride" + changes.length : url.pathname.split("/").at(-1)!;
        changes.push(init.method + " " + id);
        if (init.method === "DELETE") {
          events.delete(id);
          throw Error("Lost delete reply");
        }
        if (init.method === "PUT" && !events.has(id)) return new Response(null, { status: 404 });
        const { calendarDate, embedWorkout } = JSON.parse(String(init.body));
        if (embedWorkout.title === b.title && reject) {
          reject = false;
          return new Response(null, { status: 422 });
        }
        const e = {
          ...embedWorkout,
          eventId: id,
          date: calendarDate,
          workoutId: 123,
          intensityMetric: "percentOfFtp",
        };
        events.set(id, e);
        if (unclear) {
          loseRead = true;
          unclear = false;
        }
        throw Error("Lost provider write reply");
      }),
    );
    const t = new URL((await td("connect")).connectUrl).searchParams.get("ticket")!;
    const auth = await begin(t, "proof");
    const pair = await exchange(auth.searchParams.get("state")!, "proof", "code");
    await activate(pair.next, "proof");
    const old = await td("status");
    expect(old.automatic).toBe(false);
    const create = (weekStart: string) => write({ operation: "createDraftPlan", athleteId, weekStart, plan });
    const { id: planId } = await create("2099-02-02");
    let version = 1;
    const week = () => ({ planId, version });
    const sync = () => td("syncWeek", { week: week(), accepted: true });
    const adapt = async () => {
      const v = await write({
        operation: "adaptPlan",
        athleteId,
        planId,
        expectedVersion: version,
        accepted: true,
        plan,
        reason: "Agreed update",
      });
      version = v.version;
      return v.trainerDay;
    };
    const resolve = (r: { key: string; resolution: string; confirm: string }) =>
      td("resolveCalendar", {
        week: week(),
        target: { type: "plan", ...week(), sessionKey: r.key },
        resolution: r.resolution,
        confirm: r.confirm,
        accepted: true,
      });
    await expect(sync()).rejects.toThrow();
    expect(changes).toHaveLength(0);
    const lock = {
      operation: "lockPlan",
      athleteId,
      planId,
      expectedVersion: 1,
      confirmation: "lock",
      trainerDay: "syncWeek",
      idempotencyKey: crypto.randomUUID(),
    };
    const locked = await write(lock);
    expect(locked.trainerDay.rows.map((r: { status: string }) => r.status)).toEqual(["sent", "failed"]);
    expect((await write(lock)).trainerDay).toEqual(locked.trainerDay);
    expect(events.size).toBe(1);
    await sync();
    expect(changes).toEqual(["POST ride0", "POST ride1", "POST ride2"]);
    await sync();
    expect(changes).toHaveLength(3);
    plan.rationale = "A new strength priority";
    await adapt();
    expect(changes).toHaveLength(3);
    a.date = "2099-02-06";
    b.prescription.ride!.groups[0].steps[0].startPct = 51;
    const moved = await adapt();
    expect(moved.rows.map((r: { status: string }) => r.status)).toEqual(["updated", "updated"]);
    expect(changes.slice(-2)).toEqual(["PUT ride0", "PUT ride2"]);
    expect(events.get("ride0")?.date).toBe(a.date);
    expect(events.size).toBe(2);
    await expect(td("syncWeek", { accepted: true, week: { planId, version: 1 } })).rejects.toThrow();
    events.get("ride2")!.title = "A provider edit";
    b.title = "New agreed hills";
    const conflict = (await adapt()).rows.find((r: { key: string }) => r.key === b.key);
    expect(conflict.resolution).toBe("overwrite");
    expect(events.get("ride2")?.title).toBe("A provider edit");
    await expect(resolve({ ...conflict, confirm: "invalid" })).rejects.toThrow();
    await resolve(conflict);
    expect(events.get("ride2")?.title).toBe(b.title);
    unclear = true;
    b.date = "2099-02-07";
    expect((await adapt()).rows[1].status).toBe("uncertain");
    const count = changes.length;
    await sync();
    expect(changes).toHaveLength(count);
    expect(events.get("ride2")?.date).toBe(b.date);
    events.get("ride0")!.isMarkedAsCompleted = true;
    a.date = "2099-02-08";
    plan.sessions = plan.sessions.filter((s) => s.key !== b.key);
    const removed = await adapt();
    expect(removed.rows[0].status).toBe("skipped");
    expect(removed.rows[1].resolution).toBe("remove");
    expect(events.size).toBe(2);
    await resolve(removed.rows[1]);
    expect(events.size).toBe(1);
    expect(events.get("ride0")?.date).toBe("2099-02-06");
    await sync();
    expect(changes.filter((v) => v.startsWith("DELETE"))).toEqual(["DELETE ride2"]);
    await td("stopWeek", { week: week(), accepted: true });
    expect((await td("weekStatus", { week: week() })).tracking).toBe(false);
    expect(await adapt()).toBeUndefined();
    await expect(td("setAutoWeeks", { automatic: true, accepted: true, confirm: "bad" })).rejects.toThrow();
    await td("setAutoWeeks", { automatic: true, accepted: true, confirm: old.weekCode });
    a.date = "2099-02-11";
    const alternative = {
      ...structuredClone(a),
      date: "2099-02-12",
      key: "backup",
      title: "Reserve ride",
      alternative: true,
    };
    const ramp = { ...structuredClone(a), date: "2099-02-13", key: "ramp", title: "Directional ramp" };
    ramp.prescription.ride!.groups[0].steps[0].endPct = 88;
    plan.sessions = [a, alternative, ramp];
    const later = await create("2099-02-09");
    const common = {
      operation: "lockPlan",
      athleteId,
      planId: later.id,
      expectedVersion: 1,
      confirmation: "lock",
    };
    await Promise.allSettled([write(common), write(common)]);
    expect(events.size).toBe(2);
    const future = { planId: later.id, version: 1 };
    const autoReport = await td("weekStatus", { week: future });
    expect(autoReport.tracking).toBe(true);
    expect(autoReport.report.rows.map((r: { status: string }) => r.status)).toEqual([
      "sent",
      "skipped",
      "review",
    ]);
    const calls = changes.length;
    await Promise.allSettled([
      td("syncWeek", { week: future, accepted: true }),
      td("syncWeek", { week: future, accepted: true }),
    ]);
    expect(changes).toHaveLength(calls);
    const firstEvent = [...events.values()].find((e) => e.date === a.date)!;
    events.delete(firstEvent.eventId);
    const missing = await td("syncWeek", { week: future, accepted: true });
    expect(missing.report.rows[0].status).toBe("review");
    expect(changes).toHaveLength(calls);
    events.set(firstEvent.eventId, firstEvent);
    await write({
      operation: "startWorkout",
      athleteId,
      planId: later.id,
      sessionKey: a.key,
      expectedPlanVersion: 1,
    });
    expect((await td("syncWeek", { week: future, accepted: true })).report.rows[0].status).toBe("skipped");
    a.date = "2099-02-18";
    plan.sessions = [a];
    const exception = await create("2099-02-16");
    const solo = await write({ ...common, planId: exception.id, trainerDay: "coachOnly" });
    expect(solo.trainerDay).toBeUndefined();
    expect(changes).toHaveLength(calls);
    const status = await td("status");
    await td("setAutoWeeks", { automatic: false, accepted: true, confirm: status.weekCode });
    expect((await td("weekStatus", { week: future })).tracking).toBe(false);
    await td("disconnect", { confirm: status.disconnectCode });
    await expect(td("syncWeek", { week: future, accepted: true })).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
}, 90000);
