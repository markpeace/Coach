import { test, expect } from "@playwright/test";
test("Profile separates TrainerDay preview, approval, readback and disconnect", async ({ page, baseURL }) => {
  test.skip(
    !baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname),
    "Local database only",
  );
  await page.goto("/login");
  await page.getByLabel("Household passphrase").fill(process.env.E2E_PASSPHRASE ?? "fictional-coach-test");
  await page.getByRole("button", { name: "Open Coach" }).click();
  await expect(page).toHaveURL(/\/today/);
  const create = await page.request.post("/api/v1/action", {
    data: {
      operation: "createAthlete",
      name: "Fixture",
      displayName: "Fixture",
      timezone: "Europe/London",
      idempotencyKey: crypto.randomUUID(),
    },
  });
  const { data } = await create.json();
  await page.evaluate((id) => localStorage.setItem("coach-athlete", id), data.id);
  let posts = 0,
    connected = true;
  const date = "2099-01-08",
    weekStart = "2099-01-05";
  const createPlan = await page.request.post("/api/v1/action", {
    data: {
      operation: "createDraftPlan",
      athleteId: data.id,
      weekStart,
      idempotencyKey: crypto.randomUUID(),
      plan: {
        rationale: "Local profile acceptance",
        sessions: [
          {
            key: "ride",
            modality: "cycle",
            date,
            title: "Easy spin",
            intendedStimulus: "An easy ride",
            durationMinutes: 10,
            prescription: {
              durationMinutes: 10,
              intensity: "Easy",
              ride: {
                ftpWatts: 180,
                groups: [
                  {
                    repeats: 1,
                    steps: [{ name: "Settle in", kind: "effort", seconds: 600, startPct: 45 }],
                    cues: [{ pass: 1, step: 1, offset: 20, text: "Test prompt" }],
                  },
                ],
              },
            },
          },
        ],
      },
    },
  });
  expect(createPlan.ok()).toBeTruthy();
  const planId = (await createPlan.json()).data.id;
  const lock = await page.request.post("/api/v1/action", {
    data: {
      operation: "lockPlan",
      planId,
      expectedVersion: 1,
      athleteId: data.id,
      confirmation: "lock",
      idempotencyKey: crypto.randomUUID(),
    },
  });
  expect(lock.ok()).toBeTruthy();
  const target = { type: "plan", planId, sessionKey: "ride", version: 1 },
    receipt = { title: "Easy spin", status: "verified", issues: [], target, date };
  await page.route("**/api/v1/action", async (route) => {
    const op = route.request().postDataJSON();
    if (op.operation !== "trainerDay") return route.continue();
    expect(op.athleteId).toBe(data.id);
    let value: unknown;
    switch (op.action) {
      case "status":
        value = {
          enabled: true,
          ready: connected,
          connected,
          username: "Example rider",
          profile: "Fixture",
          environment: "production",
          ftpWatts: 180,
          recent: posts ? [receipt] : [],
          disconnectCode: "stop",
        };
        break;
      case "preview":
        expect(op.target).toEqual(target);
        value = {
          confirm: "approve",
          username: "Example rider",
          ride: {
            title: "Easy spin",
            date,
            seconds: 600,
            ftpWatts: 180,
            steps: [
              {
                name: "Settle in",
                seconds: 600,
                start: 0,
                startPct: 45,
                endPct: 45,
                notes: [{ timeOffset: 20, text: "Test prompt" }],
              },
            ],
          },
        };
        break;
      case "send":
        expect(op.target).toEqual(target);
        expect(op.confirm).toBe("approve");
        posts++;
        value = receipt;
        break;
      case "disconnect":
        expect(op.confirm).toBe("stop");
        connected = false;
        value = { advice: "Disconnected" };
        break;
      case "check":
        value = { ...receipt, status: "review", issues: ["Missing cue"] };
        break;
      default:
        throw Error("Unexpected operation");
    }
    await route.fulfill({ json: { ok: true, data: value } });
  });
  await page.goto("/athlete");
  const box = page.getByRole("region", { name: "TrainerDay" });
  await expect(box).toContainText("Example rider");
  await expect(box).not.toContainText("10 min test");
  await expect(box).not.toContainText("Connected training · Preview");
  await page.goto("/plan?weekStart=" + weekStart);
  await box.getByRole("button", { name: /Preview .*Easy spin/ }).click();
  await expect(box).toContainText("Test prompt");
  expect(posts).toBe(0);
  await box.getByText("Send to TrainerDay").click();
  await expect(box).toContainText("Verified in TrainerDay");
  await box.getByText("Check calendar").click();
  await expect(box).toContainText("Missing cue");
  expect(posts).toBe(1);
  expect(await box.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await page.goto("/athlete");
  await expect(box).toContainText("Easy spin");
  await box.getByRole("button", { name: "Disconnect", exact: true }).click();
  expect(connected).toBe(true);
  await box.getByText("Confirm disconnect").click();
  await expect(box.getByText("Connect TrainerDay", { exact: true })).toBeVisible();
});

test("the pairing form sends the exact origin and hides the ticket and callback code", async ({ page }) => {
  const { readFile } = await import("node:fs/promises");
  const routeSource = await readFile("src/app/api/trainerday/[step]/route.ts", "utf8");
  const policy = routeSource.match(/"Referrer-Policy": "([^"]+)"/)?.[1];
  expect(policy).toBeTruthy();
  const host = "https://coach.example.test";
  let submitted: Record<string, string> = {};
  await page.route("**/*", async (route) => {
    if (route.request().method() === "POST") {
      submitted = await route.request().allHeaders();
      return route.fulfill({ body: "Complete", contentType: "text/html" });
    }
    await route.fulfill({
      headers: { "Referrer-Policy": policy! },
      contentType: "text/html",
      body: '<form method="post" action="/api/trainerday/start"><button>Continue</button></form>',
    });
  });
  await page.goto(host + "/api/trainerday/connect?ticket=fictional");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Complete")).toBeVisible();
  expect(submitted.origin).toBe(host);
  expect(submitted.referer ?? "").not.toContain("ticket");
});
