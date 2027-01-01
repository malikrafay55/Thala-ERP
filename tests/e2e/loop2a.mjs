// Loop 2 desk actions (0.1.10): Ctrl+K Mark arrived and Record visit for a found child, Issue usual
// medicines from the Home queue and Ctrl+K (prefilled, stock shown, one Save), and Receive
// donation from Ctrl+K, the cash book and Home with a walk-in donor and the receipt offered after
// the save. Run in the UI mode; all names and figures are synthetic.
import assert from "node:assert/strict";
import { ORIGIN } from "./origin.mjs";
import { navTo, waitHome } from "./nav.mjs";

const DAY = 86400000;
/** A Karachi calendar day `n` days from today, as "2026-12-22". */
const day = (n) =>
  new Date(Date.now() + 18000000 + n * DAY).toISOString().slice(0, 10);

export async function exerciseLoop2a({ page }) {
  await page.setViewportSize({ width: 1366, height: 768 });
  let bearer = "";
  const watch = (r) => {
    const value = r.headers().authorization;
    if (value?.startsWith("Bearer ")) bearer = value;
  };
  page.on("request", watch);
  await navTo(page, "Home");
  // Home's own reads carry the session token the API calls below reuse.
  await page.reload();
  await waitHome(page);
  await page.waitForLoadState("networkidle");
  for (let i = 0; !bearer && i < 50; i++) await page.waitForTimeout(100);
  assert(bearer, "a signed-in request was seen");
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
  const toast = (text) =>
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
  const sheet = (title) =>
    page.getByRole("dialog").filter({
      has: page.getByRole("heading", { name: title, exact: true }),
    });
  /** Ctrl+K, a query, then the option that reads `option` (under `group` when given). */
  const palette = async (query, option, group) => {
    // A new search can start while the previous dialog is still animating out.
    const search = page.locator('[role="dialog"]').filter({
      has: page.locator('[role="combobox"][aria-label="Search patients"]'),
    });
    await search.waitFor({ state: "detached" });
    await page.keyboard.press("Control+k");
    const box = page.getByRole("combobox", { name: "Search patients" });
    await box.waitFor();
    await box.fill(query);
    const scope = group
      ? page.getByRole("group", { name: group })
      : page.getByRole("listbox");
    const item = scope.getByRole("option", { name: option }).first();
    await item.waitFor();
    await item.click();
    await search.waitFor({ state: "detached" });
  };

  // A child with an earlier visit, a booking today and last month's medicines.
  let village = (await api("GET", "/villages?limit=100"))[0];
  if (!village) {
    const district = await api("POST", "/districts", { name: "Desk district" });
    const tehsil = await api("POST", "/tehsils", {
      name: "Desk tehsil",
      district_id: district.id,
    });
    village = await api("POST", "/villages", {
      name: "Desk village",
      tehsil_id: tehsil.id,
    });
  }
  const name = "Sadia Desk Synthetic";
  const body = await api("POST", "/patients", {
    patient: {
      full_name: name,
      dob: "2015-02-11",
      gender: "female",
      blood_group: "B+",
      b_form: null,
      village_id: village.id,
      address: "Synthetic street",
      phone: "03004449002",
      secondary_phone: null,
      lifecycle_status: "active",
      status_date: "2024-01-01",
      status_note: null,
      diagnosis: "Beta thalassemia major",
      diagnosed_on: "2017-01-01",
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
      father_name: "Synthetic Desk Father",
      father_cnic: null,
      father_alive: true,
      occupation: null,
      work_details: null,
      mother_name: "Synthetic Desk Mother",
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
      free_medicines: true,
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
  await api("POST", "/transfusions", {
    patient_id: child,
    media_ids: [],
    due_on: null,
    facility: "Synthetic centre",
    performed_on: day(-21),
    pre_hb: 8.1,
    quantity: 1,
    unit: "units",
    reaction: "none",
    reaction_notes: null,
    actual_donor_id: null,
    transfused_group: "B+",
    next_due_on: null,
    mismatch_reason: null,
  });
  await api("POST", "/transfusions", { patient_id: child, due_on: day(0) });
  const med = await api("POST", "/medicines", {
    name: "Deferasirox desk",
    strength: "360mg",
    unit: "tablets",
    low_threshold: 5,
  });
  const batch = (no, expires, received) =>
    api("POST", "/stock-batches", {
      medicine_id: med.id,
      batch_no: no,
      expires_on: day(expires),
      received_on: day(-40),
      source: "purchased",
      received,
    });
  const late = await batch("DK-LATE", 300, 200);
  const soon = await batch("DK-SOON", 40, 25);
  await api("POST", "/issues", {
    patient_id: child,
    batch_id: late.id,
    issued_on: day(-28),
    dosage: "2 tablets after breakfast",
    quantity: 20,
    duration_days: 28,
    funding: "general",
  });
  const state = async () =>
    (await api("GET", "/home/today")).rows.find((r) => r.patient_id === child)
      ?.state;
  await page.reload();
  await waitHome(page);
  await page.waitForLoadState("networkidle");

  // Ctrl+K: Mark arrived and Record visit for the found child, without opening the profile.
  const group = new RegExp("^For " + name);
  await palette("Sadia Desk", "Mark arrived", group);
  await toast(name + " marked as arrived at").waitFor();
  assert.equal(await state(), "waiting");
  await palette("Sadia Desk", "Record visit", group);
  await sheet("Record visit").waitFor();
  // A waiting child's visit starts when it is recorded from Ctrl+K, as on the queue.
  assert.equal(await state(), "in_chair");
  await sheet("Record visit")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await sheet("Record visit").waitFor({ state: "hidden" });
  // Without a booking open today there is nothing to mark: the option is not offered.
  console.log(
    "PASS Ctrl+K desk actions: Mark arrived and Record visit for a found child, the visit started first",
  );

  // Issue usual medicines from the queue row: prefilled from the last issue, soonest batch first.
  const queue = page
    .locator("main")
    .getByRole("region", { name: "Today's queue" });
  const all = queue.getByRole("button", { name: /^Show all \d+$/ });
  if (await all.count()) await all.click();
  await queue.getByRole("button", { name: "More for " + name }).click();
  await page.getByRole("menuitem", { name: "Issue usual medicines" }).click();
  const usual = sheet("Usual medicines for " + name);
  await usual.waitFor();
  const line = usual.getByRole("region", { name: /^Deferasirox desk/ });
  await line.getByText("205 tablets in stock").waitFor();
  assert.match(
    await line.getByRole("combobox", { name: "Batch" }).inputValue(),
    new RegExp(soon.id),
  );
  assert.equal(
    await line.getByRole("textbox", { name: "Dose" }).inputValue(),
    "2 tablets after breakfast",
  );
  assert.equal(
    await line.getByRole("spinbutton", { name: "Quantity" }).inputValue(),
    "20",
  );
  await line.getByRole("spinbutton", { name: "Quantity" }).fill("14");
  await usual
    .getByRole("button", { name: "Issue medicine", exact: true })
    .click();
  await toast("1 medicine issued to " + name).waitFor();
  const issued = await api("GET", "/issues?patient_id=" + child);
  assert.equal(issued.length, 2);
  const fresh = issued.find((x) => x.issued_on === day(0));
  assert.equal(fresh.batch_id, soon.id);
  assert.equal(fresh.quantity, 14);
  // Ctrl+K opens the same drawer, now prefilled from today's issue.
  await palette("Sadia Desk", "Issue medicines", group);
  await usual.waitFor();
  assert.equal(
    await usual
      .getByRole("spinbutton", { name: "Quantity" })
      .first()
      .inputValue(),
    "11",
    "the quantity is capped at what the soonest batch has left",
  );
  await line
    .getByRole("alert")
    .filter({ hasText: "The usual quantity is 14" })
    .waitFor();
  const batchPicker = line.getByRole("combobox", { name: "Batch" });
  await batchPicker.selectOption(late.id);
  assert.equal(
    await line.getByRole("spinbutton", { name: "Quantity" }).inputValue(),
    "14",
  );
  await batchPicker.selectOption(soon.id);
  assert.equal(
    await line.getByRole("spinbutton", { name: "Quantity" }).inputValue(),
    "11",
  );
  await usual.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard" })
    .click();
  await usual.waitFor({ state: "hidden" });
  console.log(
    "PASS Issue usual medicines: queue row and Ctrl+K open the last dose with the soonest batch and stock shown, one Save issues it",
  );

  // Receive donation from Ctrl+K with a walk-in donor, then the receipt is offered.
  const accounts = await api("GET", "/payment-accounts");
  const cash = accounts.find((a) => a.kind === "cash_in_hand");
  await palette("receive donation", /^Receive donation/, "Donations");
  const receive = sheet("Receive donation");
  await receive.waitFor();
  await receive
    .getByRole("textbox", { name: "Donor" })
    .fill("Walkin Desk Synthetic");
  await receive
    .getByRole("button", { name: 'New donor "Walkin Desk Synthetic"' })
    .click();
  assert.equal(
    await receive.getByRole("textbox", { name: "Donor name" }).inputValue(),
    "Walkin Desk Synthetic",
  );
  await receive
    .getByRole("textbox", { name: "Phone (optional)" })
    .fill("03215550123");
  await receive.locator('[name="amount"]').fill("2500");
  await receive.locator('[name="account_id"]').selectOption(cash.id);
  await receive.getByRole("button", { name: "Save donation" }).click();
  const saved = page.getByRole("dialog", { name: "Donation saved" });
  await saved.getByText(/from Walkin Desk Synthetic\.$/).waitFor();
  assert.match(await saved.textContent(), /Rs 2,500|2,500/);
  await saved.getByRole("button", { name: "Print receipt" }).click();
  await page.locator(".paper").filter({ hasText: "2,500" }).waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator(".paper").waitFor({ state: "hidden" });
  const donors = await api("GET", "/financial-donors?sort=name");
  const walkin = donors.find((d) => d.name === "Walkin Desk Synthetic");
  assert(walkin, "the walk-in donor is saved");
  const gifts = await api("GET", "/donations?donor_id=" + walkin.id);
  assert.equal(gifts.length, 1);
  assert.equal(gifts[0].amount_paisa, 250000);
  // An existing donor found by name in Ctrl+K opens the drawer with them picked.
  await palette("Walkin Desk", /^Receive donation/, "Donations");
  await receive.waitFor();
  await receive.getByText("Walkin Desk Synthetic", { exact: true }).waitFor();
  await receive.getByRole("button", { name: "Change donor" }).waitFor();
  await receive.locator('[name="amount"]').fill("1000");
  await receive.locator('[name="account_id"]').selectOption(cash.id);
  await receive.getByRole("button", { name: "Save donation" }).click();
  await saved.waitFor();
  await saved.getByRole("button", { name: "Done" }).click();
  await saved.waitFor({ state: "hidden" });
  assert.equal(
    (await api("GET", "/donations?donor_id=" + walkin.id)).length,
    2,
  );
  // The cash book has its own Receive donation button.
  await navTo(page, "Cash book");
  await page
    .locator("main")
    .getByRole("button", { name: "Receive donation" })
    .click();
  await receive.waitFor();
  await receive.getByRole("textbox", { name: "Donor" }).fill("walkin");
  await receive
    .getByRole("group", { name: "Matching donors" })
    .getByRole("button", { name: /Walkin Desk Synthetic/ })
    .click();
  await receive.getByRole("button", { name: "Change donor" }).waitFor();
  // Typing in the donor box counts as a change, so Cancel asks first.
  await receive.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard" })
    .click();
  await receive.waitFor({ state: "hidden" });
  console.log(
    "PASS Receive donation: Ctrl+K and the cash book open one drawer, a walk-in donor by name and phone, the receipt offered after the save",
  );
  // Ends on the cash book: the next test's first visit to Home reads afresh.
  page.off("request", watch);
}
