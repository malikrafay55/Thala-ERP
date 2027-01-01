// Money and staff screens (0.1.7 M5): attendance grid, salaries, cash book,
// payment setup and donors. Runs in the UI mode after exerciseUi, signed in as
// the first Super Admin. Set M5_SHOTS=<dir> to keep review screenshots of each
// screen and its key states, light and dark, at 1366x768.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { ORIGIN } from "./origin.mjs";
import { DIALOG, navTo } from "./nav.mjs";

const WIDE = { width: 1366, height: 768 };
const karachiToday = () =>
  new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
const shift = (month, by) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const monthDays = (month) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const png = async (page) =>
  page.locator("main h1").first().screenshot({ type: "png" });

export async function exerciseM5({ page, browser }) {
  await page.setViewportSize(WIDE);
  await page.emulateMedia({ colorScheme: "light" });
  let bearer = "";
  page.on("request", (r) => {
    const value = r.headers().authorization;
    if (value?.startsWith("Bearer ")) bearer = value;
  });
  const go = (name) => navTo(page, name);
  await go("Cash book");
  await page.getByRole("heading", { name: "Cash book" }).waitFor();
  await page.waitForLoadState("networkidle");
  const base = await page.evaluate(() => window.__CLINIC__.url);
  const call = async (method, path, data, revision) => {
    const r = await page.request.fetch(base + path, {
      method,
      headers: {
        authorization: bearer,
        "idempotency-key": crypto.randomUUID(),
        origin: ORIGIN,
        ...(revision ? { "if-match": revision } : {}),
      },
      data,
    });
    const body = await r.json();
    assert(r.ok(), method + " " + path + " " + JSON.stringify(body));
    return body.data;
  };
  const dialog = () => page.locator(DIALOG).first();
  const submit = async (label) => {
    await dialog().getByRole("button", { name: label, exact: true }).click();
    await page.locator(DIALOG).waitFor({ state: "hidden" });
  };
  const today = karachiToday();
  const month = today.slice(0, 7);
  const staff = await call("GET", "/staff?sort=name");
  const cash = (await call("GET", "/payment-accounts"))[0];

  // The earlier print fixture may have created its draft just before a
  // Karachi month rollover. Keep a current draft for proration and choose
  // an unused past month for the create, approve and undo workflow.
  const runs = await call("GET", "/payroll-runs?limit=100");
  const used = new Set(runs.map((run) => run.month));
  if (!used.has(month))
    await call("POST", "/payroll-runs", { month, account_id: cash.id });
  let previous = shift(month, -1);
  while (used.has(previous)) previous = shift(previous, -1);
  const openPastMonth = async () => {
    const back = page.getByRole("button", { name: "Previous month" });
    const first = page.locator("th[data-date]").first();
    await first.waitFor();
    const displayed = (await first.getAttribute("data-date")).slice(0, 7);
    for (let m = displayed; m > previous; m = shift(m, -1)) {
      await back.click();
      await page.locator('th[data-date="' + shift(m, -1) + '-01"]').waitFor();
    }
  };

  // Donors: two monthly donors behind on their pledges; a donor's page shows
  // only that donor's overdue pledge.
  const donors = [];
  for (const [name, pledge] of [
    ["Synthetic pledge donor one", 120000],
    ["Synthetic pledge donor two", 340000],
  ])
    donors.push(
      await call("POST", "/financial-donors", {
        name,
        phone: null,
        email: null,
        city: "Kotli",
        country: "Pakistan",
        kind: "monthly",
        pledge_paisa: pledge,
        pledge_start: "2025-01-01",
        pledge_end: null,
        district_id: null,
        tehsil_id: null,
        village_id: null,
      }),
    );
  const [one] = await call("GET", "/pledges/overdue?donor_id=" + donors[0].id);
  assert.equal(one.donor_id, donors[0].id);
  await go("Donors");
  await page
    .locator("[data-donor-pledges]")
    .getByText("Synthetic pledge donor two", { exact: true })
    .waitFor();
  // Behind on pledge keeps only donors who are behind; Everyone brings the rest back.
  await page.getByRole("combobox", { name: "Show donors" }).click();
  await page.getByRole("option", { name: "Behind on pledge" }).click();
  await page
    .getByRole("row", { name: "Open Synthetic pledge donor two" })
    .waitFor();
  const listed = await page
    .getByRole("table", { name: "Donors" })
    .locator("tbody tr")
    .allInnerTexts();
  assert(
    listed.every((t) => /behind/.test(t)),
    "only donors behind on a pledge: " + listed.join(" | "),
  );
  await page.getByRole("combobox", { name: "Show donors" }).click();
  await page.getByRole("option", { name: "Everyone" }).click();
  await page
    .getByRole("row", { name: "Open Synthetic pledge donor one" })
    .first()
    .click();
  await page
    .getByRole("heading", { name: "Synthetic pledge donor one" })
    .waitFor();
  const short = one.due_paisa - one.paid_paisa;
  await page
    .getByText(
      "Pledge behind by PKR " +
        (short / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }),
    )
    .waitFor();
  assert.equal(await page.getByText("Synthetic pledge donor two").count(), 0);
  const back = page.getByRole("button", { name: "Back to all donors" });
  const box = await back.boundingBox();
  assert(box && box.x < 400, "Back to all donors sits on the left");
  console.log(
    "PASS overdue pledges are filtered to the open donor, back link on the left",
  );

  // Attendance, selected month (every day is past): Fill marks the weekly off
  // day as Off and working days as P; a date column becomes a public holiday
  // in one action; saved totals match GET /attendance/summary.
  await go("Attendance");
  await page
    .getByRole("button", { name: "Fill working days present" })
    .waitFor();
  await openPastMonth();
  const summary0 = await call("GET", "/attendance/summary?month=" + previous);
  const off = summary0.weekly_off_day;
  await page.getByRole("button", { name: "Fill working days present" }).click();
  const target = staff.find((s) => s.name === "Synthetic Staff 2") ?? staff[1];
  const cell = (d) =>
    page.locator(
      `tr[data-staff="${target.name}"] button[data-date="${previous}-${String(d).padStart(2, "0")}"]`,
    );
  const days = monthDays(previous);
  const weekdays = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
  ];
  let offDays = 0;
  for (let d = 1; d <= days; d++) {
    const wd = new Date(
      Date.parse(`${previous}-${String(d).padStart(2, "0")}T00:00:00Z`),
    ).getUTCDay();
    const label = await cell(d).getAttribute("aria-label");
    if (weekdays[wd] === off) {
      offDays++;
      assert.match(label, /Weekly off$/, "day " + d);
    } else if (!/Public holiday|Absent|Paid leave|Half day/.test(label))
      assert.match(label, /Present$/, "day " + d);
  }
  assert(offDays >= 4, "weekly off days " + offDays);
  // Mark the 10th as a public holiday for everyone (one action).
  const holiday = `${previous}-10`;
  await page.locator(`th[data-date="${holiday}"]`).getByRole("button").click();
  await page
    .getByRole("menuitem", { name: "Mark as public holiday for everyone" })
    .click();
  const holidays = await page
    .locator(`tbody button[data-date="${holiday}"]`)
    .evaluateAll((xs) => xs.map((x) => x.getAttribute("aria-label")));
  assert(holidays.length >= 30, "holiday cells " + holidays.length);
  assert(holidays.every((l) => /Public holiday$/.test(l)));
  // Unsaved marks: the grid says so (the update check reads it), changing the month asks
  // to save or discard, and leaving the screen asks first.
  assert.equal(await page.locator('[data-unsaved="true"]').count(), 1);
  await page.getByRole("button", { name: "Next month" }).click();
  const ask = page.getByRole("alertdialog", { name: /^Save the changes to / });
  await ask.getByRole("button", { name: "Discard changes" }).waitFor();
  await ask.getByRole("button", { name: "Stay" }).click();
  await ask.waitFor({ state: "hidden" });
  assert.match(
    await page
      .locator(`tbody button[data-date="${holiday}"]`)
      .first()
      .getAttribute("aria-label"),
    /Public holiday$/,
  );
  await go("Salaries");
  const leave = page.getByRole("alertdialog", {
    name: "Leave attendance without saving?",
  });
  await leave.getByRole("button", { name: "Stay" }).click();
  await leave.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Save attendance" }).waitFor();
  await page.getByRole("button", { name: "Save attendance" }).click();
  await page.getByText("Attendance saved").waitFor();
  const summary = await call("GET", "/attendance/summary?month=" + previous);
  const mine = summary.rows.find((r) => r.staff_id === target.id);
  assert.equal(mine.public_holidays, 1);
  assert.equal(
    mine.weekly_off,
    offDays -
      (weekdays[new Date(holiday + "T00:00:00Z").getUTCDay()] === off ? 1 : 0),
  );
  await page
    .locator(`tr[data-staff="${target.name}"]`)
    .getByText(
      `Present ${mine.present}, Absent ${mine.absent}, Paid leave ${mine.paid_leave}, Half day ${mine.half_days}, Public holiday ${mine.public_holidays}`,
    )
    .waitFor({ state: "attached" });
  console.log(
    "PASS attendance: Fill writes Off on the weekly off day, a date column becomes a public holiday, unsaved marks ask before a month change or leaving, saved totals match the summary API",
  );

  // Mark today: one large choice per person; P, A, H and L choose and move
  // down, arrows move between people; the month grid below follows. Leaving and
  // coming back opens the screen on this month again.
  // The clinic day (Asia/Karachi), as the screen uses it.
  const now = karachiToday();
  const dayName = weekdays[new Date(now + "T00:00:00Z").getUTCDay()];
  const settings = await call("GET", "/clinic-settings");
  if (dayName === (settings.weekly_off ?? "sunday")) {
    // On the weekly off day Mark today gives way to a line saying so; move the off day to check
    // the marking itself, and put it back after.
    await go("Salaries");
    await go("Attendance");
    await page.locator("[data-off-today]").waitFor();
    assert.equal(await page.locator("[data-today-row]").count(), 0);
    await call("PUT", "/clinic-settings", {
      settings: {
        weekly_off: weekdays[(weekdays.indexOf(dayName) + 1) % 7],
        slip_reminder: settings.slip_reminder ?? "",
      },
      reason: "Synthetic check of Mark today",
    });
  }
  await go("Salaries");
  await go("Attendance");
  const todayRows = page.locator("[data-today-row]");
  await todayRows.first().waitFor();
  const firstName = await todayRows.first().getAttribute("data-today-staff");
  const secondName = await todayRows.nth(1).getAttribute("data-today-staff");
  await todayRows.first().focus();
  await page.keyboard.press("a");
  // Focus moved to the next person, who is marked Half day with H.
  await page.keyboard.press("h");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  const todayCell = (name) =>
    page.locator(`tr[data-staff="${name}"] button[data-date="${now}"]`);
  // A then Right on the first person: Absent moves on to Half day.
  assert.match(
    await todayCell(firstName).getAttribute("aria-label"),
    /Half day$/,
  );
  assert.match(
    await todayCell(secondName).getAttribute("aria-label"),
    /Half day$/,
  );
  await todayRows.first().getByRole("radio", { name: "Leave" }).click();
  assert.equal(
    await todayRows
      .first()
      .getByRole("radio", { name: "Leave" })
      .getAttribute("aria-checked"),
    "true",
  );
  assert.match(
    await todayCell(firstName).getAttribute("aria-label"),
    /Paid leave$/,
  );
  await page.getByRole("button", { name: "Save attendance" }).click();
  await page.getByText("Attendance saved").waitFor();
  const marked = await call("GET", "/attendance?month=" + now.slice(0, 7));
  const byName = (n) => staff.find((s) => s.name === n)?.id;
  assert.equal(
    marked.find((m) => m.staff_id === byName(firstName) && m.work_date === now)
      ?.status,
    "paid_leave",
  );
  assert.equal(
    marked.find((m) => m.staff_id === byName(secondName) && m.work_date === now)
      ?.status,
    "half_day",
  );
  if (dayName === (settings.weekly_off ?? "sunday"))
    await call("PUT", "/clinic-settings", {
      settings: {
        weekly_off: settings.weekly_off ?? "sunday",
        slip_reminder: settings.slip_reminder ?? "",
      },
      reason: "Synthetic check of Mark today",
    });
  console.log(
    "PASS attendance: Mark today sets one person with a key or a click, moves with the arrows and saves today's marks; on the weekly off day it says so instead",
  );

  // Approve the selected month: attendance locks with the owner's message;
  // Undo approval (Super Admin, reason) opens it; edit; approve again.
  const approve = async () => {
    const run = await call("POST", "/payroll-runs", {
      month: previous,
      account_id: cash.id,
    });
    return call(
      "POST",
      "/payroll-runs/" + run.id + "/approve",
      { confirmation: true },
      run.updated_at,
    );
  };
  await approve();
  await go("Salaries");
  await go("Attendance");
  await openPastMonth();
  const lockText = new RegExp(
    `Salary for \\w+ \\d{4} is approved\\. Undo it to change attendance\\.`,
  );
  await page.getByText(lockText).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Save attendance" }).count(),
    0,
  );
  assert(await cell(3).isDisabled(), "locked cells are read only");
  await page.getByRole("button", { name: "Undo approval" }).click();
  await page.locator(DIALOG + ' [name="reason"]').fill("Holiday marked late");
  await submit("Undo approval");
  await page.getByText(lockText).waitFor({ state: "hidden" });
  await cell(3).click();
  await page.getByRole("button", { name: "Save attendance" }).click();
  await page.getByText("Attendance saved").waitFor();
  await approve();
  console.log(
    "PASS undo approval from attendance, change a day, approve the month again",
  );

  // Salaries: proration hints for the Super Admin only (owner rule C6).
  await call("PUT", "/attendance", {
    month,
    entries: [
      { staff_id: target.id, work_date: month + "-01", status: "half_day" },
    ],
  });
  await go("Salaries");
  const runRow = page
    .locator("main tbody tr")
    .filter({ has: page.getByText(target.name, { exact: true }) });
  await runRow.getByText(/Check pay for 1 half day/).waitFor();
  // Adjustment columns that are 0 for everyone are left out, so find Net pay by its header.
  const netIndex = await page
    .locator("main thead th")
    .evaluateAll((ths) =>
      ths.findIndex((th) => th.textContent.trim() === "Net pay"),
    );
  assert(netIndex >= 0, "Net pay column shown");
  const align = await runRow
    .locator("td")
    .nth(netIndex)
    .evaluate((el) => getComputedStyle(el).textAlign);
  assert.equal(align, "right", "net pay right aligned");
  const me = await call("GET", "/auth/me");
  const clerk = await call("POST", "/users", {
    username: "m5-clerk",
    password: "example-only-222",
    role: "manager",
  });
  const grants = Object.fromEntries(
    Object.keys(me.permissions).map((k) => [k, "none"]),
  );
  grants.hr = "edit";
  await call(
    "PUT",
    "/users/" + clerk.id + "/permissions",
    grants,
    clerk.updated_at,
  );
  const context = await browser.newContext({ viewport: WIDE });
  const other = await context.newPage();
  other.setDefaultTimeout(10000);
  await other.addInitScript(
    (config) => (window.__CLINIC__ = config),
    await page.evaluate(() => window.__CLINIC__),
  );
  await other.goto(ORIGIN);
  await other.locator('[name="username"]').fill("m5-clerk");
  await other.locator('[name="password"]').fill("example-only-222");
  await other.getByRole("button", { name: "Sign in", exact: true }).click();
  await other.getByRole("navigation", { name: "Main navigation" }).waitFor();
  await navTo(other, "Salaries");
  await other
    .locator("main tbody tr")
    .filter({ has: other.getByText(target.name, { exact: true }) })
    .waitFor();
  assert.equal(await other.getByText(/Check pay for/).count(), 0);
  assert.equal(
    await other.getByRole("button", { name: "Undo approval" }).count(),
    0,
  );
  await context.close();
  console.log(
    "PASS salaries: right-aligned amounts, proration hints for the Super Admin only",
  );

  // Cash book: money spent with a bill; the thumbnail opens the preview; the
  // running balance ends at the balance in the summary and the account
  // balances; a balance below zero is flagged.
  await go("Cash book");
  await page.getByRole("button", { name: "Add money spent" }).click();
  await page.locator(DIALOG + ' [name="amount"]').fill("2400");
  await page.locator(DIALOG + ' [name="payee"]').fill("Synthetic printers");
  await page
    .locator(DIALOG + ' [name="account_id"]')
    .selectOption({ index: 1 });
  await page.locator(DIALOG + ' [name="fund"]').selectOption("general");
  await page
    .locator(DIALOG + ' [name="category_id"]')
    .selectOption({ label: "Office Supplies (not from Zakat)" });
  await page
    .locator(DIALOG + ' [name="notes"]')
    .fill("Registration slips, 500 copies");
  await page.locator(DIALOG + " input[type=file]").setInputFiles({
    name: "printers-bill.png",
    mimeType: "image/png",
    buffer: await png(page),
  });
  await page
    .getByRole("button", { name: "Remove printers-bill.png" })
    .waitFor();
  await submit("Save entry");
  const spent = page
    .locator("main tbody tr")
    .filter({ hasText: "Synthetic printers" });
  await spent.getByRole("button", { name: /^Open bill for receipt / }).click();
  const viewer = page.getByRole("dialog", { name: /^Bill for / });
  await viewer.waitFor();
  await viewer.locator("img").first().waitFor();
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  const receipt = (await spent.locator("td").nth(1).innerText()).trim();
  assert.match(receipt, /^\S+$/, "receipt number without stray spaces");
  const details = await spent.locator("td").nth(2).innerText();
  assert(!/,\s*,/.test(details), "no double commas: " + details);
  const closing = async () => {
    const balances = await call("GET", "/balances?as_of=" + today);
    return balances.reduce((n, b) => n + b.balance_paisa, 0);
  };
  const figure = (paisa) =>
    (paisa < 0 ? "-" : "") +
    (Math.abs(paisa) / 100).toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  // The last line of the month (last page when the book pages).
  const lastBalance = async () => {
    const next = page.getByRole("button", { name: "Next", exact: true });
    while ((await next.count()) && (await next.isEnabled())) await next.click();
    // The balance after the last entry that counts (cancelled ones show a word).
    const cells = await page
      .locator("main tbody tr")
      .evaluateAll((rows) =>
        rows.map((r) => (r.children[6]?.textContent ?? "").trim()),
      );
    return cells.filter((t) => /^-?[\d,]+(\.\d+)?$/.test(t)).at(-1);
  };
  const summaryText = () => page.locator("[data-cash-summary]").innerText();
  assert.equal(await lastBalance(), figure(await closing()));
  // One summary panel: money now, the month's statement, funds and the account grid.
  await page
    .getByRole("region", { name: /^Money summary for \w+ \d{4}$/ })
    .waitFor();
  assert.equal(
    await page.locator("[data-cash-now]").innerText(),
    "PKR " + figure(await closing()),
    await summaryText(),
  );
  const statement = await page.locator("[data-cash-month] dt").allInnerTexts();
  assert.deepEqual(statement, [
    "Money at the start of the month",
    "Money received",
    "Money spent",
    "Money now",
  ]);
  assert.equal(
    await page
      .locator("[data-cash-month] div")
      .filter({ hasText: "Money now" })
      .last()
      .locator("dd")
      .innerText(),
    "PKR " + figure(await closing()),
  );
  // Each fund with its balance and rule; Zakat never pays running costs.
  for (const f of ["general", "sadaqah", "zakat"])
    await page.locator(`[data-fund=${f}]`).waitFor();
  await page
    .locator("[data-fund=zakat]")
    .getByText(
      "Only for care of eligible patients. Never for rent, bills or salaries.",
    )
    .waitFor();
  // Where the money is kept: one row per account by fund, then all accounts.
  const grid = page.getByRole("table", {
    name: /^Money in each account and fund on /,
  });
  const accountNames = (await call("GET", "/accounts")).map((a) => a.name);
  for (const name of accountNames)
    await grid
      .getByRole("row", {
        name: new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      })
      .first()
      .waitFor();
  assert.deepEqual(await grid.locator("thead th").allInnerTexts(), [
    "Account",
    "General",
    "Sadaqah",
    "Zakat",
    "Total",
  ]);
  assert.equal(
    await grid.locator("tbody tr").last().locator("td").last().innerText(),
    figure(await closing()),
  );
  await page.getByRole("heading", { name: /^Entries in \w+ \d{4}$/ }).waitFor();
  assert.equal(
    await page.getByRole("columnheader", { name: "Account and fund" }).count(),
    1,
  );
  // A brought-forward line is shown only when it is not 0.
  const startedWith = await page
    .locator("[data-cash-month] div")
    .filter({ hasText: "Money at the start of the month" })
    .last()
    .locator("dd")
    .innerText();
  assert.equal(
    await page.getByText(/^Balance brought forward from/).count(),
    startedWith === "PKR 0" ? 0 : 1,
    "brought forward shown only when not 0",
  );
  // Add account opens the Payment setup form from the cash book.
  await page.getByRole("button", { name: "Add account" }).click();
  const addAccount = page.getByRole("dialog", { name: "Add account" });
  await addAccount.getByLabel("Account name").waitFor();
  await page.keyboard.press("Escape");
  await addAccount.waitFor({ state: "hidden" });
  // Spend far more than there is: allowed, and flagged.
  const accounts = await call("GET", "/accounts");
  const rent = (await call("GET", "/expense-categories")).find(
    (c) => c.name === "Rent",
  );
  await call("POST", "/vouchers", {
    posted_on: today,
    account_id: accounts[0].id,
    fund: "general",
    category_id: rent.id,
    payee: "Synthetic landlord",
    notes: null,
    amount_paisa: 900000000,
    media_ids: [],
  });
  await go("Staff");
  await go("Cash book");
  await page.getByRole("heading", { name: "Cash book" }).waitFor();
  await page
    .getByText("Balance below zero. Check these before adding more spending.")
    .waitFor();
  await page
    .getByText(
      new RegExp(
        accounts[0].name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
          ", General fund: PKR -",
      ),
    )
    .waitFor();
  assert.equal(await lastBalance(), figure(await closing()));
  // Cancel entry: reason required, destructive button, entry stays crossed out.
  await page
    .locator("main tbody tr")
    .filter({ hasText: "Synthetic landlord" })
    .getByRole("button", { name: /^More for receipt / })
    .click();
  await page.getByRole("menuitem", { name: "Cancel entry" }).click();
  const cancel = page.getByRole("dialog", { name: /^Cancel / });
  await cancel.getByRole("button", { name: "Cancel entry" }).click();
  await cancel.getByText("Write why it is being cancelled.").waitFor();
  await cancel
    .getByLabel("Why is it being cancelled")
    .fill("Entered by mistake");
  await cancel.getByRole("button", { name: "Cancel entry" }).click();
  await cancel.waitFor({ state: "hidden" });
  await page.getByText(/Cancelled on .*: Entered by mistake/).waitFor();
  assert.equal(await lastBalance(), figure(await closing()));
  assert.equal(await sideways(page), "", "cash book table fits at 1366 px");
  console.log(
    "PASS cash book: money spent with a bill and preview, running balance matches the account balances, below zero flagged, cancel entry with a reason",
  );

  if (process.env.M5_SHOTS) await screenshots({ page, go, openPastMonth });
}

/** The table scroller on the screen when it is wider than its box, else "". */
async function sideways(page) {
  return page.evaluate(() => {
    const box = (
      document.querySelector('main table[aria-label^="Cash book"]') ??
      document.querySelector("main table")
    )?.parentElement;
    return box && box.scrollWidth > box.clientWidth + 1
      ? box.scrollWidth + " > " + box.clientWidth
      : "";
  });
}

async function screenshots({ page, go, openPastMonth }) {
  const settle = async () => {
    await page.locator("main h1").first().waitFor();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
  };
  // Shots hide toasts so they never cover the screen.
  await page.addStyleTag({
    content: "[data-sonner-toaster]{display:none!important}",
  });
  const discard = async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const ask = page.getByRole("alertdialog");
    if (await ask.count())
      await ask.getByRole("button", { name: "Discard" }).click();
    await page.locator(DIALOG).waitFor({ state: "hidden" });
  };
  for (const mode of ["light", "dark"]) {
    const dir = join(process.env.M5_SHOTS, mode);
    await mkdir(dir, { recursive: true });
    const shot = (file) => page.screenshot({ path: join(dir, file + ".png") });
    await page.setViewportSize(WIDE);
    await page.emulateMedia({ colorScheme: mode });
    await page.addStyleTag({
      content: "[data-sonner-toaster]{display:none!important}",
    });

    await go("Cash book");
    await settle();
    await shot("cash-book");
    await page
      .locator("main tbody tr")
      .filter({ hasText: "Synthetic printers" })
      .getByRole("button", { name: /^More for receipt / })
      .click();
    await page.waitForTimeout(200);
    await shot("cash-book-row-menu");
    await page.getByRole("menuitem", { name: "Cancel entry" }).click();
    await page
      .getByLabel("Why is it being cancelled")
      .fill("Paid by the landlord, not the centre");
    await page.waitForTimeout(250);
    await shot("cash-book-cancel");
    await page.getByRole("button", { name: "Keep entry" }).click();
    await page
      .locator("main tbody tr")
      .filter({ hasText: "Synthetic printers" })
      .getByRole("button", { name: /^Open bill for receipt / })
      .click();
    await page
      .getByRole("dialog", { name: /^Bill for / })
      .locator("img")
      .first()
      .waitFor();
    await page.waitForTimeout(250);
    await shot("cash-book-bill-preview");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add money spent" }).click();
    await page.locator(DIALOG + ' [name="amount"]').fill("2400");
    await page.locator(DIALOG + ' [name="payee"]').fill("Kotli Printers");
    await page.locator(DIALOG + " input[type=file]").setInputFiles({
      name: "Kotli Printers bill.png",
      mimeType: "image/png",
      buffer: await png(page),
    });
    await page
      .getByRole("button", { name: "Remove Kotli Printers bill.png" })
      .waitFor();
    await page.waitForTimeout(250);
    await shot("cash-book-add-entry");
    await discard();
    await page
      .getByRole("button", { name: "Move money between accounts" })
      .click();
    await page.waitForTimeout(250);
    await shot("cash-book-move-money");
    await discard();

    await go("Attendance");
    await settle();
    await page
      .getByRole("button", { name: "Fill working days present" })
      .click();
    await shot("attendance-editing");
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(250);
    assert.equal(
      await sideways(page),
      "",
      "attendance for a 31-day month fits at 1280 px",
    );
    await shot("attendance-1280x720");
    await page.setViewportSize(WIDE);
    const now = karachiToday();
    await page.locator(`th[data-date="${now}"]`).getByRole("button").click();
    await page.waitForTimeout(200);
    await shot("attendance-holiday-column");
    await page
      .getByRole("menuitem", { name: "Mark as public holiday for everyone" })
      .click();
    await page.waitForTimeout(100);
    await shot("attendance-holiday-marked");
    await page.getByRole("button", { name: "Discard changes" }).click();
    await openPastMonth();
    await page
      .getByText(/is approved\. Undo it to change attendance/)
      .waitFor();
    await page.waitForTimeout(250);
    await shot("attendance-locked");

    await go("Salaries");
    await settle();
    await shot("salaries");
    await page.getByRole("button", { name: "Create draft" }).click();
    await page.waitForTimeout(250);
    await shot("salaries-create-draft");
    await discard();

    await go("Staff");
    await settle();
    await shot("staff");

    await go("Donors");
    await settle();
    await shot("donors");
    await page
      .getByRole("row", { name: "Open Synthetic pledge donor one" })
      .first()
      .click();
    await settle();
    await shot("donor-profile");

    await go("Payment setup");
    await settle();
    await page
      .getByRole("img", { name: /^Salaries is a system category/ })
      .hover();
    await page.waitForTimeout(300);
    await shot("payment-setup");
  }
  await page.emulateMedia({ colorScheme: "light" });
  console.log("M5 screenshots in " + process.env.M5_SHOTS);
}
