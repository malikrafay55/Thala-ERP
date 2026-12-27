// Today, alerts, blood donors, blood demand, area map and stock (0.1.7 M4), run in the
// TEST_UI mode. Seeds its own synthetic records through the API. Set M4_SHOTS=<dir> to
// keep light and dark screenshots of each screen and its key states at 1366 x 768.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { navTo, waitHome } from "./nav.mjs";
import { ORIGIN } from "./origin.mjs";

const DAY = 86400000;
/** A Karachi calendar day `n` days from today, as "2026-12-22". */
const day = (n) =>
  new Date(Date.now() + 18000000 + n * DAY).toISOString().slice(0, 10);

export async function exerciseM4({ page, base, bearer }) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ colorScheme: "light" });
  const call = async (method, path, data, revision) => {
    const headers = {
      authorization: bearer(),
      "idempotency-key": crypto.randomUUID(),
      origin: ORIGIN,
    };
    if (revision) headers["if-match"] = revision;
    const r = await page.request.fetch(base + path, {
      method,
      headers,
      data,
    });
    const body = await r.json();
    return { ok: r.ok(), status: r.status(), body };
  };
  const api = async (method, path, data, revision) => {
    const r = await call(method, path, data, revision);
    assert(r.ok, method + " " + path + " " + JSON.stringify(r.body));
    return r.body.data;
  };
  const go = (name) => navTo(page, name);
  const main = page.locator("main");
  const toast = (text) =>
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first();

  // Synthetic records: a village, a child overdue for a transfusion, three donors and an
  // item running low with a batch that expires soon.
  const tehsil = (await api("GET", "/tehsils?limit=100")).find(
    (t) => t.name === "Kotli",
  );
  const village = await api("POST", "/villages", {
    name: "M4 Village",
    tehsil_id: tehsil.id,
  });
  const childBody = (full_name, phone, father_name) => ({
    patient: {
      full_name,
      dob: "2017-05-02",
      gender: "female",
      blood_group: "O+",
      b_form: null,
      village_id: village.id,
      address: "Synthetic street",
      phone,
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
      father_name,
      father_cnic: null,
      father_alive: true,
      occupation: null,
      work_details: null,
      mother_name: "Synthetic M4 Mother",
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
  const child = await api(
    "POST",
    "/patients",
    childBody("Zainab M4 Synthetic", "03004440001", "Synthetic M4 Father"),
  );
  await api("POST", "/transfusions", { patient_id: child.id, due_on: day(-3) });
  const donor = (name, phone) =>
    api("POST", "/blood-donors", {
      name,
      phone,
      gender: "male",
      dob: "1990-01-01",
      blood_group: "O+",
      village_id: village.id,
      status: "eligible",
      reason: null,
      last_donation_date: null,
    });
  const gave = await donor("Asif M4 Recorded", "03004440002");
  const actual = await donor("Bilal M4 Actual", "03004440003");
  const late = await donor("Kamran M4 Late", "03004440004");
  const deferred = await donor("Tariq M4 Deferred", "03004440005");
  const recent = await donor("Nadia M4 Recent", "03004440006");
  await api("POST", "/blood-donations", {
    donor_id: recent.id,
    donated_on: day(-20),
    facility: null,
    notes: null,
    transfusion_id: null,
  });
  const other = await api("POST", "/blood-donors", {
    name: "Omar M4 Other",
    phone: "03004440007",
    gender: "male",
    dob: "1990-01-01",
    blood_group: "O-",
    village_id: village.id,
    status: "eligible",
    reason: null,
    last_donation_date: null,
  });
  const donation = await api("POST", "/blood-donations", {
    donor_id: gave.id,
    donated_on: day(-200),
    facility: null,
    notes: null,
    transfusion_id: null,
  });
  const status = async (d, s, reason) => {
    const fresh = (await api("GET", "/blood-donors?q=" + d.phone))[0];
    await api(
      "POST",
      "/blood-donors/" + d.id + "/status",
      { status: s, reason },
      fresh.updated_at,
    );
  };
  await status(deferred, "permanently_deferred", "Synthetic permanent reason");
  const item = await api("POST", "/medicines", {
    name: "M4 syrup",
    strength: "N/A",
    unit: "bottle",
    low_threshold: 5,
  });
  const batch = await api("POST", "/stock-batches", {
    medicine_id: item.id,
    batch_no: "M4-B1",
    received_on: day(-10),
    expires_on: day(20),
    received: 2,
    source: "purchased",
  });

  const shots = process.env.M4_SHOTS;
  const settle = async () => {
    await main.locator("h1").first().waitFor();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(250);
  };

  // Home is the landing screen since 0.1.10: a reload opens it, and Today's list sits under
  // Patients.
  await page.reload();
  await waitHome(page);
  await go("Today's list");
  await page.getByRole("heading", { name: "Today", exact: true }).waitFor();
  const overdue = main.getByRole("region", { name: "Overdue" });
  const row = overdue.locator("li").filter({ hasText: "Zainab M4 Synthetic" });
  await row.getByText("Overdue 3 days", { exact: true }).waitFor();
  await row.getByText(/^Blood group O\+, M4 Village, Kotli/).waitFor();
  // One action per row.
  assert.equal(await row.getByRole("button").count(), 2); // name link + action
  await row.getByRole("button", { name: "Call parent" }).click();
  // The toast writes the number the way every screen does (0300 4440001).
  await toast(/0300 4440001/).waitFor();
  const stockRow = main
    .getByRole("region", { name: "Low stock and expiring" })
    .locator("li");
  await stockRow
    .filter({ hasText: "Batch M4-B1" })
    .getByText("Expires " + fmt(day(20)), { exact: true })
    .waitFor();
  await stockRow
    .filter({ hasText: "M4 syrup" })
    .getByText("2 left, low at 5", { exact: true })
    .waitFor();
  assert.equal(await main.locator(".badge, .metrics").count(), 0);
  if (shots) await capture("today");
  await stockRow
    .filter({ hasText: "Batch M4-B1" })
    .getByRole("button", { name: "View batch" })
    .click();
  await page
    .getByRole("heading", { name: "Medicine stock", exact: true })
    .waitFor();
  await page.locator("#batch-" + batch.id).waitFor({ state: "visible" });
  const stockItem = main.locator("tbody tr").filter({ hasText: "M4 syrup" });
  await stockItem.getByText("1 active batch", { exact: true }).waitFor();
  await stockItem.getByText("Low stock", { exact: true }).waitFor();
  // Healthy rows are not coloured; only low, empty and expiring stock is.
  assert.equal(await main.locator("tbody .text-ok").count(), 0);
  if (shots) await capture("stock-view-batch");
  console.log(
    "PASS M4 Today: Home lands first, the worklist under Patients, overdue child with one action, Call parent copies the number, View batch opens the batch with plain plurals",
  );

  // The bell lists readable lines and opens Today.
  await page.getByRole("button", { name: /^Alerts, / }).click();
  const pop = page.locator("[data-slot=popover-content]");
  const bellItem = pop
    .locator("li")
    .filter({ hasText: /Zainab M4 Synthetic \(.+\), transfusion/ });
  await bellItem
    .getByText("Transfusion overdue 3 days", { exact: true })
    .waitFor();
  if (shots) {
    await page.waitForTimeout(400);
    await capture("bell", false);
  }
  await pop.getByRole("button", { name: "Open today's list" }).click();
  await page.getByRole("heading", { name: "Today", exact: true }).waitFor();

  // Alerts: one list by urgency, filters without counts.
  await go("Alerts and reminders");
  await page
    .getByRole("heading", { name: "Alerts and reminders", exact: true })
    .waitFor();
  const tabs = await main.getByRole("tab").allInnerTexts();
  assert(tabs.includes("All") && tabs.every((t) => !/\d/.test(t)), tabs);
  const items = main.getByRole("list", { name: "Alerts" }).locator("> li");
  await items.first().waitFor();
  const first = await items.first().innerText();
  assert.match(first, /Overdue|Expired|Missed/, "most urgent first");
  await main
    .locator("li")
    .filter({ hasText: "Batch M4-B1" })
    .getByRole("button", { name: "View batch" })
    .waitFor();
  await main
    .locator("li")
    .filter({ hasText: "Zainab M4 Synthetic" })
    .getByRole("button", { name: /^More for / })
    .click();
  await page.getByRole("menuitem", { name: "Reschedule" }).waitFor();
  if (shots) await capture("alerts-row-menu", false);
  await page.keyboard.press("Escape");
  if (shots) await capture("alerts");
  console.log(
    "PASS M4 alerts: one list sorted by urgency, Tabs and Select filters without counts, one action and a menu per row, View batch for stock",
  );

  // Long worklists (large clinic): a section draws its first 50 rows and "Show all N" for the
  // rest; the press moves focus to the first added row; the bell's target row is drawn even
  // when it is further down. The child is deleted afterwards so later checks see the usual list.
  const busy = await api(
    "POST",
    "/patients",
    childBody("Hamza M4 Many", "03004440009", "Synthetic M4 Many Father"),
  );
  const labTypes = await api("GET", "/lab-test-types?limit=100");
  for (let i = 0; i < 55; i++)
    await api("POST", "/lab-orders", {
      patient_id: busy.id,
      test_type_id: labTypes[i % labTypes.length].id,
      due_on: day(1 + (i % 6)),
    });
  const labSection = () => main.getByRole("region", { name: "Lab tests" });
  const openToday = async () => {
    await page.reload();
    await waitHome(page);
    await go("Today's list");
    await page.getByRole("heading", { name: "Today", exact: true }).waitFor();
    await labSection().locator("li").first().waitFor();
  };
  await openToday();
  const more = labSection().getByRole("button", {
    name: /^Show all \d+ in Lab tests$/,
  });
  const total = Number((await more.innerText()).match(/\d+/)[0]);
  assert(total >= 55, "lab rows " + total);
  assert.equal(await labSection().locator("li").count(), 50);
  await more.click();
  await page.waitForFunction(
    (n) =>
      document.querySelectorAll('[aria-label="Lab tests"] li').length === n,
    total,
  );
  const focused = await page.evaluate(() => {
    const items = [...document.querySelectorAll('[aria-label="Lab tests"] li')];
    return items.indexOf(document.activeElement);
  });
  assert.equal(focused, 50, "focus moves to the first added row");
  assert.equal(await more.count(), 0);
  // The bell points at the last lab row as drawn (other children's lab tests can sort after
  // this child's): after a reload and a return to Today's list, it draws the whole section and
  // focuses it.
  const lastTarget = await labSection().locator("li").last().getAttribute("id");
  assert.match(lastTarget, /^alerts\/lab\//);
  await openToday();
  assert.equal(await labSection().locator("li").count(), 50);
  assert.equal(await page.locator(`[id="${lastTarget}"]`).count(), 0);
  await page.evaluate(
    (t) => window.dispatchEvent(new CustomEvent("alert-target", { detail: t })),
    lastTarget,
  );
  await page.waitForFunction(
    (id) => document.activeElement?.id === id,
    lastTarget,
  );
  assert.equal(await labSection().locator("li").count(), total);
  // Alerts and reminders: the same cap on its one list.
  await go("Alerts and reminders");
  const alertItems = main.getByRole("list", { name: "Alerts" }).locator("> li");
  await alertItems.first().waitFor();
  assert.equal(await alertItems.count(), 50);
  await main.getByRole("button", { name: /^Show all \d+ in Alerts$/ }).click();
  assert((await alertItems.count()) > 50);
  await api(
    "DELETE",
    "/patients/" + busy.id,
    { reason: "Synthetic long list check" },
    busy.updated_at,
  );
  console.log(
    "PASS M4 long worklists: first 50 rows per section, Show all N moves focus to the next row, the bell's target row further down is drawn and focused, alerts list capped the same way",
  );

  // Blood donors: deferral words, disabled Log donation with its reason, the server's
  // refusal in the form, and Change donor on a donation.
  await go("Blood donors");
  await page
    .getByRole("heading", { name: "Blood donors", exact: true })
    .waitFor();
  const donorRow = (name) => main.locator("tbody tr").filter({ hasText: name });
  await donorRow("Tariq M4 Deferred")
    .getByText("Deferred permanently", { exact: true })
    .waitFor();
  assert.equal(await donorRow("Tariq M4 Deferred").getByText("Now").count(), 0);
  const off = donorRow("Tariq M4 Deferred").getByRole("button", {
    name: "Log donation",
  });
  assert.equal(await off.count(), 0, "no Log donation for a deferred donor");
  assert.match(
    await donorRow("Tariq M4 Deferred").locator("[data-refusal]").textContent(),
    /cannot give blood/,
  );
  if (shots) await capture("donors");
  await donorRow("Kamran M4 Late")
    .getByRole("button", { name: "Log donation" })
    .click();
  const sheet = page.getByRole("dialog", { name: "Log donation" });
  await sheet.waitFor();
  // Deferred by someone else while the form is open: the server refuses (409 DONOR_DEFERRED).
  await status(late, "temporarily_deferred", "Synthetic late deferral");
  await sheet.getByRole("button", { name: "Save record" }).click();
  await sheet.getByText(/deferred and cannot donate/).waitFor();
  if (shots) await capture("donors-log-refused", false);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  const discard = page.getByRole("alertdialog");
  await Promise.race([
    sheet.waitFor({ state: "hidden" }),
    discard
      .waitFor()
      .then(() => discard.getByRole("button", { name: "Discard" }).click()),
  ]);
  await sheet.waitFor({ state: "hidden" });
  const refused = await call("POST", "/blood-donations", {
    donor_id: late.id,
    donated_on: day(0),
    facility: null,
    notes: null,
    transfusion_id: null,
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, "DONOR_DEFERRED");

  await donorRow("Asif M4 Recorded").click();
  const history = page.getByRole("dialog", { name: "Donation history" });
  await history.getByText(fmt(day(-200)), { exact: true }).waitFor();
  if (shots) await capture("donors-history", false);
  await history.getByRole("button", { name: "Change donor" }).click();
  const change = page.getByRole("dialog", { name: "Change donor" });
  // The picker searches donors on the server (q, limit 25) instead of loading them all.
  const searched = page.waitForRequest((r) =>
    /\/blood-donors\?q=Bilal&limit=25$/.test(r.url()),
  );
  const pick = change.getByRole("combobox", {
    name: "Donor who actually gave",
  });
  await pick.click();
  await pick.fill("Bilal");
  await searched;
  await pick
    .page()
    .locator(
      `[role="listbox"][id="${await pick.getAttribute("aria-controls")}"]`,
    )
    .getByRole("option")
    .filter({ hasText: "Bilal M4 Actual" })
    .first()
    .click();
  assert.equal(await change.locator("[name=donor_id]").inputValue(), actual.id);
  await change.locator("[name=reason]").fill("Synthetic wrong donor picked");
  if (shots) await capture("donors-change-donor", false);
  await change.getByRole("button", { name: "Move donation" }).click();
  await toast(/moved to Bilal M4 Actual/).waitFor();
  const moved = await api("GET", "/blood-donations?donor_id=" + actual.id);
  assert.deepEqual(
    moved.map((x) => x.donated_on),
    [day(-200)],
  );
  assert.equal(
    (await api("GET", "/blood-donations?donor_id=" + gave.id)).length,
    0,
  );
  assert.notEqual(donation.id, moved[0].id);
  console.log(
    "PASS M4 blood donors: Deferred permanently or Deferred instead of Now, Log donation disabled with the reason, DONOR_DEFERRED refusal shown in the form, Change donor moves the donation",
  );

  // Within 90 days: Log donation is off with the date it opens again; an old paper record
  // is entered from the menu, and the server's DONOR_COOLDOWN offers the old-record box.
  await go("Blood donors");
  const soon = donorRow("Nadia M4 Recent").getByRole("button", {
    name: "Log donation",
  });
  assert.equal(await soon.count(), 0, "no Log donation within 90 days");
  assert.match(
    await donorRow("Nadia M4 Recent").locator("[data-refusal]").textContent(),
    /less than 90 days ago\. Can give again from/,
  );
  await donorRow("Nadia M4 Recent")
    .getByRole("button", { name: "More for Nadia M4 Recent" })
    .click();
  await page
    .getByRole("menuitem", { name: "Enter an old paper record" })
    .click();
  const old = page.getByRole("dialog", { name: "Log donation" });
  await old.waitFor();
  const [y, m, d] = day(-40).split("-");
  await old.locator("[data-date-for=donated_on]").fill(`${d}/${m}/${y}`);
  await old
    .getByRole("checkbox", { name: "This is an old paper record" })
    .uncheck();
  await old.getByRole("button", { name: "Save record" }).click();
  await old.getByText(/gave blood less than 90 days ago/).waitFor();
  await old
    .getByRole("checkbox", { name: "This is an old paper record" })
    .check();
  await old.locator("[name=old_reason]").fill("Synthetic paper register entry");
  await old.getByRole("button", { name: "Save record" }).click();
  await old.waitFor({ state: "hidden" });
  assert.deepEqual(
    (await api("GET", "/blood-donations?donor_id=" + recent.id)).map(
      (x) => x.donated_on,
    ),
    [day(-20), day(-40)],
  );
  console.log(
    "PASS M4 donor spacing: Log donation off within 90 days with the date, old paper record from the menu, DONOR_COOLDOWN offers the old-record box with a reason",
  );

  // Blood demand: clear headers and a Total row.
  await go("Blood demand");
  await page
    .getByRole("heading", { name: "Blood demand", exact: true })
    .waitFor();
  // Each group is a bar first; the table of every number is one click away.
  await main
    .getByRole("list", { name: "Bags arranged by blood group" })
    .waitFor();
  await main.getByText("All numbers by group", { exact: true }).click();
  const heads = await main.locator("thead th").allInnerTexts();
  for (const h of ["Bags needed", "Unassigned", "Eligible donors"])
    assert(heads.includes(h), h);
  assert(
    heads.every((h) => !/[\u2013\u2014]/.test(h)),
    heads,
  );
  await main.locator("tfoot").getByText("Total", { exact: true }).waitFor();
  if (shots) await capture("demand");
  // A donor of another, compatible group is listed on request and needs a note.
  await main.getByRole("button", { name: "O+", exact: true }).click();
  await main.getByRole("button", { name: /^Zainab M4 Synthetic/ }).click();
  await main
    .getByRole("checkbox", {
      name: "Also show donors of other groups this child can receive",
    })
    .check();
  const offer = main.locator("li").filter({ hasText: "Omar M4 Other" });
  await offer.getByText("Blood group O\u2212, compatible with O+").waitFor();
  await offer.getByRole("button", { name: "Assign to child" }).click();
  const note = page.getByRole("dialog", {
    name: "Assign a donor of another group",
  });
  await note.getByRole("button", { name: "Assign to child" }).click();
  await note.getByText("Enter why this donor is used.").waitFor();
  await note.locator("[name=reason]").fill("Synthetic: no O+ donor reachable");
  await note.getByRole("button", { name: "Assign to child" }).click();
  await note.waitFor({ state: "hidden" });
  await main
    .locator("li")
    .filter({ hasText: "Zainab M4 Synthetic" })
    .getByText(/Omar M4 Other/)
    .waitFor();
  const [booking] = (
    await api("GET", "/transfusions?patient_id=" + child.id)
  ).filter((t) => !t.performed_on && !t.cancelled_at);
  assert.equal(booking.assigned_donor_id, other.id);
  await api(
    "POST",
    "/demand/" + booking.id + "/arrangement",
    { arrangement_status: "pending", reason: "Synthetic release" },
    booking.updated_at,
  );
  console.log(
    "PASS M4 demand: compatible groups on request, a donor of another group needs a note",
  );

  // Area map: Back on the left, tooltip inside the map, focus on the shape, village
  // counts open filtered lists.
  await go("Area map");
  const bar = (name) =>
    main.locator(".bars button").filter({
      has: page.locator(".bar-label", {
        hasText: new RegExp("^" + name + "$"),
      }),
    });
  // Each district gives the chosen layer's count at the bar's end; the line under
  // it lists only the other layers and never a zero.
  const kotliDetail = main
    .locator(".bars li")
    .filter({ has: bar("Kotli") })
    .locator(".bar-detail");
  if (await kotliDetail.count())
    assert.doesNotMatch(await kotliDetail.innerText(), /\bchild(ren)?\b/);
  for (const detail of await main.locator(".bars .bar-detail").allInnerTexts())
    assert.doesNotMatch(detail, /(^|, )0 /, detail);
  await bar("Kotli").click();
  const back = page.getByRole("button", { name: "Back to all districts" });
  const [backBox, mapBox] = [
    await back.boundingBox(),
    await main.locator(".map-canvas").boundingBox(),
  ];
  assert(backBox.x <= mapBox.x + 8, "Back sits on the left");
  assert(backBox.y < mapBox.y, "Back sits above the map");
  await page.getByRole("button", { name: "Back to all districts" }).click();
  const canvas = main.locator(".map-canvas");
  const box = await canvas.boundingBox();
  const shapes = canvas.locator("path[tabindex]");
  let right = { i: 0, x: 0 };
  for (let i = 0; i < (await shapes.count()); i++) {
    const b = await shapes.nth(i).boundingBox();
    if (b && b.x + b.width / 2 > right.x) right = { i, x: b.x + b.width / 2 };
  }
  // Focus the shape furthest right: its card must flip or clamp to stay in the box.
  await shapes.nth(right.i).focus();
  const tip = canvas.locator(".map-tooltip");
  await tip.waitFor();
  const t = await tip.boundingBox();
  assert(
    t.x >= box.x && t.x + t.width <= box.x + box.width + 0.5,
    "tooltip inside the map horizontally",
  );
  assert(
    t.y >= box.y && t.y + t.height <= box.y + box.height + 0.5,
    "tooltip inside the map vertically",
  );
  if (shots) await capture("area-map-tooltip", false);
  await page.mouse.move(0, 0);
  await shapes.first().focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const ring = await shapes
    .first()
    .evaluate((el) => [
      getComputedStyle(el).outlineStyle,
      getComputedStyle(el).strokeWidth,
    ]);
  assert.equal(ring[0], "none", "no box outline on a map shape");
  assert.notEqual(ring[1], "1.2px", "focused shape keeps a visible edge");
  await bar("Kotli").click();
  await bar("Kotli").click();
  const villageRow = main
    .locator(".villages li")
    .filter({ hasText: "M4 Village" });
  await villageRow.waitFor();
  if (shots) await capture("area-map-villages");
  await villageRow
    .getByRole("button", { name: "Show 1 child from M4 Village" })
    .click();
  await main.getByText("Children from M4 Village").waitFor();
  await main
    .locator("tbody tr")
    .filter({ hasText: "Zainab M4 Synthetic" })
    .waitFor();
  assert.equal(await main.locator("tbody tr").count(), 1);
  if (shots) await capture("patients-by-village");
  await go("Area map");
  await bar("Kotli").click();
  await bar("Kotli").click();
  await villageRow
    .getByRole("button", { name: /^Show 6 blood donors from M4 Village$/ })
    .click();
  await main.getByText(/Donors from M4 Village/).waitFor();
  await donorRow("Bilal M4 Actual").waitFor();
  assert.equal(await main.locator("tbody tr").count(), 6);
  console.log(
    "PASS M4 area map and demand: Back on the left above the map, tooltip kept inside, shape focus without a box outline, village counts open filtered Patients and Blood donors, clear demand headers and a Total row",
  );

  // Every M4 screen fits a 1280 x 720 laptop screen without sideways scrolling.
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const screen of [
    "Home",
    "Today's list",
    "Alerts and reminders",
    "Blood donors",
    "Blood demand",
    "Area map",
    "Stock",
  ]) {
    await go(screen);
    await settle();
    const wide = await page.evaluate(() =>
      [document.scrollingElement, document.querySelector("main")]
        .filter((e) => e && e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.tagName),
    );
    assert.deepEqual(wide, [], screen + " scrolls sideways at 1280 x 720");
    if (shots) {
      const dir = join(shots, "1280");
      await mkdir(dir, { recursive: true });
      await page.screenshot({
        path: join(dir, screen.replace(/\W+/g, "-").toLowerCase() + ".png"),
      });
    }
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  console.log(
    "PASS M4 screens fit 1280 x 720 without sideways scrolling: Today, alerts, blood donors, demand, area map and stock",
  );

  // Light and dark screenshots of each M4 screen at 1366 x 768.
  if (shots) {
    for (const [screen, file] of [
      ["Today's list", "today"],
      ["Alerts and reminders", "alerts"],
      ["Blood donors", "donors"],
      ["Blood demand", "demand"],
      ["Area map", "area-map"],
      ["Stock", "stock"],
    ]) {
      await go(screen);
      await capture(file);
    }
  }

  async function capture(name, navigate = true) {
    for (const mode of ["light", "dark"]) {
      const dir = join(shots, mode);
      await mkdir(dir, { recursive: true });
      await page.emulateMedia({ colorScheme: mode });
      if (navigate) await settle();
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(dir, name + ".png") });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
}

function fmt(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  return `${d} ${months[m - 1]} ${y}`;
}
