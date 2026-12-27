// Loop 3 review fixes (0.1.10): the Call sheet rebooks before it notes the call, and a ferritin
// order already due on the day chosen only gets the note; a booking moved with a committed donor
// asks staff to check the donor can come; Ctrl+K offers Move to today and mark arrived for a child
// booked later this week. Run in the UI mode after loop2m; all names, phones and figures are
// synthetic. With SHOTS_DIR set, the Call sheet and the Close the day message are saved there.
import assert from "node:assert/strict";
import { ORIGIN } from "./origin.mjs";
import { navTo, waitHome } from "./nav.mjs";

const DAY = 86400000;
/** A Karachi calendar day `n` days from today, as "2026-12-22". */
const day = (n) =>
  new Date(Date.now() + 18000000 + n * DAY).toISOString().slice(0, 10);
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** "17 Jan 2027", the way every screen writes a date. */
function fmt(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
const WEEK = "sunday monday tuesday wednesday thursday friday saturday".split(
  " ",
);
/** The first day after `iso` that is not the weekly off day (as src/shared/format/clinicDay.ts). */
function nextClinicDay(iso, off) {
  let d = Date.parse(iso + "T00:00:00Z") + DAY;
  while (off && WEEK[new Date(d).getUTCDay()] === off) d += DAY;
  return new Date(d).toISOString().slice(0, 10);
}

export async function exerciseLoop3({ page }) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ colorScheme: "light" });
  let bearer = "";
  page.on("request", (r) => {
    const value = r.headers().authorization;
    if (value?.startsWith("Bearer ")) bearer = value;
  });
  await navTo(page, "Home");
  await page.reload();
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
  const village = (await api("GET", "/villages?limit=100"))[0];
  /** A registered child (with its own family) and, when given, an open booking on `due`. */
  async function child(name, father, phone, due) {
    const p = await api("POST", "/patients", {
      patient: {
        full_name: name,
        dob: "2016-05-11",
        gender: "male",
        blood_group: "A+",
        b_form: null,
        village_id: village.id,
        address: "Synthetic street",
        phone,
        secondary_phone: null,
        lifecycle_status: "active",
        status_date: "2024-01-01",
        status_note: null,
        diagnosis: "Beta thalassemia major",
        diagnosed_on: "2019-01-01",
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
        father_name: father,
        father_cnic: null,
        father_alive: true,
        occupation: null,
        work_details: null,
        mother_name: "Synthetic Loop3 Mother",
        mother_occupation: null,
        income_paisa: 1500000,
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
    const id = p.id ?? p.patient?.id;
    if (due)
      await api("POST", "/transfusions", { patient_id: id, due_on: due });
    return id;
  }
  const openBooking = async (id) =>
    (await api("GET", "/patients/" + id)).transfusions.find(
      (t) => !t.performed_on && !t.cancelled_at,
    );

  const settings = await api("GET", "/clinic-settings");
  const next = nextClinicDay(day(0), settings.weekly_off);
  const shots = process.env.SHOTS_DIR;
  const shot = async (name) => {
    if (!shots) return;
    // Let a message finish sliding in before the picture is taken.
    await page.waitForTimeout(800);
    await page.screenshot({ path: shots + "/" + name + ".png" });
  };
  const box = page.getByRole("combobox", { name: "Search patients" });
  const errors = () =>
    page.locator("[data-sonner-toast][data-type=error]").count();

  // 1. Call sheet: a ferritin order already due on the day chosen gets the note only -----------
  const types = await api("GET", "/lab-test-types?limit=100");
  const ferritin = types.find((t) => /ferritin/i.test(t.name));
  assert(ferritin, "a ferritin test type exists");
  const fname = "Hira Ferritin Synthetic";
  const fid = await child(fname, "Synthetic Ferritin Father", "03115550501");
  const order = await api("POST", "/lab-orders", {
    patient_id: fid,
    test_type_id: ferritin.id,
    due_on: next,
  });
  await navTo(page, "Call sheet");
  await main.getByRole("heading", { name: "Call sheet", level: 1 }).waitFor();
  const calls = main.getByRole("list", { name: "Parents to call" });
  const row = calls.getByRole("listitem", { name: fname, exact: true });
  await row.getByText("0311 5550501").waitFor();
  await shot("l3-call-sheet");
  await row.getByRole("button", { name: "Reached and rebooked" }).click();
  assert.equal(
    await row.getByRole("textbox", { name: "Rebook for" }).inputValue(),
    fmt(next),
    "the next clinic day is offered, the order's own day",
  );
  const before = await errors();
  await row.getByRole("button", { name: "Rebook", exact: true }).click();
  await toast(fname + ": Reached and rebooked for " + fmt(next)).waitFor();
  const called = main.getByRole("region", { name: "Called today" });
  await called.getByText(fname, { exact: true }).waitFor();
  await shot("l3-call-sheet-called");
  assert.equal(await errors(), before, "no error message");
  const listed = (await api("GET", "/alerts")).find(
    (x) => x.source.id === order.id,
  );
  assert.equal(listed.due_on, next, "the order keeps its day");
  assert.equal(listed.contacts.length, 1, "one parent contact");
  assert.equal(
    listed.contacts[0].notes,
    "Reached and rebooked for " + fmt(next),
  );
  console.log(
    "PASS Call sheet: Reached and rebooked on the day a ferritin order is already due saves one parent contact and no error",
  );

  // 2. Close the day: a committed donor moves with the booking, and staff are asked to check ----
  const dname = "Sobia Donor Synthetic";
  const did = await child(
    dname,
    "Synthetic Donor Father",
    "03115550502",
    day(0),
  );
  const giver = await api("POST", "/blood-donors", {
    name: "Faisal Loop3 Donor",
    phone: "03115550503",
    gender: "male",
    dob: "1990-01-01",
    blood_group: "A+",
    village_id: village.id,
    status: "eligible",
    reason: null,
    last_donation_date: null,
  });
  const booking = await openBooking(did);
  await api(
    "POST",
    "/demand/" + booking.id + "/arrangement",
    { arrangement_status: "donor_committed", assigned_donor_id: giver.id },
    booking.updated_at,
  );
  await navTo(page, "Home");
  await page.reload();
  await waitHome(page);
  const end = main.getByRole("region", { name: "Close the day" });
  if (!(await end.isVisible()))
    await main.getByRole("button", { name: /^Close the day/ }).click();
  await end
    .getByRole("list", { name: "Did not come" })
    .getByRole("listitem", { name: dname })
    .getByRole("button", { name: /^Rebook for / })
    .click();
  const moved = toast(dname + " is rebooked for " + fmt(next));
  await moved.waitFor();
  await moved
    .getByText("Check Faisal Loop3 Donor can come on " + fmt(next) + ".")
    .waitFor();
  await shot("l3-close-the-day-toast");
  const after = await openBooking(did);
  assert.equal(after.due_on, next);
  assert.equal(after.arrangement_status, "donor_committed", "donor kept");
  assert.equal(after.assigned_donor_id, giver.id);
  console.log(
    "PASS Close the day: a booking rebooked with a committed donor keeps the donor and the message asks to check they can come on the new day",
  );

  // 3. Ctrl+K: a child booked later this week is offered Move to today and mark arrived --------
  const ename = "Kashif Later Synthetic";
  const eid = await child(
    ename,
    "Synthetic Later Father",
    "03115550504",
    day(2),
  );
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await box.waitFor();
  await box.fill("Kashif Later");
  const option = page
    .getByRole("group", { name: new RegExp("^For " + ename) })
    .getByRole("option", { name: "Move to today and mark arrived" });
  await option.waitFor();
  await option.click();
  await toast(ename + " marked as arrived at").waitFor();
  const early = await openBooking(eid);
  assert.equal(early.due_on, day(0), "the booking moved to today");
  assert(early.arrived_at, "and the child is marked arrived");
  console.log(
    "PASS Ctrl+K: a child booked later this week is offered Move to today and mark arrived, which moves the booking and marks them arrived",
  );

  // 4. Receive donation: the walk-in donor added before a refused save takes a corrected name --
  await page.keyboard.press("Escape");
  const accounts = await api("GET", "/payment-accounts");
  const cash = accounts.find((a) => a.kind === "cash_in_hand");
  // The quick search from step 3 must be gone before it opens again.
  await page.waitForFunction(
    () =>
      !document.querySelector(
        '[role="dialog"], [data-state="open"][aria-modal="true"]',
      ),
    null,
    { timeout: 10_000 },
  );
  await page.keyboard.press("Control+k");
  await box.waitFor();
  await box.fill("receive donation");
  const receiveOption = page
    .getByRole("group", { name: "Donations" })
    .getByRole("option", { name: /^Receive donation/ })
    .first();
  await receiveOption.waitFor();
  await receiveOption.click();
  const receive = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Receive donation", exact: true }),
  });
  await receive.waitFor();
  await receive
    .getByRole("textbox", { name: "Donor" })
    .fill("Nargis Retry Synthetic");
  await receive
    .getByRole("button", { name: 'New donor "Nargis Retry Synthetic"' })
    .click();
  await receive
    .getByRole("textbox", { name: "Phone (optional)" })
    .fill("03215550601");
  await receive.locator('[name="amount"]').fill("1500");
  await receive.locator('[name="account_id"]').selectOption(cash.id);
  // The first donation save is refused after the donor was added.
  let refused = 0;
  const gifts = (url) => new URL(url).pathname.endsWith("/donations");
  const refuse = async (route) => {
    if (route.request().method() !== "POST" || refused) return route.fallback();
    refused++;
    return route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "CONFLICT", message: "Synthetic refusal" },
      }),
    });
  };
  await page.route(gifts, refuse);
  try {
    await receive.getByRole("button", { name: "Save donation" }).click();
    for (let i = 0; i < 50 && !refused; i++) await page.waitForTimeout(100);
    assert.equal(refused, 1, "the first save was refused");
    await receive
      .getByRole("button", { name: "Save donation" })
      .and(page.locator(":enabled"))
      .waitFor();
    await receive
      .getByRole("textbox", { name: "Donor name" })
      .fill("Nargis Retried Synthetic");
    await receive.getByRole("button", { name: "Save donation" }).click();
    const saved = page.getByRole("dialog", { name: "Donation saved" });
    await saved.getByText(/from Nargis Retried Synthetic\.$/).waitFor();
    await saved.getByRole("button", { name: "Done" }).click();
    await saved.waitFor({ state: "hidden" });
  } finally {
    await page.unroute(gifts, refuse);
  }
  const donors = await api("GET", "/financial-donors?sort=name");
  const fixed = donors.filter((d) => /^Nargis Retr/.test(d.name));
  assert.deepEqual(
    fixed.map((d) => d.name),
    ["Nargis Retried Synthetic"],
    "one donor, with the corrected name",
  );
  const given = await api("GET", "/donations?donor_id=" + fixed[0].id);
  assert.equal(given.length, 1);
  console.log(
    "PASS Receive donation: after a refused save, a corrected walk-in name updates the donor just added and the donation saves once",
  );
}
