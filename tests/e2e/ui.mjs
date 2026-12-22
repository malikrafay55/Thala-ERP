import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WIDE = { width: 1280, height: 800 };
const NARROW = { width: 390, height: 844 };
const WORKSPACES = [
  "Patient Care",
  "Blood Bank & Alerts",
  "NGO Finance & HR",
  "Administration",
];
const LONG_TOKEN =
  "Sector-G-11/3-Extended-Block-Without-Any-Spaces-1234567890-ABCDEFGHIJ";

/** Pages in a PDF written by Chromium (one /Type /Page object per page). */
const pageCount = (pdf) =>
  (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

/**
 * Keyboard-only use, dialogs, focus, narrow and desktop layouts, empty and
 * error states, restricted controls and synthetic A4 output with long fields.
 * Set UI_EVIDENCE_DIR to keep the screenshots and PDFs.
 */
export async function exerciseUi({ page, browser, button, credentials }) {
  const kept = process.env.UI_EVIDENCE_DIR;
  const out = kept ?? (await mkdtemp(join(tmpdir(), "thalas-ui-")));
  await mkdir(out, { recursive: true });
  try {
    await run({ page, browser, button, credentials, out });
  } finally {
    if (!kept) await rm(out, { recursive: true, force: true });
  }
}

async function run({ page, browser, button, credentials, out }) {
  let bearer = "";
  page.on("request", (r) => {
    const value = r.headers().authorization;
    if (value) bearer = value;
  });
  const base = await page.evaluate(() => window.__CLINIC__.url);
  const api = async (method, path, data) => {
    const r = await page.request.fetch(base + path, {
      method,
      headers: {
        authorization: bearer,
        "idempotency-key": crypto.randomUUID(),
        origin: "http://localhost:5173",
      },
      data,
    });
    const body = await r.json();
    assert(r.ok(), method + " " + path + " " + JSON.stringify(body));
    return body.data;
  };
  const nav = (name) =>
    page.locator("aside").getByRole("button", { name, exact: true }).click();
  const openNav = async () => {
    if ((page.viewportSize()?.width ?? 1280) < 800)
      await page.getByRole("button", { name: "Open navigation" }).click();
  };
  const closeNav = async () => {
    await page.keyboard.press("Escape");
    assert.match(await focused(), /^Open navigation$/, "menu returns focus");
  };
  const go = async (name) => {
    await openNav();
    await nav(name);
  };
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return "(body)";
      return (el.getAttribute("aria-label") ?? el.textContent ?? "")
        .trim()
        .slice(0, 120);
    });
  // Presses Tab until the focused element matches, like a keyboard user.
  const tabTo = async (match, limit = 80) => {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      if (match.test(await focused())) return;
    }
    throw Error("Keyboard focus never reached " + match);
  };
  // Empty when the page fits; otherwise names the widest element.
  const overflow = () =>
    page.evaluate(() => {
      if (document.documentElement.scrollWidth <= window.innerWidth + 1)
        return "";
      const clipped = (el) => {
        for (
          let p = el.parentElement;
          p && p !== document.body;
          p = p.parentElement
        )
          if (getComputedStyle(p).overflowX !== "visible") return true;
        return false;
      };
      const wide = Array.from(document.querySelectorAll("body *")).filter(
        (el) =>
          el.getBoundingClientRect().right > window.innerWidth + 1 &&
          !clipped(el),
      );
      const box = (q) =>
        q +
        "=" +
        Math.round(
          document.querySelector(q)?.getBoundingClientRect().width ?? -1,
        );
      let deepest = document.body,
        path = "";
      for (;;) {
        const next = Array.from(deepest.children).find(
          (c) => c.scrollWidth > window.innerWidth + 1,
        );
        if (!next) break;
        deepest = next;
        path +=
          " > " +
          next.tagName +
          "." +
          String(next.getAttribute("class") ?? "").slice(0, 30) +
          "(" +
          next.scrollWidth +
          "/" +
          getComputedStyle(next).overflowX +
          ")";
      }
      const absolute = Array.from(document.querySelectorAll("body *"))
        .filter(
          (el) =>
            getComputedStyle(el).position === "absolute" &&
            el.getBoundingClientRect().right > window.innerWidth + 1,
        )
        .map(
          (el) =>
            el.tagName +
            "." +
            String(el.getAttribute("class") ?? "") +
            "@" +
            Math.round(el.getBoundingClientRect().left) +
            "-" +
            Math.round(el.getBoundingClientRect().right) +
            " in " +
            String(el.parentElement?.getAttribute("class") ?? ""),
        )
        .join("; ");
      return (
        absolute +
        path +
        " | " +
        document.documentElement.scrollWidth +
        " " +
        [".table-wrap", "main", ".workspace", ".shell", "body"]
          .map(box)
          .join(",") +
        " " +
        wide
          .slice(0, 6)
          .map(
            (el) =>
              el.tagName +
              "." +
              String(el.getAttribute("class") ?? "") +
              "@" +
              Math.round(el.getBoundingClientRect().right),
          )
          .join(" > ")
      );
    });

  // Any screen load carries the session token the seeding calls reuse.
  await page
    .locator("aside")
    .getByRole("button", { name: "Dashboard", exact: true })
    .click();
  await page.waitForLoadState("networkidle");
  assert(bearer, "session token seen");
  // Synthetic data with long fields, through the same API the screens use.
  const tehsil = (await api("GET", "/tehsils?limit=100")).find(
    (t) => t.name === "Kotli",
  );
  const village = await api("POST", "/villages", {
    name: "UI Village",
    tehsil_id: tehsil.id,
  });
  const longNotes = (
    "Synthetic clinical note describing chelation, transfusion intervals and follow-up advice. " +
    LONG_TOKEN +
    " "
  ).repeat(6);
  const child = await api("POST", "/patients", {
    patient: {
      full_name:
        "Muhammad Abdul Rehman Qureshi Siddiqui Synthetic Very Long Example Name",
      dob: "2016-03-14",
      gender: "male",
      blood_group: "B+",
      b_form: "12345-1234567-1",
      village_id: village.id,
      address:
        "House 1234, Street 56, Mohallah Synthetic Gardens near the old bazaar, " +
        LONG_TOKEN,
      phone: "03001234567",
      secondary_phone: "03007654321",
      lifecycle_status: "active",
      status_date: "2024-01-01",
      status_note: null,
      diagnosis:
        "Beta thalassemia major with synthetic secondary iron overload description",
      diagnosed_on: "2017-01-01",
      diagnosis_center: "Synthetic Regional Thalassemia Centre and Blood Bank",
      previous_treatments: longNotes,
      allergies: "Synthetic allergy to penicillin and sulfonamide antibiotics",
      hep_b: "negative",
      hep_c: "negative",
      hiv: "negative",
      splenectomy: "no",
      clinical_notes: longNotes,
      extra_data: null,
    },
    family: {
      father_name: "محمد عبدالرحمن Synthetic Father With A Long Name",
      father_cnic: "12345-1234567-1",
      father_alive: true,
      occupation: "Synthetic labourer",
      work_details: longNotes.slice(0, 300),
      mother_name: "Synthetic Mother Long Name",
      mother_occupation: null,
      income_paisa: 1500000,
      members: 7,
      earners: 1,
      affected_children: 2,
      housing: "rented",
      tier: "partial",
      verification_notes: longNotes.slice(0, 400),
    },
    support: {
      effective_on: "2024-01-01",
      reason: "Initial",
      free_medicines: true,
      free_lab_tests: true,
      blood_transfusion_support: true,
      financial_assistance: false,
      monthly_stipend_pkr: null,
      notes: null,
    },
    confirm_duplicate: false,
    media_ids: [],
  });
  const start = Date.parse("2023-01-02");
  for (let i = 0; i < 46; i++)
    await api("POST", "/transfusions", {
      patient_id: child.id,
      due_on: null,
      performed_on: new Date(start + i * 14 * 86400000)
        .toISOString()
        .slice(0, 10),
      facility: "Synthetic District Headquarters Hospital Thalassemia Ward",
      pre_hb: 7.2,
      transfused_group: "B+",
      quantity: 1,
      unit: "units",
      actual_donor_id: null,
      reaction: i % 5 ? "none" : "mild",
      reaction_notes: i % 5 ? null : longNotes.slice(0, 160),
      mismatch_reason: null,
      next_due_on: null,
      media_ids: [],
    });
  const month = new Date(Date.now() + 18000000).toISOString().slice(0, 7);
  for (let i = 0; i < 34; i++)
    await api("POST", "/staff", {
      name:
        i === 0
          ? "Synthetic Staff Member With An Exceptionally Long Name For Slips"
          : "Synthetic Staff " + (i + 1),
      cnic: String(1234500000000 + i),
      phone: "03000000" + String(100 + i),
      address: "Synthetic address " + LONG_TOKEN,
      designation:
        i === 0
          ? "Senior Thalassemia Counsellor and Programme Coordinator"
          : "Assistant",
      joined_on: "2024-01-01",
      status: "active",
      base_paisa: 6000000 + i * 12345,
      media_ids: [],
    });
  const cash = (await api("GET", "/payment-accounts"))[0];
  await api("POST", "/payroll-runs", { month, account_id: cash.id });
  const name = /Muhammad Abdul Rehman/;

  for (const viewport of [WIDE, NARROW]) {
    await page.setViewportSize(viewport);
    const tag = viewport.width + "px";
    // Four workspaces; every screen fits the width; search and backup status
    // stay pinned at the top after scrolling.
    await openNav();
    if (viewport === NARROW)
      assert.match(await focused(), /^Patients$/, "menu takes focus");
    const headings = await page
      .locator("aside nav h2")
      .evaluateAll((xs) => xs.map((x) => x.textContent.trim()));
    assert.deepEqual(headings, WORKSPACES, tag);
    const screens = await page
      .locator("aside nav button")
      .evaluateAll((xs) => xs.map((x) => x.getAttribute("aria-label")));
    if (viewport === NARROW) await closeNav();
    for (const screen of screens) {
      await go(screen);
      await page.locator("main h1, main h2").first().waitFor();
      await page.waitForLoadState("networkidle");
      // Measure once, after fonts have loaded and two frames have been laid out.
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      });
      assert.equal(await overflow(), "", screen + " fits " + tag);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const search = await page.getByLabel("Search patients").boundingBox();
      assert(search && search.y >= 0 && search.y < 120, screen + " search");
      const backups = await page.locator(".backups").boundingBox();
      assert(backups && backups.y < 200, screen + " backup status " + tag);
      if (/Patients|Dashboard|Cash Book|Payroll/.test(screen))
        await page.screenshot({
          path: join(out, tag + "-" + screen.replace(/\W+/g, "-") + ".png"),
        });
    }
    console.log(
      "PASS " +
        tag +
        ": four workspaces, " +
        screens.length +
        " screens without horizontal overflow, search and backup status pinned",
    );

    // Keyboard only: search, open the child, open and leave a dialog.
    await go("Patients");
    await page.locator("main h1").waitFor();
    await page.evaluate(() => document.activeElement?.blur());
    await tabTo(/^Search patients$/);
    await page.keyboard.type("Muhammad Abdul");
    await page.locator(".search button").first().waitFor();
    await page.keyboard.press("Tab");
    assert.match(await focused(), name);
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name }).waitFor();
    await tabTo(/^Transfusions$/);
    await page.keyboard.press("Enter");
    await tabTo(/^Schedule transfusion$/);
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", { name: /transfusion/i });
    await drawer.waitFor();
    assert(
      await drawer.evaluate((d) => d.contains(document.activeElement)),
      "focus moves into the dialog",
    );
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    assert.match(await focused(), /^Schedule transfusion$/, "focus returns");
    // A dirty dialog asks before Escape discards it.
    await page.keyboard.press("Enter");
    await drawer.waitFor();
    await drawer.locator("input:not([type=hidden])").first().fill("Synthetic");
    page.once("dialog", (d) => {
      assert.match(d.message(), /Discard unsaved changes/);
      d.dismiss();
    });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    assert(await drawer.isVisible(), "dismissed confirm keeps the dialog");
    page.once("dialog", (d) => d.accept());
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    assert.match(await focused(), /^Schedule transfusion$/);
    console.log(
      "PASS " +
        tag +
        ": keyboard-only search and profile, named dialog, focus in and back, Escape with dirty-form confirm",
    );

    // Print previews are named modal dialogs; Escape closes and returns focus.
    await tabTo(/^Overview$/, 120);
    await page.keyboard.press("Enter");
    await page.getByText("Print / Save PDF").click();
    const complete = page.getByRole("button", {
      name: "Complete file",
      exact: true,
    });
    await complete.focus();
    await page.keyboard.press("Enter");
    const preview = page.getByRole("dialog", { name: "Complete file preview" });
    await preview.waitFor();
    assert.match(await focused(), /^Back to profile$/);
    for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
    assert(
      await preview.evaluate((d) => d.contains(document.activeElement)),
      "focus stays in the preview",
    );
    await page.keyboard.press("Escape");
    await preview.waitFor({ state: "hidden" });
    assert.match(await focused(), /^Complete file$/);
    console.log(
      "PASS " +
        tag +
        ": print preview is a named modal, focus kept inside, Escape returns focus",
    );

    // Password dialog: name, Escape, focus back to its opener.
    await openNav();
    const opener = page
      .locator("aside")
      .getByRole("button", { name: "Password", exact: true });
    await opener.focus();
    await page.keyboard.press("Enter");
    const password = page.getByRole("dialog", { name: "Change password" });
    await password.waitFor();
    await page.keyboard.press("Escape");
    await password.waitFor({ state: "hidden" });
    if (viewport === WIDE) assert.match(await focused(), /^Password$/);
    else if (await page.locator("aside.open").count()) await closeNav();
    console.log(
      "PASS " + tag + ": password dialog named, Escape closes, focus returns",
    );
  }
  await page.setViewportSize(WIDE);

  // Dirty registration: leaving asks first; staying keeps the typed value.
  await go("Register Child");
  await page.locator("[name=full_name]").fill("Unsaved synthetic child");
  page.once("dialog", (d) => d.dismiss());
  await nav("Patients");
  assert.equal(
    await page.locator("[name=full_name]").inputValue(),
    "Unsaved synthetic child",
  );
  page.once("dialog", (d) => d.accept());
  await nav("Medicine Stock");
  await page
    .getByRole("heading", { name: /Medicine/ })
    .first()
    .waitFor();
  await go("Register Child");
  await page.getByText(/Unsaved registration draft restored/).waitFor();
  await page.getByRole("button", { name: "Discard draft" }).click();
  console.log(
    "PASS dirty registration: leaving asks first, staying keeps the value, draft restored",
  );

  // Attachment removal by keyboard keeps focus in the attachment list.
  await page
    .locator("input[type=file]")
    .nth(1)
    .setInputFiles({
      name: "synthetic-bform.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 synthetic"),
    });
  const remove = page.getByRole("button", {
    name: "Remove B-Form / CRC scan synthetic-bform.pdf",
  });
  await remove.focus();
  await page.keyboard.press("Enter");
  await remove.waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.matches(
        'fieldset.attachments input[type=file][data-purpose="b_form"]',
      ),
    ),
    true,
    "focus returns to the B-Form upload control",
  );
  page.once("dialog", (d) => d.accept());
  await nav("Patients");
  console.log(
    "PASS attachment removed by keyboard with a named button; focus kept",
  );

  // Empty and error states are written out; an unknown alert bucket and a
  // screen that fails to draw do not blank the application.
  await page.getByLabel("Search patients").fill("zz-no-such-child");
  await page
    .getByRole("status")
    .getByText("No patient records found", { exact: true })
    .waitFor();
  await page.getByLabel("Search patients").fill("");
  await page.getByLabel("Filter patient list").fill("zz-no-such-child");
  await page.getByText("No matching children", { exact: true }).waitFor();
  await page.getByLabel("Filter patient list").fill("");
  await page.route("**/api/v1/medicines?**", (r) =>
    r.fulfill({
      status: 500,
      json: { error: { code: "INTERNAL", message: "x", request_id: "r" } },
    }),
  );
  await go("Medicine Stock");
  await page.getByRole("alert").first().waitFor();
  await page.unroute("**/api/v1/medicines?**");
  await page.route("**/api/v1/alerts?**", async (r) => {
    const body = await (await r.fetch()).json();
    body.data.push({
      ...(body.data[0] ?? {
        source: { kind: "stock", id: "synthetic" },
        medicine_id: null,
        due_on: null,
        patient_id: null,
        updated_at: "2025-01-01T00:00:00Z",
        contacts: [],
        summary: "Synthetic",
      }),
      source: { kind: "stock", id: "future-bucket" },
      bucket: "future_bucket",
      summary: "Synthetic uncategorized alert",
      patient_id: null,
    });
    await r.fulfill({ json: body });
  });
  await go("Alerts & Reminders");
  await page
    .getByRole("heading", { name: /Alerts/ })
    .first()
    .waitFor();
  await page
    .getByText("Synthetic uncategorized alert", { exact: true })
    .waitFor();
  await page.unroute("**/api/v1/alerts?**");
  assert.equal(
    await page.getByText("This screen could not be displayed").count(),
    0,
  );
  await page.route("**/api/v1/dashboard?**", async (r) => {
    const body = await (await r.fetch()).json();
    body.data.demand = { broken: true };
    await r.fulfill({ json: body });
  });
  await go("Dashboard");
  await page.getByText("This screen could not be displayed").waitFor();
  await page.unroute("**/api/v1/dashboard?**");
  assert(await page.getByLabel("Search patients").isVisible());
  await page.getByRole("button", { name: "Try this screen again" }).click();
  await page.getByText("30-Day Blood Demand").waitFor();
  console.log(
    "PASS empty search and failed list show text; unknown alert bucket renders; a failing screen is contained and recovers",
  );

  // Visible status text after an action.
  const reports = page.locator("select[name=report]");
  await reports.selectOption("stock");
  await page.getByRole("button", { name: "Download CSV" }).click();
  await page
    .getByRole("status")
    .getByText(/^Saved /)
    .waitFor();
  console.log("PASS visible status text after a dashboard CSV save");

  // A4: print media, PDF pages, repeated headers, signatures, long fields.
  await page.emulateMedia({ media: "screen" });
  const printTo = async (file, minPages) => {
    await page.emulateMedia({ media: "print" });
    const overflow = await page.evaluate(() => {
      const paper = document.querySelector(".paper");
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
    await page.pdf({
      path: join(out, file),
      format: "A4",
      preferCSSPageSize: true,
      printBackground: true,
    });
    await page.emulateMedia({ media: "screen" });
    const pages = pageCount(await readFile(join(out, file)));
    assert.deepEqual(overflow, [], file + " clipped or overflowing");
    assert(pages >= minPages, file + " pages " + pages);
    return pages;
  };
  await page.getByLabel("Search patients").fill("Muhammad Abdul");
  await page.locator(".search button").first().click();
  await page.getByRole("heading", { name }).waitFor();
  await page.getByText("Print / Save PDF").click();
  const pdfs = {};
  for (const [label, file, min] of [
    ["Registration slip", "registration-slip.pdf", 1],
    ["Complete file", "complete-file.pdf", 2],
    ["Transfusion log", "transfusion-log.pdf", 2],
  ]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: label + " preview" });
    await dialog.waitFor();
    if (label === "Registration slip")
      await dialog.getByText(/Authorized signature/).waitFor();
    pdfs[file] = await printTo(file, min);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }
  await go("Payroll");
  await page.getByRole("button", { name: "A4 salary sheet" }).click();
  let dialog = page.getByRole("dialog", { name: "A4 salary sheet preview" });
  await dialog.waitFor();
  pdfs["payroll-sheet.pdf"] = await printTo("payroll-sheet.pdf", 2);
  await page.keyboard.press("Escape");
  await page
    .locator("tbody tr")
    .filter({ hasText: "Exceptionally Long Name" })
    .getByRole("button", { name: "Salary slip" })
    .click();
  dialog = page.getByRole("dialog", { name: "Salary slip preview" });
  await dialog.waitFor();
  await dialog.getByText("Employee Signature").waitFor();
  assert.match(
    await dialog.locator("h2").first().innerText(),
    /^Salary slip, \d{4}-\d\d \(draft\), PKR — current staff details, Senior Thalassemia Counsellor and Programme Coordinator, CNIC 12345-0000000-0$/,
  );
  pdfs["salary-slip.pdf"] = await printTo("salary-slip.pdf", 1);
  await page.keyboard.press("Escape");
  console.log(
    "PASS A4 print output without clipping: " +
      Object.entries(pdfs)
        .map(([k, v]) => k + " " + v + "p")
        .join(", "),
  );

  // Restricted controls on a narrow screen: a manager with view-only stock
  // and no patient access sees no patient screens, no write buttons and no
  // CSV import.
  const user = await api("POST", "/users", {
    username: "ui-viewer",
    password: "example-only-222",
    role: "manager",
  });
  const me = await api("GET", "/auth/me");
  const grants = Object.fromEntries(
    Object.keys(me.permissions).map((k) => [k, "none"]),
  );
  grants.medicines = "view";
  const put = await page.request.fetch(
    base + "/users/" + user.id + "/permissions",
    {
      method: "PUT",
      headers: {
        authorization: bearer,
        "if-match": user.updated_at,
        origin: "http://localhost:5173",
      },
      data: grants,
    },
  );
  assert(put.ok(), "grant " + put.status() + " " + (await put.text()));
  const context = await browser.newContext({ viewport: NARROW });
  const viewer = await context.newPage();
  viewer.setDefaultTimeout(10000);
  await viewer.addInitScript(
    (config) => (window.__CLINIC__ = config),
    await page.evaluate(() => window.__CLINIC__),
  );
  await viewer.goto("http://localhost:5173");
  await viewer.locator('[name="username"]').fill("ui-viewer");
  await viewer.locator('[name="password"]').fill("example-only-222");
  await viewer.getByRole("button", { name: "Sign in", exact: true }).click();
  await viewer
    .getByRole("heading", { name: /Medicine/ })
    .first()
    .waitFor();
  await viewer.getByRole("button", { name: "Open navigation" }).click();
  const visible = await viewer
    .locator("aside nav button")
    .evaluateAll((xs) => xs.map((x) => x.getAttribute("aria-label")));
  assert.deepEqual(visible, ["Medicine Stock"]);
  await viewer.keyboard.press("Escape");
  assert(await viewer.getByLabel("Search patients").isDisabled());
  for (const label of [/^Add medicine/i, /^Receive stock/i, /^Issue/i])
    assert.equal(await viewer.getByRole("button", { name: label }).count(), 0);
  await viewer.locator(".csv-desk summary").click();
  await viewer.locator(".csv-desk select").waitFor();
  assert.deepEqual(
    await viewer
      .locator(".csv-desk select option")
      .evaluateAll((xs) => xs.map((x) => x.value)),
    ["medicines", "stock-batches", "issues"],
  );
  assert.equal(await viewer.locator(".csv-desk input[type=file]").count(), 0);
  assert(
    await viewer.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  );
  await viewer.screenshot({ path: join(out, "390px-restricted.png") });
  await context.close();
  console.log(
    "PASS restricted view-only manager at 390 px: one screen, search disabled, no write buttons, export-only CSV",
  );
  if (process.env.UI_EVIDENCE_DIR) console.log("UI evidence in " + out);
}
