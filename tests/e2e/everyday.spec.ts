import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { weekOf, offset } from "../../src/domain/everyday";
// Reuse only the test session within this worker. Keep page storage and athletes independent.
let session: Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>> | undefined;
test.beforeEach(async ({ page }) => {
  if (session) {
    await page.context().addCookies(session);
    return;
  }
  await page.goto("/login");
  await page.getByLabel("Household passphrase").fill(process.env.E2E_PASSPHRASE ?? "fictional-coach-test");
  await page.getByRole("button", { name: "Open Coach" }).click();
  await expect(page).toHaveURL(/\/today/);
  session = await page.context().cookies();
});
const post = async (page: Page, data: Record<string, unknown>, status = 200) => {
  const response = await page.request.post("/api/v1/action", { data });
  const body = await response.json();
  expect(response.status(), JSON.stringify(body.error)).toBe(status);
  return body.data;
};
const athlete = async (page: Page) =>
  post(page, {
    operation: "createAthlete",
    name: "Fixture",
    displayName: "Sample " + randomUUID().slice(0, 8),
    timezone: "UTC",
    idempotencyKey: randomUUID(),
  });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const goto = async (page: Page, path: string, id: string) => {
  await page.goto("/" + path);
  await page.getByLabel("Active athlete").selectOption(id);
};
const today = new Date().toISOString().slice(0, 10);
const monday = weekOf(today);

test("A drink, an edit, an experiment, and a new conversation", async ({ page }) => {
  test.setTimeout(60000);
  const a = await athlete(page);
  await goto(page, "athlete", a.id);
  await page.getByText("Add everyday goal", { exact: true }).click();
  await page.getByLabel("What would you like to work on?").selectOption("units");
  await page.getByLabel("My goal", { exact: true }).fill("Evening choices");
  await page.getByLabel("Why it matters to me").fill("Fresh mornings");
  await page.getByLabel("Ceiling", { exact: true }).fill("5");
  await button(page, "Agree goal");
  await expect(page.getByText("Evening choices", { exact: true })).toBeVisible();
  await page.goto("/today");
  await button(page, "Log a drink");
  await page.getByLabel("Drink name").fill("Example wine");
  await page.getByLabel("Volume (ml)").fill("175");
  await page.getByLabel("ABV (%)").fill("12");
  await expect(page.getByText("2.1 UK units in your share")).toBeVisible();
  await button(page, "Add drink");
  await button(page, "Edit");
  await page.getByLabel("Volume (ml)").fill("125");
  await button(page, "Update entry");
  await expect(page.getByText("1.5 UK units logged", { exact: true })).toBeVisible();
  await button(page, "Save favourite");
  await page.getByText("Favourites", { exact: true }).click();
  await button(page, "Add Example wine");
  await expect(page.getByText("3 UK units logged", { exact: true })).toBeVisible();
  await page.getByText("Help me plan", { exact: true }).click();
  await button(page, "Finishing work");
  await button(page, "Agree this experiment");
  await page.getByText("Review or change", { exact: false }).click();
  await page.getByLabel("Did this idea help?").selectOption("unhelpful");
  await button(page, "Save feedback");
  await expect(page.getByText("Didn’t help", { exact: true })).toBeVisible();
  await button(page, "Plan the alternative");
  await button(page, "Agree this experiment");
  await expect(page.getByRole("heading", { name: "Finishing work" })).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  const ctx = await post(page, {
    operation: "getPlanningContext",
    athleteId: a.id,
    weekStart: offset(monday, 7),
  });
  expect(ctx.everyday.previous[0].total).toBe(3);
  expect(JSON.stringify(ctx.everyday.rows)).toContain("unhelpful");
  const other = await athlete(page);
  const blank = await post(page, { operation: "getEveryday", athleteId: other.id, date: today });
  expect(blank.rows).toEqual([]);
  await goto(page, "today", other.id);
  await expect(page.getByText("Evening choices")).toHaveCount(0);
});
test("Shared diaries, meal plans, duplicate retries and stale corrections", async ({ page }) => {
  const a = await athlete(page),
    b = await athlete(page);
  const call = { operation: "saveEveryday", athleteId: a.id, accepted: true, expectedVersion: 0 };
  const goal = {
    kind: "goal",
    title: "Example lunch",
    why: "Time to eat",
    start: monday,
    days: [1, 2, 3, 4, 5, 6, 7],
    mode: "coach",
    style: "curious",
    paused: false,
    rule: "minimum",
    period: "week",
    target: 2,
  };
  const id = randomUUID();
  for (const measure of ["lunch", "protein", "habit"])
    await post(page, {
      ...call,
      idempotencyKey: randomUUID(),
      entry: { ...goal, id: measure === "habit" ? id : randomUUID(), measure, title: measure + " example" },
    });
  const food = {
    kind: "food",
    meal: "lunch",
    name: "Example recipe",
    protein: 60,
    servings: 3,
    share: 1,
    planned: true,
    source: "label",
  };
  const entry = { kind: "meals", date: today, items: [food], complete: false };
  const save = { ...call, entry, idempotencyKey: randomUUID() };
  const results = await Promise.all([post(page, save), post(page, save)]);
  expect(results[0]).toEqual(results[1]);
  await post(page, { ...save, idempotencyKey: randomUUID() }, 409);
  await post(
    page,
    {
      ...call,
      athleteId: b.id,
      entry: { kind: "action", goalId: id, date: today, value: 1 },
      idempotencyKey: randomUUID(),
    },
    404,
  );
  const get = { operation: "getEveryday", athleteId: a.id, date: today };
  const prior = await post(page, get);
  expect(prior.week.every((g: { total: number | null }) => g.total === null)).toBeTruthy();
  await goto(page, "today", a.id);
  await button(page, "I ate this");
  await expect(page.getByText("20 g recorded", { exact: true })).toBeVisible();
  await button(page, "I did it");
  await expect(page.getByText("1 day recorded", { exact: true })).toHaveCount(2);
  const after = await post(page, get);
  expect(after.week.map((w: { total: number }) => w.total).sort()).toEqual([1, 1, 20]);
  await page.goto("/progress");
  await expect(page.getByText("20 g recorded", { exact: true })).toBeVisible();
});
test("A second session and a second goal can change independently", async ({ page }) => {
  const a = await athlete(page);
  const write = (body: Record<string, unknown>) =>
    post(page, { athleteId: a.id, idempotencyKey: randomUUID(), ...body });
  const add = (title: string) =>
    write({
      operation: "addContext",
      kind: "goal",
      data: { title, type: "capability", description: "Example goal" },
    });
  await add("First example");
  const goal = await add("Second example");
  const plan = {
    rationale: "Mixed week",
    sessions: ["first", "second"].map((key) => ({
      key,
      title: "Session " + key,
      intendedStimulus: "Test",
      date: monday,
      modality: "cycle",
      durationMinutes: 50,
      prescription: { durationMinutes: 50, intensity: "Test" },
    })),
  };
  const p = await write({ operation: "createDraftPlan", weekStart: monday, plan });
  await write({ operation: "lockPlan", planId: p.id, expectedVersion: 1, confirmation: "lock" });
  await write({ operation: "startWorkout", planId: p.id, sessionKey: "first", expectedPlanVersion: 1 });
  await goto(page, "plan", a.id);
  await page.getByText("Adapt accepted week").click();
  await expect(page.getByLabel("Session to adapt")).toHaveValue("second");
  await page.getByLabel("Minutes available").fill("20");
  await page.getByLabel("Reason for change").fill("A shorter break");
  await button(page, "Accept adaptation");
  await expect(page.getByText("Changes accepted.", { exact: false })).toBeVisible();
  const result = await post(page, { operation: "getPlan", athleteId: a.id, planId: p.id });
  expect(
    result.current.payload.sessions.map((s: { durationMinutes: number }) => s.durationMinutes),
  ).toEqual([50, 20]);
  expect(result.baseline.payload.sessions[1].durationMinutes).toBe(50);
  await page.goto("/progress");
  await page.getByLabel("Assessment for Second example").selectOption("progressing");
  await page.getByLabel("Coach assessment", { exact: true }).fill("Fictional review");
  await page.getByLabel("Recommended direction").fill("Keep the plan");
  await button(page, "Save review");
  await expect(page.getByText("Coach review saved", { exact: false })).toBeVisible();
  const next = await post(page, {
    operation: "getPlanningContext",
    athleteId: a.id,
    weekStart: offset(monday, 7),
  });
  expect(next.previousReview.goalAssessments.map((x: { goalId: string }) => x.goalId)).toEqual([goal.id]);
});

test("Support without tracking, one daily invitation and a pause", async ({ page }) => {
  const a = await athlete(page);
  await goto(page, "athlete", a.id);
  await page.getByText("Add everyday goal", { exact: true }).click();
  await page.getByLabel("What would you like to work on?").selectOption("reflection");
  await page.getByLabel("My goal", { exact: true }).fill("Take a break");
  await page.getByLabel("Why it matters to me").fill("Time away from the screen");
  await page.getByText("Invite a check-in on selected days").click();
  const minutes = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
  const clock = (extra: number) => new Date(((minutes + extra) % 1440) * 60000).toISOString().slice(11, 16);
  await page.getByLabel("Check in from").fill("00:00");
  await page.getByLabel("Quiet from").fill(clock(90));
  await page.getByLabel("Quiet until").fill(clock(150));
  await button(page, "Agree goal");
  await expect(page.getByText("Take a break", { exact: true })).toBeVisible();
  await page.goto("/today");
  await expect(page.getByText("Time for a check-in?")).toBeVisible();
  await expect(page.getByText("I did it", { exact: true })).toHaveCount(0);
  const read = () => post(page, { operation: "getEveryday", athleteId: a.id, date: today });
  expect((await read()).week).toEqual([]);
  await button(page, "Dismiss for today");
  await expect(page.getByText("Time for a check-in?")).toHaveCount(0);
  expect((await read()).due).toEqual([]);
  await page.goto("/athlete");
  await button(page, "Pause");
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Take a break" })).toHaveCount(0);
});

test("An original stamp, its evidence, corrections and quiet mode follow one profile", async ({ page }) => {
  const a = await athlete(page),
    b = await athlete(page);
  const read = { operation: "getToday", athleteId: a.id, date: today };
  const note = "A ride might fit next week.";
  await post(page, {
    operation: "addObservation",
    text: note,
    athleteId: a.id,
    evidenceRefs: [],
    idempotencyKey: randomUUID(),
  });
  const blank = await post(page, read);
  expect(blank.journal.stamps).toEqual([]);
  expect(blank.journal.notes[0].text).toBe(note);
  const report = {
    kind: "moment",
    activity: "walk",
    retired: false,
    id: randomUUID(),
    date: offset(today, -12),
  };
  const create = {
    operation: "saveEveryday",
    athleteId: a.id,
    expectedVersion: 0,
    accepted: true,
    idempotencyKey: randomUUID(),
    entry: report,
  };
  await post(page, create);
  await post(page, create);
  await post(page, { ...create, idempotencyKey: randomUUID() }, 409);
  await post(
    page,
    { ...create, idempotencyKey: randomUUID(), expectedVersion: 1, entry: { ...report, date: today } },
    409,
  );
  await post(
    page,
    {
      ...create,
      idempotencyKey: randomUUID(),
      entry: { ...report, date: offset(today, 1), id: randomUUID() },
    },
    400,
  );
  expect((await post(page, read)).journal.stamps).toEqual([]);
  await goto(page, "today", a.id);
  await expect(page.locator("#notes").getByText(note)).toBeVisible();
  await button(page, "Quick log");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Ride", exact: true }).click();
  await dialog.getByLabel("Minutes (optional)").fill("24");
  await button(page, "Save entry");
  await expect(page.getByText("Ride · 24 min")).toBeVisible();
  const after = await post(page, read);
  expect(after.journal.stamps).toEqual([]);
  await page.getByLabel("Edit Ride entry").click();
  await dialog.getByRole("button", { name: "Rest", exact: true }).click();
  await button(page, "Save changes");
  await expect(page.getByLabel("Edit Rest entry")).toBeVisible();
  expect((await post(page, read)).journal.stamps).toEqual([]);
  await page.getByLabel("Edit Rest entry").click();
  await button(page, "Remove from journal");
  await button(page, "Remove entry");
  await expect(page.getByLabel("Edit Rest entry")).toHaveCount(0);
  await page.goto("/stamps");
  await expect(page.getByText("Where shall we begin?")).toBeVisible();
  const trail = {
    kind: "trail",
    id: randomUUID(),
    title: "Winding lanes",
    step: 1,
    quiet: false,
    status: "offered",
    why: "Finding some time outside.",
    invitation: "Try an unfamiliar route.",
    criterion: "A walk somewhere new",
  };
  const save = (entry: unknown, expectedVersion = 0, id = a.id, status = 200) =>
    post(page, { ...create, athleteId: id, entry, expectedVersion, idempotencyKey: randomUUID() }, status);
  const art = {
    background: "#674168",
    caption: "NORTH",
    alt: "Distant yellow hills",
    layers: [{ ink: "#fec279", path: "M0 60 Q23 52 42 62 L100 33 L100 100 L0 100 Z" }],
  };
  const stamp = {
    kind: "stamp",
    id: randomUUID(),
    title: "The long way",
    inscription: "You chose the unfamiliar turn.",
    forStep: { trailId: trail.id, step: 1, version: 1 },
    series: "Winding lanes",
    source: { type: "entry", key: "moment:" + report.id, version: 1 },
    art,
    retired: false,
  };
  await save(trail);
  await save(stamp, 0, a.id, 409);
  await save({ ...trail, status: "active" }, 1);
  await save(stamp, 0, a.id, 409);
  stamp.forStep.version = 2;
  await save({ ...stamp, forStep: undefined }, 0, b.id, 400);
  await save(
    { ...stamp, forStep: undefined, source: { type: "entry", key: "trail:" + trail.id, version: 2 } },
    0,
    a.id,
    400,
  );
  await save({ ...stamp, source: { type: "review", id: randomUUID() } }, 0, a.id, 400);
  await save({ ...stamp, source: { type: "workout", id: randomUUID() } }, 0, a.id, 400);
  await save({ ...stamp, art: { ...art, layers: [{ ink: "red", path: "<script>" }] } }, 0, a.id, 400);
  await page.reload();
  await expect(page.getByText(trail.invitation)).toBeVisible();
  await save(stamp);
  await save({ ...stamp, id: randomUUID() }, 0, a.id, 409);
  await save({ ...stamp, id: randomUUID(), forStep: undefined }, 0, a.id, 409);
  await save({ ...trail, status: "active", step: 3 }, 2, a.id, 409);
  await save({ ...trail, status: "active", invitation: "Replace history." }, 2, a.id, 409);
  await save({ ...report, note: "The lane by the park." }, 1);
  const held = await post(page, read);
  expect(held.everyday.book.held).toEqual([stamp.id]);
  expect(held.journal.stamps).toEqual([]);
  expect(held.journal.trails).toEqual([]);
  await page.reload();
  await expect(page.getByText("An entry changed", { exact: true })).toBeVisible();
  await expect(page.getByText(stamp.title)).toHaveCount(0);
  await save(stamp, 1, a.id, 400);
  await save({ ...stamp, source: { ...stamp.source, version: 2 } }, 1);
  await page.reload();
  await page.getByRole("button", { name: /The long way/ }).click();
  await expect(dialog.getByText(stamp.inscription)).toBeVisible();
  await expect(dialog.getByRole("img", { name: art.alt })).toBeVisible();
  await expect(dialog.getByText("NORTH")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Visit that day" })).toHaveAttribute(
    "href",
    "/today?date=" + report.date,
  );
  await page.keyboard.press("Escape");
  await button(page, "Hide stamps");
  await expect(page.getByText("Your stamps are hidden")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Show stamps" })).toBeVisible();
  const hidden = await post(page, read);
  expect(hidden.journal.stamps).toBeNull();
  expect(JSON.stringify(hidden)).not.toContain(stamp.title);
  await save({ ...trail, id: randomUUID() }, 0, a.id, 409);
  await page.getByLabel("Active athlete").selectOption(b.id);
  await expect(page.getByText("Where shall we begin?")).toBeVisible();
  await expect(page.getByText(stamp.title)).toHaveCount(0);
  const other = await post(page, { ...read, athleteId: b.id });
  expect(other.journal.notes).toEqual([]);
  expect(other.journal.stamps).toEqual([]);
  await page.getByLabel("Active athlete").selectOption(a.id);
  await button(page, "Show stamps");
  await expect(page.getByRole("button", { name: /The long way/ })).toBeVisible();
  expect((await post(page, read)).journal.stamps).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await save({ ...report, retired: true }, 2);
  expect((await post(page, read)).journal.stamps).toEqual([]);
});

test("Quiet trails, a standalone surprise and a change of preference", async ({ page }) => {
  const a = await athlete(page);
  const read = { operation: "getToday", athleteId: a.id, date: today };
  const save = (entry: unknown, expectedVersion = 0, status = 200) =>
    post(
      page,
      {
        operation: "saveEveryday",
        accepted: true,
        entry,
        expectedVersion,
        idempotencyKey: randomUUID(),
        athleteId: a.id,
      },
      status,
    );
  const report = { kind: "moment", activity: "rest", id: randomUUID(), date: today, retired: false };
  await save(report);
  const trail = {
    kind: "trail",
    id: randomUUID(),
    title: "Gentle landings",
    step: 1,
    quiet: true,
    status: "active",
    why: "Time to rest.",
    invitation: "Leave room to stop.",
    criterion: "Took time out.",
  };
  const stamp = {
    kind: "stamp",
    id: randomUUID(),
    title: "One deep breath",
    inscription: "You left the afternoon open.",
    source: { type: "entry", key: "moment:" + report.id, version: 1 },
    art: {
      background: "#224366",
      caption: "BLUE",
      alt: "A little blue dot",
      layers: [{ ink: "#89aaff", x: 50, y: 50, r: 24 }],
    },
    retired: false,
  };
  await save({ kind: "motivation", style: "invitations" });
  await save(stamp, 0, 409);
  await save(trail, 0, 409);
  await save({ kind: "motivation", style: "surprises" }, 1);
  await save(trail);
  await save({ ...trail, quiet: false, id: randomUUID() }, 0, 409);
  await goto(page, "stamps", a.id);
  await expect(page.getByText("I’ll keep an eye out.")).toBeVisible();
  await expect(page.getByText(trail.title)).toHaveCount(0);
  await save(stamp);
  await page.reload();
  await expect(page.getByText(stamp.title)).toBeVisible();
  await expect(page.getByText(trail.title)).toHaveCount(0);
  await save({ ...stamp, retired: true }, 1);
  expect((await post(page, read)).journal.stamps).toEqual([]);
});
