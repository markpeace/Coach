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
  const target = { type: "test", date: "2099-01-01" },
    receipt = { title: "Easy spin", status: "verified", issues: [], target, date: target.date };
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
          today: target.date,
          ftpWatts: 180,
          recent: posts ? [receipt] : [],
          disconnectCode: "stop",
        };
        break;
      case "preview":
        value = {
          confirm: "approve",
          username: "Example rider",
          ride: {
            title: "Easy spin",
            date: target.date,
            seconds: 600,
            ftpWatts: 180,
            steps: [
              {
                name: "Settle in",
                seconds: 120,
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
  await box.getByText("Preview a 10 min test today").click();
  await expect(box).toContainText("Test prompt");
  expect(posts).toBe(0);
  await box.getByText("Send to TrainerDay").click();
  await expect(box).toContainText("Verified in TrainerDay");
  await box.getByText("Check calendar").click();
  await expect(box).toContainText("Missing cue");
  expect(posts).toBe(1);
  expect(await box.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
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
