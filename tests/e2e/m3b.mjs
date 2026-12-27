// Patient profile, Record visit and Register child (0.1.7 M3b). Seeds one synthetic
// child with visits, an open booking, lab reports, a checkup, a payment, a photo and
// papers, and one child without a photo, then checks the five profile tabs, Record
// visit linking to the open booking (C1), Change, cancelling a booking with a reason
// (D3), the three-step registration with inline errors and the duplicate warning,
// and that the screens fit at 1366x768 and 1280x720. M3B_SHOTS=<dir> keeps review
// shots of every state in light and dark.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { answerConfirm, navTo, openPatient } from "./nav.mjs";

const DAY = 86400000;
const karachiDay = (offset) =>
  new Date(Date.now() + 18000000 + offset * DAY).toISOString().slice(0, 10);
const SHEET = "[data-form-sheet]";

/** Draws a synthetic picture in a scratch page (no real photo or scan anywhere). */
async function draw(browser, html) {
  const easel = await browser.newPage();
  await easel.setContent(html);
  const png = await easel.locator("#p").screenshot();
  await easel.close();
  return png;
}

export async function exerciseM3b({ page, browser, api, raw, village }) {
  const upload = async (purpose, owner_kind, name, buffer, mimeType) => {
    const r = await raw("POST", "/media", {
      multipart: {
        purpose,
        owner_kind,
        file: { name, mimeType: mimeType ?? "image/png", buffer },
      },
    });
    assert(r.ok(), "upload " + purpose + " " + r.status());
    return (await r.json()).data.id;
  };
  const portrait = await draw(
    browser,
    '<div id="p" style="width:180px;height:220px;background:#cfd8d6;display:grid;place-items:end center;overflow:hidden">' +
      '<svg width="180" height="220" viewBox="0 0 180 220"><circle cx="90" cy="84" r="36" fill="#9b7356"/>' +
      '<path d="M54 70c4-34 68-34 72 0c-10-12-62-12-72 0z" fill="#5b2b2b"/>' +
      '<path d="M20 220c6-52 34-76 70-76s64 24 70 76z" fill="#2f5d62"/></svg></div>',
  );
  const scan = (title, lines) =>
    draw(
      browser,
      `<div id="p" style="width:420px;height:560px;background:#fbfaf6;color:#333;font:14px sans-serif;padding:28px;box-sizing:border-box">` +
        `<h2 style="margin:0 0 12px">${title}</h2>` +
        lines.map((l) => `<p style="margin:6px 0">${l}</p>`).join("") +
        `<p style="margin-top:40px;color:#888">Synthetic sample, not a real document</p></div>`,
    );

  // A child with history: seven visits about three weeks apart, the next one overdue.
  const photo = await upload("photo", "patient", "portrait.png", portrait);
  const bform = await upload(
    "b_form",
    "patient",
    "B-Form scan.png",
    await scan("B-Form (synthetic)", ["Child: Ayesha Synthetic", "No. 00000"]),
  );
  const intake = (name, extra = {}) =>
    api("POST", "/patients", {
      patient: {
        full_name: name,
        dob: "2015-04-10",
        gender: "female",
        blood_group: "B+",
        b_form: null,
        village_id: village.id,
        address: "Near the synthetic mosque",
        phone: "03005550100",
        secondary_phone: null,
        lifecycle_status: "active",
        status_date: "2026-01-18",
        status_note: null,
        diagnosis: "Beta Thalassemia Major",
        diagnosed_on: "2016-02-03",
        diagnosis_center: "Synthetic District Hospital",
        previous_treatments: null,
        allergies: null,
        hep_b: "negative",
        hep_c: "negative",
        hiv: "negative",
        splenectomy: "no",
        clinical_notes: null,
        extra_data: null,
        ...extra.patient,
      },
      family: extra.family ?? {
        father_name: "Muhammad Aslam Synthetic",
        father_cnic: "0000000000000",
        father_alive: true,
        occupation: "Driver",
        work_details: null,
        mother_name: "Synthetic Mother",
        mother_occupation: null,
        income_paisa: 2500000,
        members: 6,
        earners: 1,
        affected_children: 1,
        housing: "rented",
        tier: "zakat_eligible",
        verification_notes: null,
      },
      support: {
        effective_on: "2026-01-18",
        reason: "Initial assessment",
        free_medicines: true,
        free_lab_tests: true,
        blood_transfusion_support: true,
        financial_assistance: true,
        monthly_stipend_pkr: 2000,
        notes: null,
      },
      confirm_duplicate: false,
      media_ids: extra.media ?? [],
    });
  const child = await intake("Ayesha Synthetic Bibi", {
    patient: { allergies: "Penicillin (rash, 2024)" },
    media: [photo, bform],
  });
  const hbs = [7.7, 8.0, 7.6, 6.8, 8.2, 7.9, 7.4];
  const slip = await upload(
    "slip",
    "transfusion",
    "Slip.png",
    await scan("Transfusion slip (synthetic)", ["Bag KT-0000", "1 unit B+"]),
  );
  for (let i = 0; i < hbs.length; i++) {
    const last = i === hbs.length - 1;
    await api("POST", "/transfusions", {
      patient_id: child.id,
      due_on: null,
      performed_on: karachiDay(-24 - (hbs.length - 1 - i) * 21),
      facility: "Synthetic DHQ blood bank",
      pre_hb: hbs[i],
      transfused_group: "B+",
      quantity: i === 3 ? 2 : 1,
      unit: "units",
      actual_donor_id: null,
      reaction: i === 5 ? "mild" : "none",
      reaction_notes: i === 5 ? "Mild fever after, settled" : null,
      mismatch_reason: null,
      next_due_on: last ? karachiDay(-3) : null,
      media_ids: last ? [slip] : [],
    });
  }
  const types = await api("GET", "/lab-test-types?limit=100");
  const cbc = types.find((t) => t.name === "CBC");
  const metrics = (await api("GET", "/lab-metrics?limit=100")).filter(
    (m) => m.test_type_id === cbc.id,
  );
  const reading = (name, value) => ({
    metric_id: metrics.find((m) => m.name === name).id,
    value,
    reference_low: null,
    reference_high: null,
    reference_source: null,
  });
  const labs = [];
  for (const [offset, hb] of [
    [-90, 7.9],
    [-43, 7.4],
  ]) {
    const file = await upload(
      "lab_report",
      "report",
      "CBC.png",
      await scan("CBC report (synthetic)", ["Hb " + hb + " g/dL"]),
    );
    labs.push(
      await api("POST", "/lab-reports", {
        patient_id: child.id,
        test_type_id: cbc.id,
        test_date: karachiDay(offset),
        lab_name: "Synthetic City Lab",
        notes: null,
        order_id: null,
        extra_data: null,
        media_ids: [file],
        // Entered out of order: the report shows them in the clinic's order.
        values: [
          reading("Platelets", 210),
          reading("Hb", hb),
          reading("WBC", 6.1),
        ],
      }),
    );
  }
  await api("POST", "/consultations", {
    patient_id: child.id,
    scheduled_on: karachiDay(0),
    status: "scheduled",
    doctor: "Dr Synthetic",
    facility: "Synthetic Children's Clinic",
    purpose: "Three-monthly review",
    completed_on: null,
    weight_kg: null,
    height_cm: null,
    instructions: null,
    treatment: null,
    follow_up_on: null,
    media_ids: [],
  });
  const cash = (await api("GET", "/payment-accounts")).find(
    (a) => a.kind === "cash_in_hand",
  );
  if (cash) {
    const receipt = await upload(
      "aid_receipt",
      "aid",
      "Receipt.png",
      await scan("Receipt (synthetic)", ["Rs 2,000 received"]),
    );
    await api("POST", "/aid", {
      patient_id: child.id,
      paid_on: karachiDay(-10),
      kind: "stipend",
      fund: "general",
      method: "cash",
      amount_paisa: 200000,
      account_id: cash.id,
      recipient: "Muhammad Aslam Synthetic",
      notes: null,
      auto_post: true,
      media_ids: [receipt],
    });
  }
  // A brother sharing the household, and a child with no photo and no allergy answer.
  const brother = await intake("Bilal Synthetic", {
    patient: { gender: "male", dob: "2018-09-01", diagnosed_on: "2019-01-14" },
    family: { id: child.family_id },
  });
  await intake("Hamza Synthetic Without Photo", {
    family: {
      father_name: "Synthetic Father Two",
      father_cnic: null,
      father_alive: true,
      occupation: null,
      work_details: null,
      mother_name: null,
      mother_occupation: null,
      income_paisa: 1000000,
      members: 4,
      earners: 1,
      affected_children: 1,
      housing: "owned",
      tier: "partial",
      verification_notes: null,
    },
  });
  assert(brother.id);

  const open = async (name) => {
    await openPatient(page, name);
    await page.getByRole("tab", { name: "Overview" }).waitFor();
  };
  const tab = (name) =>
    page.getByRole("tab", { name: new RegExp("^" + name) }).click();
  const noBans = async (where) => {
    const text = await page.locator("main").innerText();
    assert.doesNotMatch(
      text,
      /[\u00b7\u2014]/,
      where + ": middle dot or em-dash",
    );
    assert.equal(
      await page.locator("main :is(.badge,.pill,.pills,.chip)").count(),
      0,
      where + ": pill or badge",
    );
  };

  // Profile header and the five tabs.
  await open("Ayesha Synthetic Bibi");
  const summary = page.getByRole("region", { name: "Child summary" });
  await summary.getByText("Overdue 3 days", { exact: true }).waitFor();
  await summary.getByText("Allergy:", { exact: true }).waitFor();
  await summary.getByText(/PKR 2,000 a month/).waitFor();
  await summary.getByText("Due today", { exact: true }).waitFor();
  await summary
    .getByText(/^7\.4 on /)
    .first()
    .waitFor();
  assert.equal(await page.getByRole("tab").count(), 5);
  await page.locator(".recharts-line").first().waitFor();
  // Owner decision D12: no dashed reference line until a clinician sets one.
  assert.equal(await page.locator(".recharts-reference-line").count(), 0);
  await page.getByRole("button", { name: "Add sibling" }).waitFor();
  await noBans("overview");
  await tab("Visits");
  const labTable = page.getByRole("table", { name: "Lab reports" });
  await labTable.waitFor();
  // Readings follow the clinic's CBC order (Hb, WBC, Platelets), not entry order.
  assert.match(
    await labTable.locator("tbody tr").first().innerText(),
    /Hb 7\.4 g\/dL, WBC 6\.1 .*Platelets 210/,
  );
  const compare = page.getByRole("button", { name: /^Compare 2–5 dates/ });
  assert.equal(await compare.isDisabled(), true);
  for (const l of labs)
    await page
      .getByRole("checkbox", { name: "Compare " + fmt(l.test_date) })
      .check();
  await page
    .getByRole("button", { name: "Compare 2–5 dates (2 selected)" })
    .click();
  await page.getByRole("table", { name: "Readings side by side" }).waitFor();
  await noBans("visits");
  await tab("Medicines");
  await page.getByRole("heading", { name: "Medicines given" }).waitFor();
  await tab("Support and money");
  await page
    .getByRole("heading", { name: "Money paid to the family" })
    .waitFor();
  await page.getByRole("heading", { name: "Family and household" }).waitFor();
  await noBans("support");
  await tab("Documents");
  await page.getByRole("heading", { name: "On file" }).waitFor();
  // Labels say what the file is once, never "Lab Report: Lab Report".
  assert.doesNotMatch(
    await page.locator("main").innerText(),
    /Lab Report: Lab Report|Lab report\s+Lab report/i,
  );
  await page.getByRole("tab", { name: "Lab reports" }).click();
  assert.equal(
    await page.locator("main ul li button[aria-label^='Open ']").count(),
    2,
  );
  await page.getByRole("tab", { name: "All" }).click();
  await page.getByRole("button", { name: /^Open B-Form scan\.png/ }).click();
  const viewer = page.getByRole("dialog", { name: /B-Form scan\.png/ });
  await viewer.waitFor();
  await viewer.getByRole("button", { name: "Download" }).waitFor();
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  console.log(
    "PASS M3b profile header, five tabs, Hb chart without unset reference, CBC order, compare count, documents filter and preview",
  );

  // Record visit links itself to the open booking (C1).
  await tab("Overview");
  await page.getByRole("button", { name: "Record visit" }).click();
  const sheet = page.locator(SHEET);
  const due = fmt(karachiDay(-3));
  await sheet
    .getByText("Linked to booking on " + due, { exact: false })
    .waitFor();
  await sheet.getByRole("note", { name: "Allergies and warnings" }).waitFor();
  await sheet.getByText(/repeating the 24 days since the last visit/).waitFor();
  await sheet.getByRole("button", { name: "Change" }).click();
  const which = sheet.locator("select[name=booking]");
  assert.deepEqual(await which.locator("option").allInnerTexts(), [
    "Booking on " + due,
    "Not a booked visit",
  ]);
  await which.selectOption({ label: "Not a booked visit" });
  await sheet.getByText(/next due date stays with the open booking/).waitFor();
  await which.selectOption({ index: 0 });
  await sheet.getByRole("button", { name: "Done" }).click();
  await sheet.getByText("Linked to booking on " + due).waitFor();
  await page.locator('[name="pre_hb"]').fill("7.1");
  await page.locator('[name="quantity"]').fill("1");
  await sheet.getByRole("button", { name: "Save visit" }).click();
  await sheet.waitFor({ state: "hidden" });
  // The booking is closed by the visit; the next one comes from the interval.
  await summary.getByText("Overdue 3 days").waitFor({ state: "detached" });
  const after = await api("GET", "/patients/" + child.id + "/open-booking");
  assert(after && after.due_on > karachiDay(0), "next booking from interval");
  console.log(
    "PASS M3b Record visit auto-links the open booking, Change offers Not a booked visit, save closes the booking",
  );

  // Save a separate visit despite the new future booking, then check persisted state.
  await page.getByRole("button", { name: "Record visit" }).click();
  await sheet.getByText(/Linked to booking on/).waitFor();
  await sheet.getByRole("button", { name: "Change" }).click();
  await which.selectOption({ label: "Not a booked visit" });
  await sheet.getByRole("button", { name: "Done" }).click();
  await sheet.locator('[name="facility"]').fill("Synthetic separate visit");
  await sheet.locator('[name="pre_hb"]').fill("8");
  await sheet.locator('[name="quantity"]').fill("1");
  await sheet.getByRole("button", { name: "Save visit" }).click();
  await sheet.waitFor({ state: "hidden" });
  assert.deepEqual(
    await api("GET", "/patients/" + child.id + "/open-booking"),
    after,
  );
  const history = await api("GET", "/patients/" + child.id);
  assert.equal(
    history.transfusions.filter(
      (r) =>
        r.facility === "Synthetic separate visit" &&
        r.performed_on &&
        !r.due_on,
    ).length,
    1,
  );
  console.log(
    "PASS Record visit opt-out saves a separate event and preserves the original booking",
  );

  // Cancel the new booking with a reason from the list (D3).
  await page.getByRole("button", { name: "Cancel booking" }).first().click();
  const ask = page.getByRole("alertdialog", { name: /Cancel the booking on/ });
  await ask.waitFor();
  await ask.getByRole("button", { name: "Cancel booking" }).click();
  await ask.getByText("Choose why the booking is cancelled.").waitFor();
  await ask.locator("select[name=cancel_reason]").selectOption("other");
  await ask.getByRole("button", { name: "Cancel booking" }).click();
  await ask.getByText("Write the reason in the box.").waitFor();
  await ask
    .locator("textarea[name=cancel_note]")
    .fill("Synthetic family moved");
  await ask.getByRole("button", { name: "Cancel booking" }).click();
  await ask.waitFor({ state: "hidden" });
  assert.equal(
    await api("GET", "/patients/" + child.id + "/open-booking"),
    null,
  );
  await tab("Visits");
  await page.getByText(/Synthetic family moved/).waitFor();
  console.log(
    "PASS M3b cancel booking asks for a listed reason and keeps it in the history",
  );

  // A long history: the profile holds the latest 100 checkups and Show all reads the rest
  // from the checkups list, page by page.
  const long = await intake("Hamza Long Synthetic", {
    patient: { gender: "male" },
  });
  for (let i = 1; i <= 101; i += 10)
    await Promise.all(
      Array.from({ length: Math.min(10, 102 - i) }, (_, j) =>
        api("POST", "/consultations", {
          patient_id: long.id,
          scheduled_on: karachiDay(-(i + j)),
          status: "completed",
          doctor: "Dr Synthetic",
          facility: "Synthetic Children's Clinic",
          purpose: "Review",
          completed_on: karachiDay(-(i + j)),
          weight_kg: null,
          height_cm: null,
          instructions: null,
          treatment: null,
          follow_up_on: null,
          media_ids: [],
        }),
      ),
    );
  // The profile says one more document exists than it holds, so Show all on checkups also
  // reads the documents list; that read fails while the checkups load (0.1.10 F7).
  const profileUrl = "**/api/v1/patients/" + long.id;
  const docsUrl = "**/api/v1/patients/" + long.id + "/documents";
  await page.route(profileUrl, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const body = await res.json().catch(() => null);
    const profile = body?.data;
    if (!profile?.counts || !Array.isArray(profile.documents))
      return route.fulfill({ response: res });
    profile.counts.documents = profile.documents.length + 1;
    await route.fulfill({ response: res, json: body });
  });
  await page.route(docsUrl, (route) => route.abort("failed"));
  await open("Hamza Long Synthetic");
  await tab("Visits");
  const checkups = page
    .getByRole("table", { name: "Checkups" })
    .locator("tbody tr");
  await checkups.nth(99).waitFor();
  assert.equal(await checkups.count(), 100);
  const paged = page.waitForRequest((r) =>
    /\/consultations\?patient_id=[^&]+&limit=/.test(r.url()),
  );
  await page.getByRole("button", { name: "Show all 101 checkups" }).click();
  await paged;
  await checkups.nth(100).waitFor();
  assert.equal(await checkups.count(), 101);
  await page
    .getByRole("button", { name: /^Show all \d+ checkups$/ })
    .waitFor({ state: "detached" });
  // The checkups loaded although the documents read failed; the failure has its own retry.
  const docsFailed = page
    .getByRole("alert")
    .filter({ hasText: "Older attachments could not be loaded." })
    .first();
  await docsFailed.waitFor();
  await page.unroute(docsUrl);
  const docsRead = page.waitForResponse(
    (r) => r.url().endsWith("/patients/" + long.id + "/documents") && r.ok(),
  );
  await docsFailed.getByRole("button", { name: "Retry" }).click();
  await docsRead;
  await page
    .getByText("Older attachments could not be loaded.")
    .first()
    .waitFor({ state: "detached" });
  await page.unroute(profileUrl);
  console.log(
    "PASS M3b profile Show all reads the whole checkup list from its paged endpoint; a failed attachments read shows its own Retry and clears when it loads",
  );

  // Registration in three steps: inline errors, duplicate warning, sibling.
  await navTo(page, "Register child");
  await page.getByRole("heading", { name: "Register child" }).waitFor();
  // A draft left by an earlier check would open on its own step.
  const leftover = page.getByRole("button", { name: "Discard draft" });
  if (await leftover.count()) await leftover.click();
  // The numbered steps stand alone, and the photo shows a camera until a name exists.
  assert.equal(await page.getByText(/Step \d of 3/).count(), 0);
  const noPhoto = page.getByRole("img", { name: "No photo yet" });
  assert.equal(await noPhoto.locator("svg").count(), 1, "camera before a name");
  await page.getByRole("button", { name: "Next: Family" }).click();
  await page
    .getByRole("group", { name: "Child" })
    .getByText("Enter child's full name.")
    .waitFor();
  await page.locator("[name=full_name]").fill("ayesha synthetic bibi");
  await page
    .getByRole("alert")
    // patients.mjs registers an Ayesha Synthetic Bibi too, so the warning may list both.
    .filter({
      hasText:
        /(A child with this name is|Children with this name are) already registered/,
    })
    .waitFor();
  await page.locator("[name=full_name]").fill("Noor Synthetic Fatima");
  await page
    .getByRole("img", { name: "No photo yet" })
    .getByText("NF")
    .waitFor();
  await page.locator('[data-date-for="dob"]').fill("14/06/2021");
  await page.locator("[name=gender]").selectOption("female");
  await page.locator("[name=blood_group]").selectOption("O+");
  // One village search fills the tehsil and district with the village.
  await pickCombo(page, "Village", village.name);
  await page.locator("[name=address]").fill("Synthetic lane");
  await page.locator("[name=phone]").fill("03140000000");
  await page.getByRole("button", { name: "Next: Family" }).click();
  await page.getByRole("group", { name: "Family" }).waitFor();
  await page.getByRole("button", { name: "1. Child, done" }).waitFor();
  await page.locator("[name=father_name]").fill("Synthetic Father Three");
  for (const [k, v] of Object.entries({
    income_pkr: "20000",
    members: "5",
    earners: "1",
    affected_children: "1",
  }))
    await page.locator(`[name=${k}]`).fill(v);
  await page.locator("[name=housing]").selectOption("owned");
  await page.locator("[name=tier]").selectOption("partial");
  await page.getByRole("button", { name: "Next: Medical" }).click();
  const stipend = page.locator("[name=monthly_stipend_pkr]");
  assert.equal(await stipend.isDisabled(), true);
  await page.locator("[name=financial_assistance]").check();
  assert.equal(await stipend.isDisabled(), false);
  await page.locator("[name=diagnosis_preset]").selectOption({ index: 1 });
  await page
    .locator("main")
    .getByRole("button", { name: "Register child", exact: true })
    .click();
  await page.getByRole("heading", { name: "Noor Synthetic Fatima" }).waitFor();
  console.log(
    "PASS M3b register in three steps with inline errors, duplicate warning and stipend only with financial assistance",
  );

  // Fit at both laptop sizes: no sideways scroll, Save of Record visit on screen.
  for (const size of [
    { width: 1366, height: 768 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(size);
    await open("Ayesha Synthetic Bibi");
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      "profile fits " + size.width,
    );
    await page.getByRole("button", { name: "Record visit" }).click();
    const save = page
      .locator(SHEET)
      .getByRole("button", { name: "Save visit" });
    await save.waitFor();
    const box = await save.boundingBox();
    assert(box && box.y + box.height <= size.height, "Save visit on screen");
    await page.keyboard.press("Escape");
    await page.locator(SHEET).waitFor({ state: "hidden" });
    await navTo(page, "Register child");
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      "register fits " + size.width,
    );
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  console.log(
    "PASS M3b profile, Record visit and register fit 1366x768 and 1280x720",
  );

  if (process.env.M3B_SHOTS) await shots(page, child, village);
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
function fmt(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
async function pickCombo(scope, label, text) {
  const box = scope.getByRole("combobox", { name: label });
  await box.click();
  await box.fill(text);
  await box
    .page()
    .locator(
      `[role="listbox"][id="${await box.getAttribute("aria-controls")}"]`,
    )
    .getByRole("option")
    .filter({ hasText: text })
    .first()
    .click();
}

/** Review shots of every M3b state, light and dark, at 1366x768. */
async function shots(page, child, village) {
  for (const mode of ["light", "dark"]) {
    const dir = join(process.env.M3B_SHOTS, mode);
    await mkdir(dir, { recursive: true });
    await page.emulateMedia({ colorScheme: mode });
    await page.setViewportSize({ width: 1366, height: 768 });
    const shot = async (file, full = false) => {
      await page.waitForTimeout(250);
      // Sheets and dialogs slide in; take the shot once they have settled.
      await page
        .waitForFunction(
          () =>
            document
              .getAnimations()
              .every(
                (a) =>
                  a.playState !== "running" ||
                  a.effect?.getTiming().iterations === Infinity,
              ),
          null,
          { timeout: 3000 },
        )
        .catch(() => undefined);
      await page.screenshot({ path: join(dir, file + ".png"), fullPage: full });
    };
    const tab = (name) =>
      page.getByRole("tab", { name: new RegExp("^" + name) }).click();
    // A fresh booking so the linked state shows again.
    await page.evaluate(() => window.scrollTo(0, 0));
    await openPatient(page, "Ayesha Synthetic Bibi");
    if (!(await page.getByRole("button", { name: "Edit due date" }).count())) {
      await page
        .locator("main")
        .getByRole("button", { name: "Add", exact: true })
        .click();
      await page
        .getByRole("menuitem", { name: "Schedule transfusion" })
        .click();
      await page
        .locator(SHEET)
        .getByRole("button", { name: "Save record" })
        .click();
      await page.locator(SHEET).waitFor({ state: "hidden" });
    }
    await shot("01-profile-overview");
    await shot("01-profile-overview-full", true);
    await page
      .locator("main")
      .getByRole("button", { name: "Add", exact: true })
      .click();
    await page.getByRole("menuitem").first().waitFor();
    await shot("02-profile-add-menu");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Print or save PDF" }).click();
    await page.getByRole("menuitem", { name: "Complete file" }).waitFor();
    await shot("03-profile-more-print-menu");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    for (const [name, file] of [
      ["Visits", "04-profile-visits"],
      ["Medicines", "05-profile-medicines"],
      ["Support and money", "06-profile-support"],
      ["Documents", "07-profile-documents"],
    ]) {
      await tab(name);
      await page.waitForLoadState("networkidle");
      await shot(file);
      await shot(file + "-full", true);
    }
    await page.getByRole("button", { name: /^Open B-Form scan\.png/ }).click();
    await page.getByRole("dialog", { name: /B-Form/ }).waitFor();
    await shot("08-document-preview");
    await page.keyboard.press("Escape");
    await tab("Overview");
    await page.getByRole("button", { name: "Change photo" }).first().click();
    await page.getByRole("dialog", { name: "Change photo" }).waitFor();
    await shot("09-change-photo");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Record visit" }).click();
    await page
      .locator(SHEET)
      .getByText(/Linked to booking on/)
      .waitFor();
    await shot("10-record-visit-linked");
    await page.locator(SHEET).getByRole("button", { name: "Change" }).click();
    await shot("11-record-visit-change");
    await page
      .locator(SHEET)
      .getByRole("button", { name: /^Cancel the booking on/ })
      .click();
    await page.getByRole("alertdialog").waitFor();
    await page
      .locator("select[name=cancel_reason]")
      .selectOption("booked_by_mistake");
    await shot("12-record-visit-cancel-booking");
    await page.getByRole("button", { name: "Keep booking" }).click();
    await page.locator('[name="group"]').selectOption("O-");
    await page.locator('[name="pre_hb"]').fill("7.2");
    await shot("13-record-visit-mismatch");
    await page.keyboard.press("Escape");
    await answerConfirm(page, "Discard");
    await openPatient(page, "Hamza Synthetic Without Photo");
    await shot("14-profile-no-photo");
    await navTo(page, "Register child");
    const discard = page.getByRole("button", { name: "Discard draft" });
    if (await discard.count()) await discard.click();
    await shot("15-register-step1");
    await page.getByRole("button", { name: "Next: Family" }).click();
    await shot("16-register-step1-errors");
    await page.locator("[name=full_name]").fill("Ayesha Synthetic Bibi");
    await page
      .getByRole("alert")
      .filter({ hasText: "already registered" })
      .waitFor();
    await shot("17-register-duplicate");
    await page.locator('[data-date-for="dob"]').fill("");
    await page
      .getByRole("button", { name: "Choose from calendar" })
      .first()
      .click();
    await page
      .locator("[data-slot=popover-content], [role=dialog]")
      .first()
      .waitFor();
    await shot("18-register-datepicker");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "2. Family" }).click();
    await shot("19-register-step2");
    await shot("19-register-step2-full", true);
    await page.getByRole("button", { name: "3. Medical" }).click();
    await shot("20-register-step3");
    await shot("20-register-step3-full", true);
    await page.getByRole("button", { name: "1. Child" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await answerConfirm(page, "Discard");
    // Phone width: one way back to the list, no second back button.
    await page.setViewportSize({ width: 390, height: 844 });
    await openPatient(page, "Ayesha Synthetic Bibi");
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.equal(
      await page
        .locator("main")
        .getByRole("button", { name: /Back to patients|^Patients$/ })
        .count(),
      1,
      "one back link on the profile",
    );
    await shot("21-profile-390");
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ colorScheme: "light" });
  assert(child && village);
}
