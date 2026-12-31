// Home (0.1.10): the landing screen, the first-run checklist with its done steps folded, a child's
// day on the queue (mark arrived, undo with a reason, Mark a child arrived, start, finish) with
// Record visit over Home and its toast, the profile Hb chart, and what a reception account sees. Run in the UI mode; all names and figures are synthetic.
import assert from "node:assert/strict";
import { ORIGIN } from "./origin.mjs";
import { navTo, sidebar, waitHome } from "./nav.mjs";

const DAY = 86400000;
/** A Karachi calendar day `n` days from today, as "2026-12-22". */
const day = (n) =>
  new Date(Date.now() + 18000000 + n * DAY).toISOString().slice(0, 10);
/** "17 Jan 2027", the way every screen writes a date. */
function fmt(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  return `${d} ${months[m - 1]} ${y}`;
}
const PASSWORD = "synthetic-only-123";

/** A fresh clinic with only the Super Admin: Home is the landing screen and shows the setup list. */
export async function exerciseHomeFirstRun({ page }) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitHome(page);
  const main = page.locator("main");
  const setup = main.getByRole("region", { name: "Set up the centre" });
  await setup.waitFor();
  const steps = setup.locator("ol > li");
  const tally = await setup.getByText(/^\d of 7 done$/).textContent();
  const done = Number(tally[0]);
  assert(done >= 1, "the main admin account counts as done");
  // Done steps are folded away: only the open ones are listed, the next one marked current with
  // the one filled button.
  assert.equal(await steps.count(), 7 - done, "open steps only");
  assert.equal(await steps.getByText("Done", { exact: true }).count(), 0);
  const current = setup.locator('li[aria-current="step"]');
  assert.equal(await current.count(), 1, "one current step");
  assert.equal(await current.getByRole("button").count(), 1);
  assert.equal(
    await setup.getByRole("button", { name: "Enter centre name" }).count(),
    0,
  );
  await setup.getByRole("button", { name: "Edit name and logo" }).click();
  await main
    .getByRole("heading", { name: "Clinic settings", exact: true })
    .waitFor();
  await main.getByRole("button", { name: "Edit name and logo" }).waitFor();
  await navTo(page, "Home");
  await setup.waitFor();
  // Show all steps lists all seven with the admin step done; the toggle folds them again.
  await setup.getByRole("button", { name: "Show all steps" }).click();
  assert.equal(await steps.count(), 7, "seven setup steps");
  await steps.first().getByText("Done", { exact: true }).waitFor();
  await setup.getByRole("button", { name: "Show open steps only" }).click();
  assert.equal(await steps.count(), 7 - done);
  // No setup step can be hidden on a first run; the queue says what will appear.
  assert.equal(await setup.getByText("Hide setup").count(), 0);
  const queue = main.getByRole("region", { name: "Today's queue" });
  await queue
    .getByText("No children registered yet", { exact: true })
    .waitFor();
  // Cards about children and stock wait for the first child.
  for (const card of ["Next up", "Blood for the next 7 days", "Follow up"])
    assert.equal(
      await main.getByRole("region", { name: card }).count(),
      0,
      card + " hidden on a first run",
    );
  // Home is the first sidebar destination.
  const first = await sidebar(page)
    .locator("[data-nav-group]")
    .first()
    .getAttribute("data-nav-group");
  assert.equal(first, "Home");
  console.log(
    "PASS Home first run: lands on Home, open setup steps with the next one current and done steps folded, an empty queue that explains itself, no child cards",
  );
}

/** A booked child through the clinic day on Home, then a reception account's Home. */
export async function exerciseHome({ page, browser }) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ colorScheme: "light" });
  let bearer = "";
  page.on("request", (r) => {
    const value = r.headers().authorization;
    if (value?.startsWith("Bearer ")) bearer = value;
  });
  await navTo(page, "Home");
  await waitHome(page);
  await page.waitForLoadState("networkidle");
  const config = await page.evaluate(() => window.__CLINIC__);
  const api = async (method, path, data, revision) => {
    const headers = {
      authorization: bearer,
      "idempotency-key": crypto.randomUUID(),
      origin: ORIGIN,
    };
    if (revision) headers["if-match"] = revision;
    const r = await page.request.fetch(config.url + path, {
      method,
      headers,
      data,
    });
    const body = await r.json();
    assert(r.ok(), method + " " + path + " " + JSON.stringify(body));
    return body.data;
  };
  const main = page.locator("main");
  const toast = (text) =>
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first();

  // The doctors' Hb target band, a child with one earlier visit below it, and a booking today.
  await api("PUT", "/clinic-settings", {
    settings: { hb_target_low_g_dl: "9", hb_target_high_g_dl: "10.5" },
    reason: "Synthetic doctors' guide",
  });
  const village = (await api("GET", "/villages?limit=100"))[0];
  const body = await api("POST", "/patients", {
    patient: {
      full_name: "Rabia Home Synthetic",
      dob: "2016-04-03",
      gender: "female",
      blood_group: "A+",
      b_form: null,
      village_id: village.id,
      address: "Synthetic street",
      phone: "03004449001",
      secondary_phone: null,
      lifecycle_status: "active",
      status_date: "2024-01-01",
      status_note: null,
      diagnosis: "Beta thalassemia major",
      diagnosed_on: "2018-01-01",
      diagnosis_center: "Synthetic centre",
      previous_treatments: null,
      allergies: null,
      hep_b: "negative",
      hep_c: "negative",
      hiv: "negative",
      splenectomy: "no",
      clinical_notes: null,
      extra_data: null,
    },
    family: {
      father_name: "Synthetic Home Father",
      father_cnic: null,
      father_alive: true,
      occupation: null,
      work_details: null,
      mother_name: "Synthetic Home Mother",
      mother_occupation: null,
      income_paisa: 1000000,
      members: 5,
      earners: 1,
      affected_children: 1,
      housing: "owned",
      tier: "partial",
      verification_notes: null,
    },
    support: {
      effective_on: "2024-01-01",
      reason: "Initial",
      free_medicines: false,
      free_lab_tests: false,
      blood_transfusion_support: true,
      financial_assistance: false,
      monthly_stipend_pkr: null,
      notes: null,
    },
    confirm_duplicate: false,
    media_ids: [],
  });
  const child = body.id ?? body.patient?.id;
  const visit = (on, pre_hb) =>
    api("POST", "/transfusions", {
      patient_id: child,
      media_ids: [],
      due_on: null,
      facility: "Synthetic centre",
      performed_on: on,
      pre_hb,
      quantity: 2,
      unit: "units",
      reaction: "none",
      reaction_notes: null,
      actual_donor_id: null,
      transfused_group: "A+",
      next_due_on: null,
      mismatch_reason: null,
    });
  await visit(day(-42), 9.6);
  await visit(day(-21), 7.4);
  await api("POST", "/transfusions", { patient_id: child, due_on: day(0) });

  const name = "Rabia Home Synthetic";
  const queue = () => main.getByRole("region", { name: "Today's queue" });
  const action = (label) =>
    queue().getByRole("button", { name: label + ", " + name, exact: true });
  const state = async () =>
    (await api("GET", "/home/today")).rows.find((r) => r.patient_id === child)
      ?.state;
  await page.reload();
  await waitHome(page);
  await main.getByRole("region", { name: "Next up" }).waitFor();
  // The full queue lists every child not here yet.
  const all = queue().getByRole("button", { name: /^Show all \d+$/ });
  if (await all.count()) await all.click();
  await action("Mark arrived").click();
  await toast(name + " marked as arrived at").waitFor();
  await action("Start visit").waitFor();
  assert.equal(await state(), "waiting");
  // A wrong arrival is undone from the row's More menu, with a reason.
  await queue()
    .getByRole("button", { name: "More for " + name })
    .click();
  await page.getByRole("menuitem", { name: "Undo arrival" }).click();
  const undo = page.getByRole("alertdialog", {
    name: "Undo " + name + "'s arrival?",
  });
  await undo.waitFor();
  const confirm = undo.getByRole("button", { name: "Undo arrival" });
  assert(await confirm.isDisabled(), "an undo needs a reason");
  await undo.getByLabel("Reason").fill("Synthetic wrong tap");
  await confirm.click();
  await undo.waitFor({ state: "hidden" });
  await action("Mark arrived").waitFor();
  assert.equal(await state(), "not_here");
  // With nobody waiting, Next up offers Mark a child arrived: the clerk finds the child by name.
  const nextUp = main.getByRole("region", { name: "Next up" });
  const pick = nextUp.getByRole("button", { name: "Mark a child arrived" });
  if (await pick.count()) {
    await pick.click();
    const who = page.getByRole("dialog", { name: "Who has arrived?" });
    await who.waitFor();
    await who
      .getByLabel("Find a child by name, registration number or village")
      .fill(name);
    await who.getByRole("button", { name: new RegExp("^" + name) }).click();
    await who.waitFor({ state: "hidden" });
  } else await action("Mark arrived").click();
  await action("Start visit").waitFor();
  assert.equal(await state(), "waiting");
  // Start puts the child in the chair and opens Record visit over Home.
  await action("Start visit").click();
  let sheet = page.getByRole("dialog", { name: "Record visit" });
  await sheet.waitFor();
  await sheet.getByText("Linked to booking on " + fmt(day(0))).waitFor();
  assert.equal(await state(), "in_chair");
  // The amount and its unit start from the last visit.
  assert.equal(await sheet.locator("[name=quantity]").inputValue(), "2");
  assert.equal(await sheet.locator("[name=unit]").inputValue(), "units");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await sheet.waitFor({ state: "hidden" });

  // Still on Home, the child is in the chair; Finish opens the same sheet to record the visit.
  await main.getByRole("region", { name: "Today's queue" }).waitFor();
  if (await all.count()) await all.click();
  await action("Finish visit").click();
  sheet = page.getByRole("dialog", { name: "Record visit" });
  await sheet.waitFor();
  await sheet.locator("[name=pre_hb]").fill("8.2");
  await sheet.locator('[data-date-for="next_due_on"]').fill(day(21));
  await sheet.getByRole("button", { name: "Save visit" }).click();
  const saved = toast("Next transfusion booked for " + fmt(day(21)));
  await saved.waitFor();
  assert.equal(await state(), "done");
  // Change on the toast opens Edit due date on the new booking.
  await saved.getByRole("button", { name: "Change" }).click();
  const move = page.getByRole("dialog", { name: "Edit due date" });
  await move.waitFor();
  await move.getByText("Booking on " + fmt(day(21))).waitFor();
  await move.getByRole("button", { name: "Cancel" }).click();
  await move.waitFor({ state: "hidden" });
  console.log(
    "PASS Home queue: Mark arrived, undo with a reason, Mark a child arrived, Start visit and Finish visit move the child through the day; Record visit opens over Home from the last amount and its toast names the next booking with Change",
  );

  // The profile chart shades the target band and marks the readings below it amber (red is under 7 g/dL).
  if (await all.count()) await all.click();
  await action("View").click();
  await main
    .getByText(
      "The shaded band is the target of 9 to 10.5 g/dL set in clinic settings; amber dots are below it.",
    )
    .waitFor();
  const chart = main.getByRole("img", { name: /^Hb before each transfusion/ });
  await chart.locator("circle").first().waitFor();
  const fills = await chart
    .locator("circle")
    .evaluateAll((xs) => xs.map((x) => x.getAttribute("fill")));
  assert.equal(
    fills.filter((f) => f === "var(--warn-text)").length,
    2,
    "7.4 and 8.2 are below the band, 9.6 is not",
  );
  assert.equal(
    fills.filter((f) => f === "var(--danger-text)").length,
    0,
    "no reading is under 7 g/dL",
  );
  assert.equal(
    await chart.locator(".recharts-reference-area").count(),
    1,
    "target band drawn",
  );
  console.log(
    "PASS profile Hb chart: target band from clinic settings, readings below it in amber",
  );

  // A reception account (registration and transfusions, no stock or money) gets its own Home.
  const user = await api("POST", "/users", {
    username: "home-reception",
    password: PASSWORD,
    role: "manager",
  });
  const MODULES = [
    "registration",
    "profile",
    "transfusions",
    "consultations",
    "labs",
    "medicines",
    "aid",
    "blood_donors",
    "demand",
    "alerts",
    "dashboard",
    "donations",
    "accounting",
    "hr",
    "locations",
    "administration",
  ];
  const grants = {
    registration: "edit",
    profile: "view",
    transfusions: "edit",
    alerts: "view",
    demand: "edit",
    blood_donors: "view",
    locations: "view",
  };
  await api(
    "PUT",
    "/users/" + user.id + "/permissions",
    Object.fromEntries(MODULES.map((m) => [m, grants[m] ?? "none"])),
    user.updated_at,
  );
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
  });
  try {
    const other = await context.newPage();
    other.setDefaultTimeout(10000);
    other.on("pageerror", (e) => console.error(e));
    await other.addInitScript((c) => (window.__CLINIC__ = c), {
      ...config,
      sessionKey:
        crypto.randomUUID().replaceAll("-", "") +
        crypto.randomUUID().replaceAll("-", ""),
    });
    await other.goto(ORIGIN);
    await other.locator('[name="username"]').fill("home-reception");
    await other.locator('[name="password"]').fill(PASSWORD);
    await other.getByRole("button", { name: "Sign in", exact: true }).click();
    await waitHome(other);
    const m = other.locator("main");
    await m.getByRole("region", { name: "Today's queue" }).waitFor();
    await m
      .getByRole("region", { name: "Blood for the next 7 days" })
      .waitFor();
    for (const card of ["Stock to act on", "Balances", "Set up the centre"])
      assert.equal(
        await m.getByRole("region", { name: card }).count(),
        0,
        card + " not on reception's Home",
      );
    // Reception's actions are registration and visits, never stock or money.
    await m.getByRole("button", { name: /^Register child/ }).waitFor();
    assert.equal(
      await m.getByRole("button", { name: /^Receive stock/ }).count(),
      0,
    );
    assert.equal(
      await m.getByRole("button", { name: /^New voucher/ }).count(),
      0,
    );
    const groups = await sidebar(other)
      .locator("[data-nav-group]")
      .evaluateAll((xs) => xs.map((x) => x.getAttribute("data-nav-group")));
    assert.equal(groups[0], "Home");
    assert(!groups.includes("Reports"), "no Reports without dashboard view");
  } finally {
    await context.close();
  }
  console.log(
    "PASS Home for a reception account: queue and blood cards, no stock, money or setup, Home first and no Reports",
  );
}
