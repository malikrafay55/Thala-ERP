// Print templates (0.1.7 M7). Runs in the UI mode after the M5 checks, signed in as the
// first Super Admin. Seeds one synthetic child with identity numbers, a street address and
// screening results, then renders every A4 template to PDF with Playwright: complete file,
// donor-safe copy, registration slip, transfusion log, donation receipt, annual statement,
// cash book voucher, salary slip, payroll sheet, weekly blood sheet and a dashboard report.
// Each PDF is checked for its page count, clipping, "Page 1 of N", the print date and the
// saved file name (document title). The donor-safe copy must not contain the child's
// B-Form, the father's CNIC, either phone, the street address or any screening result.
// Also checks the profile leftovers: a cancelled booking listed on the day it was cancelled,
// and visit notes that do not repeat the reaction. Set M7_SHOTS=<dir> to keep every PDF and
// screen shots of the previews in light and dark.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ORIGIN } from "./origin.mjs";
import { navTo, openPatient } from "./nav.mjs";

const WIDE = { width: 1366, height: 768 };
// A4 less 14 mm margins each side, in CSS pixels.
const A4_CONTENT = { width: 688, height: 1000 };
const DAY = 86400000;
const karachiDay = (offset = 0) =>
  new Date(Date.now() + 18000000 + offset * DAY).toISOString().slice(0, 10);
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const words = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};
/** Pages in a PDF written by Chromium (one /Type /Page object per page). */
const pageCount = (pdf) =>
  (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
/** Text of a PDF through poppler's pdftotext, or null where it is not installed. */
function pdfText(file) {
  const r = spawnSync("pdftotext", ["-layout", file, "-"], {
    encoding: "utf8",
  });
  return r.error || r.status !== 0 ? null : r.stdout;
}

// The fixture child's private details. Synthetic numbers that match no real person.
const CHILD = {
  name: "Zainab Printfile Synthetic",
  bform: "61101-2345678-9",
  fatherCnic: "3520298765431",
  phone: "03451239876",
  phone2: "03219876543",
  street: "House 88, Street 14, Mohalla Printwala",
  income: 3300000,
};

export async function exerciseM7({ page, browser }) {
  const kept = process.env.M7_SHOTS;
  const out = kept ?? (await mkdtemp(join(tmpdir(), "thalas-m7-")));
  await mkdir(out, { recursive: true });
  try {
    await run({ page, browser, out, kept: !!kept });
  } finally {
    if (!kept) await rm(out, { recursive: true, force: true });
  }
}

/** Draws a synthetic picture in a scratch page (no real photo or scan anywhere). */
async function draw(browser, html) {
  const easel = await browser.newPage();
  await easel.setContent(html);
  const png = await easel.locator("#p").screenshot();
  await easel.close();
  return png;
}

async function run({ page, browser, out, kept }) {
  await page.setViewportSize(WIDE);
  await page.emulateMedia({ colorScheme: "light", media: "screen" });
  let bearer = "";
  page.on("request", (r) => {
    const value = r.headers().authorization;
    if (value?.startsWith("Bearer ")) bearer = value;
  });
  await navTo(page, "Patients");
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
  const today = karachiDay();
  const results = {};
  const upload = async (purpose, owner_kind, name, buffer) => {
    const r = await page.request.fetch(base + "/media", {
      method: "POST",
      headers: {
        authorization: bearer,
        "idempotency-key": crypto.randomUUID(),
        origin: ORIGIN,
      },
      multipart: {
        purpose,
        owner_kind,
        file: { name, mimeType: "image/png", buffer },
      },
    });
    assert(r.ok(), "upload " + purpose + " " + r.status());
    return (await r.json()).data.id;
  };
  const scan = (title) =>
    draw(
      browser,
      `<div id="p" style="width:300px;height:400px;background:#fbfaf6;color:#333;font:14px sans-serif;padding:24px;box-sizing:border-box"><h2 style="margin:0">${title}</h2><p style="margin-top:30px;color:#888">Synthetic sample, not a real document</p></div>`,
    );
  const portrait = await draw(
    browser,
    '<div id="p" style="width:180px;height:220px;background:#d8dfe0;overflow:hidden">' +
      '<svg width="180" height="220" viewBox="0 0 180 220"><circle cx="90" cy="84" r="36" fill="#8a6a50"/>' +
      '<path d="M50 78c2-44 78-44 80 0c-12-16-68-16-80 0z" fill="#2b2222"/>' +
      '<path d="M20 220c6-52 34-76 70-76s64 24 70 76z" fill="#7a3b52"/></svg></div>',
  );

  // Fixture: one child with private details, history and a cancelled booking.
  const village = await call("POST", "/villages", {
    name: "Print Village",
    tehsil_id: (await call("GET", "/tehsils?limit=100")).find(
      (t) => t.name === "Kotli",
    ).id,
  });
  const child = await call("POST", "/patients", {
    patient: {
      full_name: CHILD.name,
      dob: "2014-06-02",
      gender: "female",
      blood_group: "O+",
      b_form: CHILD.bform,
      village_id: village.id,
      address: CHILD.street,
      phone: CHILD.phone,
      secondary_phone: CHILD.phone2,
      lifecycle_status: "active",
      status_date: "2025-03-01",
      status_note: null,
      diagnosis: "Beta Thalassemia Major",
      diagnosed_on: "2015-01-20",
      diagnosis_center: "Synthetic Combined Military Hospital",
      previous_treatments: "Deferasirox since 2019",
      allergies: "Penicillin",
      hep_b: "positive",
      hep_c: "negative",
      hiv: "positive",
      splenectomy: "no",
      clinical_notes: "Synthetic note for the print check.",
      extra_data: null,
    },
    family: {
      father_name: "Abdul Ghafoor Synthetic",
      father_cnic: CHILD.fatherCnic,
      father_alive: true,
      occupation: "Shopkeeper",
      work_details: null,
      mother_name: "Synthetic Mother Print",
      mother_occupation: null,
      income_paisa: CHILD.income,
      members: 7,
      earners: 2,
      affected_children: 1,
      housing: "owned",
      tier: "partial",
      verification_notes: "Verified at a home visit",
    },
    support: {
      effective_on: "2025-03-01",
      reason: "Initial assessment",
      free_medicines: true,
      free_lab_tests: true,
      blood_transfusion_support: true,
      financial_assistance: true,
      monthly_stipend_pkr: 1500,
      notes: null,
    },
    confirm_duplicate: false,
    media_ids: [await upload("photo", "patient", "portrait.png", portrait)],
  });
  const hbs = [7.1, 7.6, 6.9, 8.0, 7.4, 7.8, 7.2, 7.5];
  for (let i = 0; i < hbs.length; i++)
    await call("POST", "/transfusions", {
      patient_id: child.id,
      due_on: null,
      performed_on: karachiDay(-30 - (hbs.length - 1 - i) * 21),
      // One long value with no break opportunity: it must wrap inside its cell on A4.
      facility:
        i === 0
          ? "SyntheticRegionalThalassemiaCentreKotliWardFourteenBedTwelveUnitAOutpatients"
          : "Synthetic Thalassemia Centre",
      pre_hb: hbs[i],
      transfused_group: "O+",
      quantity: 1,
      unit: "units",
      actual_donor_id: null,
      reaction: i === 4 ? "mild" : "none",
      reaction_notes: i === 4 ? "Mild fever after, settled" : null,
      mismatch_reason: null,
      next_due_on: null,
      media_ids: [],
    });
  // A booking far ahead, cancelled today with a listed reason.
  const later = karachiDay(24);
  const booking = await call("POST", "/transfusions", {
    patient_id: child.id,
    due_on: later,
  });
  await call(
    "POST",
    "/transfusions/" + booking.id + "/cancel",
    { reason: "booked_by_mistake" },
    booking.updated_at,
  );
  const types = await call("GET", "/lab-test-types?limit=100");
  const metrics = await call("GET", "/lab-metrics?limit=100");
  const cbc = types.find((t) => t.name === "CBC");
  const ferritin = types.find((t) => /ferritin/i.test(t.name));
  const cbcValues = {
    Hb: [7.0, 7.9],
    WBC: [6.2, 5.8],
    Platelets: [240, 221],
    RBC: [3.1, 3.4],
    "HCT / PCV": [22.5, 24.1],
    MCV: [72, 74],
    MCH: [23.1, 23.8],
    MCHC: [31, 32],
  };
  for (const [k, offset] of [
    [0, -80],
    [1, -35],
  ]) {
    await call("POST", "/lab-reports", {
      patient_id: child.id,
      test_type_id: cbc.id,
      test_date: karachiDay(offset),
      lab_name: "Synthetic Print Lab",
      notes: null,
      order_id: null,
      extra_data: null,
      media_ids: [
        await upload(
          "lab_report",
          "report",
          "CBC.png",
          await scan("CBC report"),
        ),
      ],
      values: Object.entries(cbcValues)
        .map(([name, v]) => [
          metrics.find((m) => m.test_type_id === cbc.id && m.name === name),
          v[k],
        ])
        .filter(([m]) => m)
        .map(([m, value]) => ({
          metric_id: m.id,
          value,
          reference_low: null,
          reference_high: null,
          reference_source: null,
        })),
    });
    if (ferritin)
      await call("POST", "/lab-reports", {
        patient_id: child.id,
        test_type_id: ferritin.id,
        test_date: karachiDay(offset),
        lab_name: "Synthetic Print Lab",
        notes: null,
        order_id: null,
        extra_data: null,
        media_ids: [
          await upload(
            "lab_report",
            "report",
            "Ferritin.png",
            await scan("Ferritin"),
          ),
        ],
        values: [
          {
            metric_id: metrics.find((m) => m.test_type_id === ferritin.id).id,
            value: k ? 2950 : 3400,
            reference_low: null,
            reference_high: null,
            reference_source: null,
          },
        ],
      });
  }
  // A viral screening report: on the complete file, never on the donor copy.
  const viral =
    types.find((t) => t.name === "Viral screening") ??
    (await call("POST", "/lab-test-types", { name: "Viral screening" }));
  const hbsag = await call("POST", "/lab-metrics", {
    test_type_id: viral.id,
    name: "HBsAg",
    unit: "index",
  });
  await call("POST", "/lab-reports", {
    patient_id: child.id,
    test_type_id: viral.id,
    test_date: karachiDay(-20),
    lab_name: "Synthetic Print Lab",
    notes: null,
    order_id: null,
    extra_data: null,
    media_ids: [
      await upload("lab_report", "report", "Viral.png", await scan("Viral")),
    ],
    values: [
      {
        metric_id: hbsag.id,
        value: 0.42,
        reference_low: null,
        reference_high: null,
        reference_source: null,
      },
    ],
  });
  await call("POST", "/consultations", {
    patient_id: child.id,
    scheduled_on: karachiDay(-40),
    status: "completed",
    doctor: "Dr Synthetic Paeds",
    facility: "Synthetic Children's Clinic",
    purpose: "Growth review",
    completed_on: karachiDay(-40),
    weight_kg: 28.4,
    height_cm: 131,
    instructions: "Continue chelation",
    treatment: null,
    follow_up_on: karachiDay(50),
    media_ids: [],
  });

  // Profile leftovers: the cancelled booking reads on today's line, and the visit note
  // does not repeat the reaction.
  await openPatient(page, CHILD.name);
  const activity = page
    .locator("li")
    .filter({ hasText: `Booking for ${words(later)} cancelled` });
  await activity.first().waitFor();
  assert.match(
    await activity.first().innerText(),
    new RegExp("^" + words(today)),
    "cancelled booking listed under the day it was cancelled",
  );
  await page.getByRole("tab", { name: "Visits" }).click();
  await page.getByText("Mild reaction, fever after, settled").first().waitFor();
  assert.equal(await page.getByText(/Mild reaction, Mild fever/).count(), 0);
  console.log(
    "PASS profile lists a cancelled booking on the day it was cancelled and visit notes do not repeat the reaction",
  );

  // Renders the open preview to A4 PDF and checks it.
  const printTo = async (file, [min, max], title) => {
    assert.equal(await page.title(), title, file + " saved file name");
    const view = page.viewportSize();
    await page.setViewportSize(A4_CONTENT);
    await page.emulateMedia({ media: "print" });
    const clipped = await page.evaluate(() => {
      const paper = document.querySelector(".paper.doc");
      if (!paper) return ["no paper"];
      const right = paper.getBoundingClientRect().right + 1;
      return Array.from(paper.querySelectorAll("*"))
        .filter(
          (el) =>
            el.getBoundingClientRect().right > right ||
            el.scrollWidth > el.clientWidth + 1,
        )
        .map((el) => el.tagName + " " + (el.textContent ?? "").slice(0, 40));
    });
    const path = join(out, file);
    await page.pdf({
      path,
      format: "A4",
      preferCSSPageSize: true,
      printBackground: true,
    });
    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize(view ?? WIDE);
    assert.deepEqual(clipped, [], file + " clipped or overflowing");
    const pages = pageCount(await readFile(path));
    assert(
      pages >= min && pages <= max,
      `${file}: ${pages} pages, expected ${min} to ${max}`,
    );
    const text = pdfText(path);
    if (text !== null) {
      assert.match(
        text,
        new RegExp(`Page 1 of ${pages}`),
        file + " page numbers",
      );
      if (pages > 1)
        assert.match(text, new RegExp(`Page ${pages} of ${pages}`));
      assert.match(text, new RegExp("Printed " + words(today)), file + " date");
    } else {
      // Without pdftotext the footer is checked in the page rule Chromium prints.
      const rule = await page.evaluate(
        () => document.querySelector("style[data-print-page]")?.textContent,
      );
      assert.match(rule ?? "", /counter\(page\).*counter\(pages\)/);
    }
    results[file] = pages;
    return (text ?? (await page.locator(".paper.doc").innerText())).replace(
      /\s+/g,
      " ",
    );
  };
  const shot = async (name) => {
    if (!kept) return;
    await page.screenshot({ path: join(out, name + "-light.png") });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.waitForTimeout(150);
    await page.screenshot({ path: join(out, name + "-dark.png") });
    await page.evaluate(() =>
      document.documentElement.classList.remove("dark"),
    );
  };
  const stem = (...parts) =>
    parts
      .map((p) =>
        p
          .replace(/[<>:"/\\|?*]/g, "")
          .trim()
          .replace(/\s+/g, "_"),
      )
      .filter(Boolean)
      .join("_");
  const printMenu = async (label) => {
    await page
      .locator("main")
      .getByRole("button", { name: "More", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Print or save PDF" }).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: label + " preview" });
    await dialog.waitFor();
    await dialog.locator(".paper.doc").waitFor();
    return dialog;
  };
  const close = async (dialog) => {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.notEqual(await page.title(), "", "title restored");
  };

  // Complete file, then its donor-safe copy from the checkbox.
  await page.getByRole("tab", { name: "Overview" }).click();
  let dialog = await printMenu("Complete file");
  // Paper stays white with dark text in dark mode.
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const paper = await dialog
    .locator(".paper.doc")
    .evaluate((p) => [
      getComputedStyle(p).backgroundColor,
      getComputedStyle(p).color,
    ]);
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  assert.deepEqual(paper, ["rgb(255, 255, 255)", "rgb(27, 42, 45)"]);
  for (const name of [
    "Clinical summary",
    "Medical profile",
    "Household and support",
    "Transfusions",
    "Lab reports",
    "Checkups and growth",
    "Document index",
  ])
    await dialog.getByRole("heading", { name, exact: true }).waitFor();
  // CBC columns in the clinic's order.
  const cbcHeads = await dialog
    .getByRole("table", { name: "CBC" })
    .first()
    .locator("thead th")
    .allInnerTexts();
  const order = ["Hb", "WBC", "Platelets", "RBC", "HCT", "MCV", "MCH", "MCHC"]
    .map((n) => cbcHeads.findIndex((h) => h.split(/\s/)[0] === n))
    .filter((i) => i >= 0);
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    "CBC order " + cbcHeads.join(", "),
  );
  await dialog.getByText(/^Hb: 7 g\/dL on /).waitFor();
  const full = await printTo(
    "complete-file.pdf",
    [2, 6],
    stem(CHILD.name, child.reg_no, "Complete File", today),
  );
  // Prints write phones as 0345 1239876.
  const spaced = (p) => p.slice(0, 4) + " " + p.slice(4);
  for (const v of [CHILD.bform, spaced(CHILD.phone), "Mohalla Printwala"])
    assert(full.includes(v), "full copy shows " + v);
  assert.match(full, /Positive/, "full copy shows screening results");
  assert.match(full, /HBsAg/, "full copy shows the viral screening report");
  assert.match(full, /Booked by mistake/, "full copy shows the cancel reason");
  await shot("complete-file");
  await dialog.getByRole("checkbox", { name: /^Donor copy/ }).click();
  await dialog.locator('.paper.doc[data-copy="donor_safe"]').waitFor();
  const safe = await printTo(
    "complete-file-donor-safe.pdf",
    [2, 6],
    stem(child.reg_no, "Complete File", "Donor Copy", today),
  );
  const digits = (s) => s.replace(/\D/g, "");
  const flat = digits(safe);
  for (const [what, value] of [
    ["B-Form", CHILD.bform],
    ["father CNIC", CHILD.fatherCnic],
    ["phone", CHILD.phone],
    ["secondary phone", CHILD.phone2],
  ])
    assert(!flat.includes(digits(value)), "donor-safe copy shows the " + what);
  for (const part of ["House 88", "Street 14", "Printwala"])
    assert(!safe.includes(part), "donor-safe copy shows the street address");
  assert.doesNotMatch(safe, /Positive/, "donor copy hides screening results");
  assert.doesNotMatch(safe, /Negative/, "donor copy hides screening results");
  assert.doesNotMatch(
    safe,
    /HBsAg|Viral screening(?! lab results)/,
    "donor copy hides the viral screening report",
  );
  assert.doesNotMatch(
    safe,
    /Booked by mistake/,
    "donor copy hides cancel reasons",
  );
  assert.match(safe, /cancelled on/, "donor copy keeps the cancelled booking");
  assert.doesNotMatch(safe, /Monthly income|33,000/, "household income");
  assert.doesNotMatch(safe, /Verified at a home visit/, "verification notes");
  // Clinical minimum: no screening rows, family details or document index.
  assert.doesNotMatch(safe, /Not tested|Hepatitis B\s|Document index/);
  assert.doesNotMatch(safe, /Mother\s|Father's work|Brothers and sisters/);
  assert.match(safe, /clinical minimum only/);
  assert(safe.includes(CHILD.name) && safe.includes(child.reg_no));
  await shot("complete-file-donor-safe");
  console.log(
    "PASS donor copy PDF omits screening results and the viral screening report, booking cancel reasons, B-Form, CNIC, phone, street address and income; paper stays white in dark mode",
  );
  // The date range filters the history.
  await dialog.getByRole("checkbox", { name: /^Donor copy/ }).click();
  await dialog.locator('.paper.doc[data-copy="full"]').waitFor();
  // A start date after every record empties the history but keeps current details.
  const [y, m, d] = karachiDay(-2).split("-");
  await dialog
    .getByRole("textbox", { name: "Records from" })
    .fill(`${d}/${m}/${y}`);
  await page.keyboard.press("Tab");
  await dialog.getByText("No lab reports in this period.").waitFor();
  await dialog.getByText(CHILD.name).first().waitFor();
  await close(dialog);

  // Owner decision D8: the reminder line comes from Clinic settings.
  const reminder = "Bring this slip and the B-Form to every visit.";
  await call("PUT", "/clinic-settings", {
    settings: { weekly_off: "sunday", slip_reminder: reminder },
    reason: "Print check",
  });
  dialog = await printMenu("Registration slip");
  await dialog.getByText(reminder).waitFor();
  await dialog.getByText("Authorised signature and stamp").waitFor();
  await dialog.getByText("Parent or guardian signature").waitFor();
  assert.equal(
    await dialog.locator(".slip-reg").innerText(),
    child.reg_no,
    "large registration number",
  );
  const slip = await printTo(
    "registration-slip.pdf",
    [1, 1],
    stem(CHILD.name, child.reg_no, "Registration Slip", today),
  );
  assert(slip.includes("35202-9876543-1"), "formatted CNIC on the slip");
  assert.match(slip, /Support from the centre/);
  assert(slip.includes(reminder), "reminder line on the slip");
  await shot("registration-slip");
  await close(dialog);
  await call("PUT", "/clinic-settings", {
    settings: { weekly_off: "sunday", slip_reminder: "" },
    reason: "Back to the synthetic default",
  });

  dialog = await printMenu("Transfusion log");
  const log = await printTo(
    "transfusion-log.pdf",
    [1, 3],
    stem(CHILD.name, child.reg_no, "Transfusion Log", today),
  );
  assert.match(log, /8 transfusions recorded/);
  assert.match(log, new RegExp(`Booking for ${words(later)} cancelled`));
  await shot("transfusion-log");
  await close(dialog);

  // Donation receipt and annual statement.
  const donor = await call("POST", "/financial-donors", {
    name: "Synthetic Print Donor",
    phone: "03001112233",
    email: "donor@example.org",
    city: "Mirpur",
    country: "Pakistan",
    kind: "one_time",
    pledge_paisa: 0,
    pledge_start: null,
    pledge_end: null,
    district_id: null,
    tehsil_id: null,
    village_id: null,
  });
  const cash = (await call("GET", "/payment-accounts")).find(
    (a) => a.kind === "cash_in_hand",
  );
  const bank = await call("POST", "/accounts", {
    kind: "bank",
    name: "Synthetic Print Bank",
  });
  const gift = await call("POST", "/donations", {
    donor_id: donor.id,
    received_on: today,
    amount_paisa: 12000000,
    fund: "zakat",
    method: "bank_transfer",
    account_id: bank.id,
    reference: "TRX-PRINT-1",
    notes: null,
  });
  await navTo(page, "Donors");
  await page.getByRole("row", { name: "Open Synthetic Print Donor" }).click();
  await page.getByRole("heading", { name: "Synthetic Print Donor" }).waitFor();
  await page
    .getByRole("button", { name: "More for receipt " + gift.receipt_no.trim() })
    .click();
  await page.getByRole("menuitem", { name: "Print receipt" }).click();
  dialog = page.getByRole("dialog", { name: /^Receipt .* preview$/ });
  await dialog.locator(".paper.doc").waitFor();
  const receipt = await printTo(
    "donation-receipt.pdf",
    [1, 1],
    stem(
      "Synthetic Print Donor",
      gift.receipt_no.trim(),
      "Donation Receipt",
      today,
    ),
  );
  for (const v of [
    "Rupees one lakh twenty thousand only",
    "Bank transfer",
    "Zakat",
    "0300 1112233",
    "Authorised signature and stamp",
  ])
    assert(receipt.includes(v), "receipt shows " + v);
  await shot("donation-receipt");
  await close(dialog);
  await page.getByRole("button", { name: "Annual statement" }).click();
  dialog = page.getByRole("dialog", { name: /^Annual statement .* preview$/ });
  await dialog.locator(".paper.doc").waitFor();
  const statement = await printTo(
    "annual-statement.pdf",
    [1, 2],
    stem("Synthetic Print Donor", "Annual Statement", today.slice(0, 4)),
  );
  assert.match(statement, /Total donations: PKR 120,000/);
  assert.match(statement, /In kind: PKR 0/);
  assert.doesNotMatch(statement, /\|/);
  await shot("annual-statement");
  await close(dialog);

  // Cash book voucher (money spent).
  const category = (await call("GET", "/expense-categories")).find(
    (c) => !/salar/i.test(c.name),
  );
  const voucher = await call("POST", "/vouchers", {
    posted_on: today,
    amount_paisa: 450050,
    fund: "general",
    payee: "Synthetic Print Supplier",
    notes: "Printer toner",
    account_id: cash.id,
    category_id: category.id,
    media_ids: [],
  });
  await navTo(page, "Cash book");
  await page
    .locator("main tbody tr")
    .filter({ hasText: "Synthetic Print Supplier" })
    .getByRole("button", { name: /^More for receipt / })
    .click();
  await page.getByRole("menuitem", { name: "Print receipt" }).click();
  dialog = page.getByRole("dialog", { name: /^Receipt .* preview$/ });
  await dialog.locator(".paper.doc").waitFor();
  const v = await printTo(
    "cash-book-voucher.pdf",
    [1, 1],
    stem("Payment voucher", voucher.voucher_no.trim(), today),
  );
  assert.match(v, /Rupees four thousand five hundred and fifty paisa only/);
  for (const s of ["Prepared by", "Approved by", "Received by"])
    assert(v.includes(s), "voucher signature " + s);
  await shot("cash-book-voucher");
  await close(dialog);

  // Payroll sheet and salary slip of this month's run (the UI checks seed one).
  const month = today.slice(0, 7);
  if (
    !(await call("GET", "/payroll-runs?limit=100")).some(
      (r) => r.month === month,
    )
  ) {
    await call("POST", "/staff", {
      name: "Synthetic Staff Member With An Exceptionally Long Name For Slips",
      cnic: "1234500000000",
      phone: "03000000100",
      address: "Synthetic address",
      designation: "Senior Thalassemia Counsellor and Programme Coordinator",
      joined_on: "2024-01-01",
      status: "active",
      base_paisa: 6000000,
      media_ids: [],
    });
    await call("POST", "/payroll-runs", { month, account_id: cash.id });
  }
  await navTo(page, "Salaries");
  await page.getByRole("button", { name: "Print salary sheet" }).click();
  dialog = page.getByRole("dialog", { name: /^Salary sheet for .* preview$/ });
  await dialog.locator(".paper.doc").waitFor();
  const sheet = await printTo(
    "payroll-sheet.pdf",
    [1, 3],
    stem("Payroll Sheet", month),
  );
  assert.match(
    sheet,
    /Names and staff codes are as they are in staff records today\./,
  );
  assert.match(sheet, /Total/);
  await shot("payroll-sheet");
  await close(dialog);
  await page
    .getByRole("button", { name: /^More for Synthetic Staff Member With An/ })
    .click();
  await page.getByRole("menuitem", { name: "Salary slip" }).click();
  dialog = page.getByRole("dialog", { name: /^Salary slip for .* preview$/ });
  await dialog.locator(".paper.doc").waitFor();
  const salary = await printTo("salary-slip.pdf", [1, 1], await page.title());
  assert.match(await page.title(), new RegExp(`_Salary_Slip_${month}$`));
  for (const s of [
    "Earnings",
    "Deductions",
    "Net pay",
    "Paid from",
    "Employee signature",
  ])
    assert(salary.includes(s), "salary slip shows " + s);
  assert.match(
    salary,
    /Names and staff codes are as they are in staff records today\./,
  );
  await shot("salary-slip");
  await close(dialog);

  // Weekly blood sheet and a dashboard report, each with a Total row.
  await navTo(page, "Blood demand");
  await page.getByRole("button", { name: "Weekly sheet", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Weekly sheet preview" });
  await dialog.locator(".paper.doc").waitFor();
  await dialog.locator("tfoot").getByText("Total").waitFor();
  const weekly = await printTo(
    "weekly-blood-sheet.pdf",
    [1, 1],
    stem("Weekly Blood Sheet", today),
  );
  for (const h of ["Bags needed", "Not yet arranged", "Ready donors", "Total"])
    assert(weekly.includes(h), "weekly sheet shows " + h);
  await shot("weekly-blood-sheet");
  await close(dialog);
  await navTo(page, "Reports");
  const reports = page.locator("select[name=report]");
  await reports.selectOption("blood-groups");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "A4 report", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "A4 report preview" });
  await dialog.locator(".paper.doc").waitFor();
  await dialog.locator("tfoot").getByText("Total").waitFor();
  await printTo(
    "report-blood-groups.pdf",
    [1, 2],
    stem("Children by Blood Group", today),
  );
  await shot("report-blood-groups");
  await close(dialog);

  console.log(
    "PASS M7 print templates to A4 PDF with page numbers, print date and file names: " +
      Object.entries(results)
        .map(([k, n]) => k + " " + n + "p")
        .join(", "),
  );
  if (kept) console.log("M7 evidence in " + out);
}
