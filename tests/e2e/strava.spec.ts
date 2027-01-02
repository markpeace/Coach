import { test, expect } from "@playwright/test";
test("Profile checks the selected account, flags overlap and confirms disconnection", async ({
  page,
  baseURL,
}) => {
  test.skip(!baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname), "Local only");
  await page.goto("/login");
  await page.getByLabel("Household passphrase").fill(process.env.E2E_PASSPHRASE ?? "fictional-coach-test");
  await page.getByRole("button", { name: "Open Coach" }).click();
  await expect(page).toHaveURL(/\/today/);
  const response = await page.request.post("/api/v1/action", {
    data: {
      operation: "createAthlete",
      displayName: "Sam",
      name: "Sample profile",
      timezone: "Europe/London",
      idempotencyKey: crypto.randomUUID(),
    },
  });
  const { data } = await response.json();
  await page.evaluate((id) => localStorage.setItem("coach-athlete", id), data.id);
  let active = true,
    connected = true,
    checks = 0;
  const summary = {
    sport: "Ride",
    commute: true,
    manual: false,
    elapsedSeconds: 1680,
    movingSeconds: 1320,
    metres: 7500,
    meanBpm: 118,
    ascentMetres: 49,
  };
  await page.route("**/api/v1/action", async (route) => {
    const op = route.request().postDataJSON();
    if (op.operation !== "strava") return route.continue();
    expect(op.athleteId).toBe(data.id);
    if (op.action === "sync") checks++;
    if (op.action === "pause") active = false;
    if (op.action === "resume") active = true;
    if (op.action === "disconnect") {
      expect(op.confirm).toEqual("example");
      connected = false;
    }
    if (op.action === "history") {
      expect(op.from).toBe("2024-01-01");
      expect(op.sport).toBe("cycle");
    }
    if (op.action === "inspect") {
      expect(op.recordId).toBe("example-ride");
      expect(op.binMinutes).toBe(2);
      const sample = { mean: 127, seconds: 117, peak: 154 };
      return route.fulfill({
        json: {
          ok: true,
          data: {
            available: true,
            connected: true,
            result: "inspected",
            summary: { ...summary, onlyYou: true, caloriesKcal: 381 },
            recordId: op.recordId,
            series: {
              binMinutes: 2,
              excludesRecordedStops: true,
              windows: [
                {
                  fromSecond: 0,
                  toSecond: 120,
                  bpm: sample,
                  watts: { mean: 0, seconds: 45 },
                  cadence: { mean: null, seconds: 0 },
                  speedMps: { mean: null, seconds: 0 },
                },
              ],
            },
          },
        },
      });
    }
    const feed = {
      history: {
        count: 28,
        oldest: "2024-01-01",
        latest: "2027-01-02",
        inProgress: false,
        completedAt: "2027-01-02T09:43:00Z",
        includesPrivate: true,
      },
      active,
      lastSuccess: active ? "2027-01-02T09:43:00Z" : null,
      activities: active
        ? [
            {
              recordId: "example-ride",
              start: "2026-12-31T08:00:00Z",
              day: "2026-12-31",
              summary,
              possibleDuplicateOf: null,
            },
            {
              start: "2027-01-02T09:00:00Z",
              day: "2027-01-02",
              summary: {
                ...summary,
                sport: "VirtualRide",
                commute: false,
                elapsedSeconds: 1800,
                movingSeconds: 1800,
                metres: 12600,
                meanBpm: 132,
                meanWatts: 112,
                powerSource: "device",
                ascentMetres: null,
              },
              possibleDuplicateOf: "TrainerDay",
            },
          ]
        : [],
    };
    return route.fulfill({
      json: {
        ok: true,
        data: {
          available: true,
          connected,
          scheduled: true,
          historyEnabled: true,
          includesPrivate: true,
          profile: "Sam",
          confirm: "example",
          feed: connected ? feed : undefined,
          revoked: connected ? undefined : true,
          setupUrl: "https://coach.example/athlete#strava",
        },
      },
    });
  });
  await page.goto("/athlete#strava");
  const panel = page.getByRole("region", { name: "Strava", exact: true });
  await expect(panel.getByText(/already be in TrainerDay/)).toBeVisible();
  await expect(panel.getByText(/7.5 km/)).toBeVisible();
  await expect(panel.getByText(/22 min moving/)).toBeVisible();
  await expect(panel.getByText(/112 W/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  if (process.env.COACH_FIXTURE_SCREEN)
    await panel.screenshot({
      path: process.env.COACH_FIXTURE_SCREEN + "-" + test.info().project.name + ".png",
    });
  await panel.getByText("Check now").click();
  await expect.poll(() => checks).toBe(1);
  await expect(panel.getByText("1 extra activity")).toBeVisible();
  await expect(panel.getByText("28 activities saved")).toBeVisible();
  await panel.getByLabel("From", { exact: true }).fill("2024-01-01");
  await panel.getByRole("combobox", { name: "Sport", exact: true }).selectOption("cycle");
  await panel.getByRole("combobox", { name: "Intervals", exact: true }).selectOption("2");
  await panel.getByText("Browse history").click();
  await expect(panel.getByText("Matching activities")).toBeVisible();
  await panel.getByText("View session").click();
  await expect(panel.getByText(/127 bpm \(117s\).*0 W \(45s\)/)).toBeVisible();
  await expect(panel.getByText(/381 kcal estimated/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await panel.getByText("Manage connection").click();
  await panel.getByText("Pause checks").click();
  await expect(panel.getByText(/7.5 km/)).toHaveCount(0);
  await panel.getByText("Resume").click();
  await expect(panel.getByText(/7.5 km/)).toBeVisible();
  await panel.getByText("Disconnect Strava").click();
  await panel.getByText("Cancel").click();
  expect(connected).toBe(true);
  await panel.getByText("Disconnect Strava").click();
  await panel.getByText("Confirm disconnect").click();
  await expect(panel.getByText(/Strava disconnected/)).toBeVisible();
  await panel.getByText(/Set up Strava for Sam/).click();
  await expect(panel.getByLabel("Client Secret")).toHaveAttribute("type", "password");
  await expect(panel.getByRole("checkbox", { name: /I accept/ })).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: /Only You/ })).toBeChecked();
  await expect(panel.getByRole("checkbox", { name: /Import my exercise history/ })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});
