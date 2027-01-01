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
      vi.setSystemTime(new Date(Date.now()+200000));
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
