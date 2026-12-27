// Loop 2 review fixes (0.1.10): a child booked for later this week who walks in early is moved to
// today and marked arrived from Who has arrived (GET /home/early); Schedule transfusion on the
// weekly off day starts on the next clinic day. Run in the UI mode after loop2b; all names, phones
// and figures are synthetic.
import assert from "node:assert/strict";
import { ORIGIN } from "./origin.mjs";
import { navTo, openPatient, waitHome } from "./nav.mjs";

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
const weekday = (iso) => WEEK[new Date(iso + "T00:00:00Z").getUTCDay()];
/** The first day after `iso` that is not the weekly off day (as src/shared/format/clinicDay.ts). */
function nextClinicDay(iso, off) {
  let d = Date.parse(iso + "T00:00:00Z") + DAY;
  while (off && WEEK[new Date(d).getUTCDay()] === off) d += DAY;
  return new Date(d).toISOString().slice(0, 10);
}

export async function exerciseLoop2Review({ page }) {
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
        mother_name: "Synthetic Review Mother",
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

  // 1. Booked for later this week: moved to today and marked arrived --------------------------
  const name = "Usman Early Synthetic";
  const early = await child(
    name,
    "Synthetic Early Father",
    "03115550401",
    day(2),
  );
  const listed = (await api("GET", "/home/early")).find(
    (r) => r.patient_id === early,
  );
  assert(listed, "GET /home/early lists a booking 2 days ahead");
  assert.equal(listed.state, "early");
  assert.equal(listed.due_on, day(2));
  assert.equal(
    listed.arrived_at,
    null,
    "no arrival time before the booked day",
  );
  // Who has arrived opens from Next up while nobody is waiting and a child booked today is not
  // here yet: one such booking is made, and a child left waiting by earlier steps is undone.
  await child(
    "Bilal Today Synthetic",
    "Synthetic Today Father",
    "03115550403",
    day(0),
  );
  for (const r of (await api("GET", "/home/today")).rows)
    if (r.state === "waiting")
      await api(
        "POST",
        "/transfusions/" + r.transfusion_id + "/arrive",
        {
          undo: true,
          reason: "Synthetic: clear the queue for the early check",
        },
        r.updated_at,
      );
  await page.reload();
  await waitHome(page);
  await main
    .getByRole("button", { name: "Mark a child arrived" })
    .first()
    .click();
  const who = page.getByRole("dialog", { name: "Who has arrived?" });
  await who.waitFor();
  await who
    .getByLabel("Find a child by name, registration number or village")
    .fill(name);
  await who.getByText("Booked for later this week", { exact: true }).waitFor();
  const [, m, d] = day(2).split("-").map(Number);
  const pick = who.getByRole("button", { name: new RegExp("^" + name) });
  assert.equal(await pick.count(), 1, "listed once, under later this week");
  await who
    .getByText(
      "Choosing one moves the booking to today and marks the child arrived.",
    )
    .waitFor();
  const line = await pick.locator("span").last().textContent();
  assert.match(
    line,
    new RegExp(`^A\\+, booked for [A-Z][a-z]{2} ${d} ${MONTHS[m - 1]}$`),
  );
  await pick.click();
  await who.waitFor({ state: "hidden" });
  await toast(name + " marked as arrived at").waitFor();
  const moved = await openBooking(early);
  assert.equal(moved.due_on, day(0), "the booking moved to today");
  assert(moved.arrived_at, "and the child is marked arrived");
  const row = (await api("GET", "/home/today")).rows.find(
    (r) => r.patient_id === early,
  );
  assert.equal(row?.state, "waiting", "waiting in today's queue");
  assert.equal(
    (await api("GET", "/home/early")).some((r) => r.patient_id === early),
    false,
    "no longer booked for later",
  );
  console.log(
    "PASS Who has arrived: a child booked for later this week is listed under Booked for later this week; choosing them moves the booking to today and the child waits in the queue",
  );

  // 2. Schedule transfusion on the weekly off day ---------------------------------------------
  const settings = await api("GET", "/clinic-settings");
  const before = settings.weekly_off ?? "sunday";
  const today = day(0);
  const off = weekday(today);
  const setOff = (value) =>
    api("PUT", "/clinic-settings", {
      settings: {
        weekly_off: value,
        slip_reminder: settings.slip_reminder ?? "",
      },
      reason: "Synthetic check of Schedule transfusion on the weekly off day",
    });
  const later = "Iqra Offday Synthetic";
  await child(later, "Synthetic Offday Father", "03115550402");
  /** Opens Schedule transfusion on the child's profile; the first date offered must become
   * `want` (the clinic's off day is read after the sheet opens). */
  async function offered(want) {
    await openPatient(page, later);
    await main
      .getByRole("button", { name: "Schedule transfusion", exact: true })
      .click();
    const sheet = page.locator("[data-form-sheet]");
    await sheet.getByText("Schedule transfusion").first().waitFor();
    const hidden = sheet.locator("input[type=hidden][name=due_on]");
    const box = sheet.locator('[data-date-for="due_on"]');
    let got = {};
    for (let i = 0; i < 50; i++) {
      got = { shown: await box.inputValue(), iso: await hidden.inputValue() };
      if (got.iso === want) break;
      await page.waitForTimeout(100);
    }
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await sheet.waitFor({ state: "hidden" });
    return got;
  }
  try {
    await setOff(off);
    const next = nextClinicDay(today, off);
    const first = await offered(next);
    assert.deepEqual(
      first,
      { shown: fmt(next), iso: next },
      "on the weekly off day the next clinic day is offered",
    );
    await setOff(WEEK[(WEEK.indexOf(off) + 1) % 7]);
    const open = await offered(today);
    assert.deepEqual(
      open,
      { shown: fmt(today), iso: today },
      "on a clinic day today is offered",
    );
  } finally {
    await setOff(before);
  }
  console.log(
    "PASS Schedule transfusion: on the weekly off day the first date offered is the next clinic day, on a clinic day it is today",
  );
}
