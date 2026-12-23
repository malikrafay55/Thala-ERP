// Dashboard and shell screens (0.1.7 M8): the summary sentence and money sentences match the
// API, the report switcher draws one chart and a table with zero rows and a Total, Download CSV
// shows a toast, the boot screen, the no-access screen, the backup indicator's unavailable and
// waiting states, and a lock that survives a reload. Runs in the UI mode after exerciseM5,
// signed in as the first Super Admin. M8_SHOTS=<dir> keeps review screenshots, light and dark,
// at 1366x768 and 1280x720.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { ORIGIN } from "./origin.mjs";
import { navTo, userMenu } from "./nav.mjs";

const SIZES = [
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
];
const PASSWORD = "example-only-222";
const karachiToday = () =>
  new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
/** The way the screen writes money in a sentence: "PKR 7,700.55", "PKR -26,300". */
const pkr = (paisa) => {
  const whole = Math.floor(Math.abs(paisa) / 100).toLocaleString("en-US");
  const cents = Math.abs(paisa) % 100;
  return (
    "PKR " +
    (paisa < 0 ? "-" : "") +
    whole +
    (cents ? "." + String(cents).padStart(2, "0") : "")
  );
};
const count = (n, one, many) => n + " " + (n === 1 ? one : many);

export async function exerciseM8({ page, browser }) {
  await page.setViewportSize(SIZES[0]);
  await page.emulateMedia({ colorScheme: "light" });
  let bearer = "";
  page.on("request", (r) => {
    const value = r.headers().authorization;
    if (value?.startsWith("Bearer ")) bearer = value;
  });
  await navTo(page, "Dashboard");
  await page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
  await page.locator("[data-summary]").waitFor();
  await page.waitForLoadState("networkidle");
  const base = await page.evaluate(() => window.__CLINIC__.url);
  const call = async (method, path, data) => {
    const r = await page.request.fetch(base + path, {
      method,
      headers: {
        authorization: bearer,
        "idempotency-key": crypto.randomUUID(),
        origin: ORIGIN,
      },
      data,
    });
    const body = await r.json();
    assert(r.ok(), method + " " + path + " " + JSON.stringify(body));
    return body.data;
  };
  const today = karachiToday();
  const month = today.slice(0, 7);

  // The summary sentence and the money sentences say what the API says.
  const overview = await call("GET", "/dashboard?month=" + month);
  const alerts = await call("GET", "/alerts");
  const overdue = alerts.filter(
    (x) =>
      x.patient_id &&
      !["lab_order", "consultation"].includes(x.source.kind) &&
      x.bucket === "overdue",
  ).length;
  const low = alerts.filter((x) => x.bucket === "low").length;
  const short = overview.demand.filter((d) => d.shortage).length;
  const summary = (await page.locator("[data-summary]").textContent())
    .replace(/\s+/g, " ")
    .toLowerCase();
  for (const part of [
    count(overview.active, "active child", "active children") + ".",
    overdue
      ? overdue + " overdue for transfusion"
      : "no child overdue for transfusion",
    low ? count(low, "medicine low", "medicines low") : "no medicine low",
    short
      ? count(short, "blood group short", "blood groups short")
      : "every blood group covered",
    count(overview.transfusions, "transfusion", "transfusions") + " given in ",
  ])
    assert(summary.includes(part.toLowerCase()), part + " in: " + summary);
  const balances = await call("GET", "/balances?as_of=" + today);
  const held = balances.reduce((n, b) => n + b.balance_paisa, 0);
  assert.equal(await page.locator("[data-held]").textContent(), pkr(held));
  assert.equal(
    await page.locator("[data-received]").textContent(),
    pkr(overview.finance_paisa["Donations (PKR)"] ?? 0),
  );
  assert.equal(
    await page.locator("[data-spent]").textContent(),
    pkr(overview.finance_paisa["Expenses (PKR)"] ?? 0),
  );
  const pledges = (await call("GET", "/pledges/overdue?month=" + month)).filter(
    (x) => x.due_paisa > x.paid_paisa,
  );
  const money = await page.locator("[data-money-summary]").textContent();
  assert(
    pledges.length
      ? money.includes(
          (pledges.length === 1
            ? "1 pledge is"
            : pledges.length + " pledges are") +
            " overdue, " +
            pkr(pledges.reduce((n, x) => n + x.due_paisa - x.paid_paisa, 0)),
        )
      : money.includes("No pledge is overdue."),
    money,
  );
  // The balance table's last row is every account together.
  await page
    .getByRole("table", { name: /^Balance in each account and fund on / })
    .getByRole("row", { name: /^All accounts/ })
    .waitFor();
  // Blood needed and things needing action sit side by side.
  const left = await page
    .getByRole("region", { name: "Blood needed in the next 30 days" })
    .boundingBox();
  const right = await page
    .getByRole("region", { name: "Needs action" })
    .boundingBox();
  assert(left && right && Math.abs(left.y - right.y) < 2 && left.x < right.x);
  // A number opens its screen.
  await page.locator("[data-figure=patients]").click();
  await page.getByRole("heading", { name: "Patients", exact: true }).waitFor();
  await navTo(page, "Dashboard");
  await page.locator("[data-summary]").waitFor();
  console.log(
    "PASS dashboard summary and money sentences match the API, balance table, blood and action lists side by side, linked numbers",
  );

  // Report switcher: one chart and a table with every blood group, zero rows kept, and a Total.
  const reports = page.locator("select[name=report]");
  const keys = await reports
    .locator("option")
    .evaluateAll((xs) => xs.map((x) => x.value));
  assert.equal(keys.length, 12);
  await reports.selectOption("blood-groups");
  const groups = page.locator("[data-report=blood-groups]");
  await groups.waitFor();
  const body = await groups
    .locator("tbody tr")
    .evaluateAll((rows) =>
      rows.map((r) => Array.from(r.cells, (c) => c.textContent)),
    );
  assert.deepEqual(
    body.map((r) => r[0]),
    ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"],
  );
  const api = await call("GET", "/reports/blood-groups?month=" + month);
  assert.deepEqual(body, api.rows.slice(0, 8));
  const total = await groups.locator("tfoot [data-total] td").allTextContents();
  assert.equal(total[0], "Total");
  assert.equal(
    Number(total[1]),
    body.reduce((n, r) => n + Number(r[1]), 0),
  );
  assert.equal(await groups.locator(".recharts-wrapper").count(), 1);
  // Recharts draws no rectangle for a zero bar; the table still lists that group.
  assert.equal(
    await groups.locator(".recharts-bar-rectangle").count(),
    body.filter((r) => Number(r[1]) > 0).length,
  );
  await reports.selectOption("ledger");
  await page.locator("[data-report=ledger]").waitFor();
  assert.equal(await page.locator(".recharts-wrapper").count(), 0);
  await reports.selectOption("monthly-transfusions");
  const monthly = page.locator("[data-report=monthly-transfusions]");
  await monthly.waitFor();
  assert.doesNotMatch(
    await monthly.locator("table").textContent(),
    /\d{4}-\d{2}-\d{2}/,
  );
  console.log(
    "PASS report switcher: 12 reports, blood groups with zero rows and Total match the API, one chart, dates as 22 Dec 2026",
  );

  // Download CSV shows a toast with the saved file name; A4 report opens the preview.
  await reports.selectOption("blood-groups");
  await groups.waitFor();
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes("/reports/blood-groups/save") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Download CSV" }).click();
  const name = (await (await saved).json()).data;
  assert.match(name, /^[\w-]+_\d{4}-\d{2}-\d{2}\.csv$/);
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Saved " + name })
    .waitFor();
  await page.getByRole("button", { name: "A4 report", exact: true }).click();
  await page.locator(".paper").waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator(".paper").waitFor({ state: "hidden" });
  console.log("PASS dashboard Download CSV toast and A4 report preview");

  // Fits 1366x768 and 1280x720 in light and dark, with review screenshots when asked.
  const shots = process.env.M8_SHOTS;
  // The theme follows the system setting live; wait until the page has switched.
  const scheme = async (target, name) => {
    await target.emulateMedia({ colorScheme: name });
    await target.waitForFunction(
      (dark) => document.documentElement.classList.contains("dark") === dark,
      name === "dark",
    );
    // Buttons fade between themes; let the transition finish.
    await target.waitForTimeout(400);
  };
  // The CSV toast closes by itself; screenshots are taken without it.
  await page
    .locator("[data-sonner-toast]")
    .first()
    .waitFor({ state: "detached", timeout: 15000 });
  const fits = async (label) => {
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    assert(extra <= 1, label + " overflows by " + extra + " px");
  };
  for (const mode of ["light", "dark"]) {
    await scheme(page, mode);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      for (const screen of ["Dashboard", "Data import and export"]) {
        await navTo(page, screen);
        await page.locator("main h1").first().waitFor();
        await page.waitForLoadState("networkidle");
        await fits(screen + " " + mode + " " + size.width);
        await page.evaluate(() => {
          window.scrollTo(0, 0);
          document.querySelector("main")?.scrollTo(0, 0);
        });
        if (shots) {
          const dir = join(shots, mode);
          await mkdir(dir, { recursive: true });
          const slug = screen === "Dashboard" ? "dashboard" : "data";
          await page.screenshot({
            path: join(dir, slug + "-" + size.width + ".png"),
          });
          if (slug === "dashboard" && size.width === 1366)
            await page.screenshot({
              path: join(dir, "dashboard-full.png"),
              fullPage: true,
            });
        }
      }
    }
  }
  await scheme(page, "light");
  await page.setViewportSize(SIZES[0]);
  console.log(
    "PASS dashboard and data import and export fit 1366x768 and 1280x720 in light and dark",
  );

  const shot = async (name, target = page) => {
    if (!shots) return;
    for (const mode of ["light", "dark"]) {
      await scheme(target, mode);
      const dir = join(shots, mode);
      await mkdir(dir, { recursive: true });
      await target.screenshot({ path: join(dir, name + ".png") });
    }
    await scheme(target, "light");
  };

  // Backup indicator: unavailable when the status cannot be read, then copies waiting to upload.
  const status = "**/api/v1/backup/status";
  await page.route(status, (r) =>
    r.fulfill({
      status: 500,
      json: { error: { code: "INTERNAL", message: "Synthetic failure" } },
    }),
  );
  await page.reload();
  const indicator = page.getByRole("button", { name: /^Backup status: / });
  await page
    .getByRole("button", { name: /^Backup status: Backup status unavailable/ })
    .waitFor({ timeout: 20000 });
  assert.equal(
    await indicator.getAttribute("data-backup-state"),
    "unavailable",
  );
  await indicator.click();
  await page.getByText(/^Backup status unavailable\. /).waitFor();
  await shot("backup-unavailable");
  await page.unroute(status);
  await page.route(status, async (r) => {
    const real = await (await r.fetch()).json();
    real.data = {
      ...real.data,
      local_at: real.data.local_at ?? new Date().toISOString(),
      local_color: real.data.local_at ? real.data.local_color : "green",
      cloud_configured: true,
      pending: 3,
    };
    await r.fulfill({ json: real });
  });
  await page.getByRole("button", { name: "Check now" }).click();
  await page
    .getByRole("button", { name: /3 copies waiting to upload$/ })
    .waitFor();
  assert.equal(await indicator.getAttribute("data-backup-state"), "pending");
  await page
    .getByRole("dialog")
    .getByText(/3 copies waiting to upload/)
    .waitFor();
  await shot("backup-pending");
  await page.keyboard.press("Escape");
  await page.unroute(status);
  console.log(
    "PASS backup indicator shows Unavailable with Check now, and copies waiting to upload",
  );

  // Boot screen: checking the saved session, then a failed check with Try again and Sign out.
  let release;
  const held_ = new Promise((resolve) => (release = resolve));
  const me = "**/api/v1/auth/me";
  await page.route(me, async (r) => {
    await held_;
    await r.abort();
  });
  await page.reload();
  await page
    .locator("[data-boot]")
    .getByText("Checking your session")
    .waitFor();
  await shot("boot-checking");
  release();
  await page
    .locator("[data-boot]")
    .getByRole("heading", { name: "Your session could not be checked" })
    .waitFor();
  assert(await page.getByRole("button", { name: "Sign out" }).isVisible());
  await shot("boot-failed");
  await page.unroute(me);
  await page.getByRole("button", { name: "Try again" }).click();
  await page.locator("[data-boot]").waitFor({ state: "detached" });
  await page.getByRole("heading", { name: /^(Today|Patients)$/ }).waitFor();
  console.log(
    "PASS boot screen while the session is checked, failure with Try again and Sign out, recovers",
  );

  // A lock survives a reload: the password is asked again before any screen shows.
  await navTo(page, "Dashboard");
  await page.locator("[data-summary]").waitFor();
  await userMenu(page, "Lock screen");
  const lock = page.getByRole("dialog", { name: "Screen locked" });
  await lock.waitFor();
  await page.reload();
  await lock.waitFor();
  assert.equal(await page.locator("[data-summary]").count(), 0);
  assert.equal(await page.locator("main h1").count(), 0);
  await shot("lock-after-reload");
  await lock.locator("#lock-password").fill(PASSWORD);
  await lock.getByRole("button", { name: "Continue" }).click();
  await lock.waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: /^(Today|Patients)$/ }).waitFor();
  console.log("PASS lock survives a reload and unlocks with the password");

  // An account with no access sees one plain screen, not an empty shell.
  const user = await call("POST", "/users", {
    username: "m8-no-access",
    password: PASSWORD,
    role: "manager",
  });
  const mine = await call("GET", "/auth/me");
  const put = await page.request.fetch(
    base + "/users/" + user.id + "/permissions",
    {
      method: "PUT",
      headers: {
        authorization: bearer,
        "if-match": user.updated_at,
        origin: ORIGIN,
      },
      data: Object.fromEntries(
        Object.keys(mine.permissions).map((k) => [k, "none"]),
      ),
    },
  );
  assert(put.ok(), "permissions " + put.status() + " " + (await put.text()));
  const context = await browser.newContext({ viewport: SIZES[0] });
  const other = await context.newPage();
  other.setDefaultTimeout(10000);
  await other.addInitScript(
    (config) => (window.__CLINIC__ = config),
    await page.evaluate(() => window.__CLINIC__),
  );
  await other.goto(ORIGIN);
  await other.locator('[name="username"]').fill("m8-no-access");
  await other.locator('[name="password"]').fill(PASSWORD);
  await other.getByRole("button", { name: "Sign in", exact: true }).click();
  await other
    .getByRole("heading", { name: "This account has no access yet" })
    .waitFor();
  assert(
    await other
      .getByRole("heading", { name: "Nothing to open yet" })
      .isVisible(),
  );
  assert(
    await other.getByRole("button", { name: /^Account menu/ }).isVisible(),
  );
  assert(await other.getByRole("button", { name: "Sign out" }).isVisible());
  await shot("no-access", other);
  await context.close();
  console.log("PASS account with no access sees the no-access screen");
  if (shots) console.log("M8 screenshots in " + shots);
}
