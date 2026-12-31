import { ORIGIN } from "./origin.mjs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GROUPS,
  answerConfirm,
  SCREENS,
  listScreens,
  navTo,
  openNav,
  openPatient,
  searchPatient,
  sidebar,
  userMenu,
} from "./nav.mjs";
import { exerciseM3b } from "./m3b.mjs";
import { exercisePatients } from "./patients.mjs";
import { exerciseSettings } from "./m6.mjs";

const WIDE = { width: 1366, height: 768 };
const NARROW = { width: 390, height: 844 };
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
        origin: ORIGIN,
      },
      data,
    });
    const body = await r.json();
    assert(r.ok(), method + " " + path + " " + JSON.stringify(body));
    return body.data;
  };
  const nav = (name) => navTo(page, name);
  const closeNav = async () => {
    await page.keyboard.press("Escape");
    await sidebar(page).waitFor({ state: "hidden" });
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("aria-label") ===
        "Open navigation",
    );
    assert.match(await focused(), /^Open navigation$/, "menu returns focus");
  };
  const go = nav;
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return "(body)";
      return (el.getAttribute("aria-label") ?? el.textContent ?? "")
        .trim()
        .slice(0, 120);
    });
  // Waits for focus to land on an element whose name matches: a dialog hands focus back in a
  // task after it closes, so the check after a close must wait, not read at once.
  const focusOn = async (re, what) => {
    await page
      .waitForFunction(
        (src) => {
          const el = document.activeElement;
          const name =
            !el || el === document.body
              ? "(body)"
              : (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
          return new RegExp(src).test(name.slice(0, 120));
        },
        re.source,
        { timeout: 2000 },
      )
      .catch(() => {});
    assert.match(await focused(), re, what);
  };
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
  await go("Reports");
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
      father_name:
        "Ù…Ø­Ù…Ø¯ Ø¹Ø¨Ø¯Ø§Ù„Ø±Ø­Ù…Ù† Synthetic Father With A Long Name",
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

  await page.setViewportSize(WIDE);
  const appearance = async () => {
    await go("Clinic settings");
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Appearance" });
    await dialog.waitFor();
    return dialog;
  };
  let prefs = await appearance();
  const selectPref = (label, value) =>
    prefs.getByLabel(label, { exact: true }).selectOption({ label: value });
  assert.equal(
    await prefs.getByLabel("Font", { exact: true }).inputValue(),
    "Segoe UI",
  );
  await selectPref("Text size", "Large");
  await selectPref("Weight", "Bold");
  await selectPref("Font", "Google Sans Flex");
  await prefs.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await page.locator("main h1, main h2").first().waitFor();
  const style = await page.evaluate(async () => {
    await document.fonts.ready;
    const body = getComputedStyle(document.body);
    return [
      body.fontFamily.split(",")[0].replaceAll('"', ""),
      body.fontWeight,
      body.fontSize,
      [...document.fonts].some(
        (f) => f.family.includes("Google Sans Flex") && f.status === "loaded",
      ),
    ];
  });
  assert.deepEqual(style, ["Google Sans Flex", "700", "17px", true]);
  if (process.platform === "win32") {
    const client = await page.context().newCDPSession(page);
    await client.send("DOM.enable");
    await client.send("CSS.enable");
    // Chrome can return an empty platform-font list before the first layout.
    await page.evaluate(async () => {
      const node = document.createElement("span");
      node.lang = "ur";
      node.dir = "rtl";
      node.id = "urdu-sample";
      node.textContent = "\u0627\u0631\u062f\u0648";
      node.style.cssText = "position:fixed;top:12px;left:12px;z-index:9999";
      document.body.append(node);
      await document.fonts.ready;
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    });
    const sample = page.locator("#urdu-sample");
    await sample.waitFor({ state: "visible" });
    await sample.screenshot({ timeout: 5000 });
    const { root } = await client.send("DOM.getDocument");
    const { nodeId } = await client.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: "#urdu-sample",
    });
    const { fonts } = await client.send("CSS.getPlatformFontsForNode", {
      nodeId,
    });
    assert(
      fonts.some(
        (f) =>
          f.glyphCount > 0 &&
          !f.isCustomFont &&
          f.familyName &&
          !/LastResort/i.test(f.familyName),
      ),
      "Expected installed Urdu fallback after painting, got " +
        JSON.stringify(fonts),
    );
    console.log(
      "PASS Urdu fallback",
      fonts.map((f) => f.familyName).join(", "),
    );
    await sample.evaluate((node) => node.remove());
    await client.detach();
  }
  for (const screen of [
    "Today's list",
    "Patient list",
    "Register child",
    "Attendance",
    "Clinic settings",
  ]) {
    await go(screen);
    await page.locator("main h1,main h2").first().waitFor();
    await page.waitForLoadState("networkidle");
    assert.equal(await overflow(), "", screen + " large bold");
    const cut = await page
      .locator(
        "[data-nav-group]:visible span, [data-nav-screen]:visible, main label:visible, main button:visible",
      )
      .evaluateAll((els) =>
        els
          .filter(
            (e) =>
              e.clientWidth > 0 &&
              e.scrollWidth > e.clientWidth + 2 &&
              getComputedStyle(e).overflowX === "hidden" &&
              !e.classList.contains("truncate"),
          )
          .map((e) => e.tagName + ":" + e.className),
      );
    assert.deepEqual(cut, [], screen + " clipped controls");
    if (process.env.M2_SHOTS) {
      const dir = join(process.env.M2_SHOTS, "large-bold");
      await mkdir(dir, { recursive: true });
      await page.screenshot({ path: join(dir, screen + ".png") });
    }
  }
  prefs = await appearance();
  assert.equal(
    await prefs.getByLabel("Weight", { exact: true }).inputValue(),
    "Bold",
  );
  await selectPref("Weight", "Medium");
  await selectPref("Text size", "Small");
  assert.deepEqual(
    await page.evaluate(() => [
      getComputedStyle(document.body).fontWeight,
      getComputedStyle(document.body).fontSize,
    ]),
    ["500", "14px"],
  );
  await prefs.getByRole("button", { name: "Use defaults" }).click();
  await prefs.getByRole("button", { name: "Done" }).click();
  await prefs.waitFor({ state: "hidden" });
  console.log(
    "PASS saved appearance, offline variable font, large bold tables, sidebar and forms at 1366x768",
  );

  for (const viewport of [WIDE, NARROW]) {
    await page.setViewportSize(viewport);
    const tag = viewport.width + "px";
    // Seven destinations; every screen fits the width; the header with search,
    // alerts and backup status stays pinned at the top after scrolling.
    if (viewport === NARROW) {
      await openNav(page);
      assert.match(await focused(), /^Home$/, "menu takes focus");
      await closeNav();
    }
    const { groups, screens } = await listScreens(page);
    assert.deepEqual(groups, GROUPS, tag);
    assert(screens.length >= 19, tag + " screens " + screens.length);
    // Every screen title starts at the same left edge (one page container).
    const titleX = {};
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
      titleX[screen] = Math.round(
        (await page.locator("main h1").first().boundingBox())?.x ?? -1,
      );
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const search = await page
        .getByRole("button", { name: /^(Search patients|Go to a screen)/ })
        .boundingBox();
      assert(search && search.y >= 0 && search.y < 80, screen + " search");
      const backups = await page
        .getByRole("button", { name: /^Backup status/ })
        .boundingBox();
      assert(backups && backups.y < 80, screen + " backup status " + tag);
      if (/Home|Patient list|Reports|Cash book|Salaries/.test(screen))
        await page.screenshot({
          path: join(out, tag + "-" + screen.replace(/\W+/g, "-") + ".png"),
        });
    }
    const edges = [...new Set(Object.values(titleX))];
    assert.equal(
      edges.length,
      1,
      tag + " title left edges differ: " + JSON.stringify(titleX),
    );
    console.log(
      "PASS " +
        tag +
        ": seven destinations, " +
        screens.length +
        " screens without horizontal overflow, one title left edge, search and backup status pinned",
    );

    // Keyboard only: Ctrl+K search, open the child, open and leave a dialog.
    await go("Patients");
    await page.locator("main h1").waitFor();
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search patients" }).waitFor();
    await page.keyboard.type("Muhammad Abdul");
    const firstHit = page.getByRole("option").filter({ hasText: name }).first();
    await firstHit.waitFor();
    // The list marks its first option selected one render after the hits
    // arrive; wait for that before Enter (a slow machine shows the gap).
    await page
      .getByRole("option", { selected: true })
      .filter({ hasText: name })
      .first()
      .waitFor();
    assert.equal(await firstHit.getAttribute("aria-selected"), "true");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name }).waitFor();
    // Profile tabs take one Tab stop; the arrow keys move between them.
    await tabTo(/^Overview$/);
    await page.getByRole("tab", { name: "Overview", selected: true }).waitFor();
    await page.keyboard.press("ArrowRight");
    await page.getByRole("tab", { name: "Visits", selected: true }).waitFor();
    assert.match(await focused(), /^Visits$/);
    await tabTo(/^Schedule transfusion$/);
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", { name: /transfusion/i });
    await drawer.waitFor();
    assert(
      await drawer.evaluate((d) => d.contains(document.activeElement)),
      "focus moves into the dialog",
    );
    // Detached, not just hidden: an alertdialog above it marks the sheet aria-hidden, which the
    // role query already reads as hidden.
    const drawerGone = () =>
      page
        .getByRole("dialog", { name: /transfusion/i, includeHidden: true })
        .waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await drawerGone();
    await focusOn(/^Schedule transfusion$/, "focus returns");
    // A dirty dialog asks before Escape discards it.
    await page.keyboard.press("Enter");
    await drawer.waitFor();
    const facility = drawer.locator('input[name="facility"]');
    await facility.fill("Synthetic");
    const discard = page.getByRole("alertdialog", {
      name: "Discard unsaved changes?",
    });
    await page.keyboard.press("Escape");
    await discard.waitFor();
    assert.match(
      await focused(),
      /^Keep editing$/,
      "the safe answer has focus",
    );
    await page.keyboard.press("Escape");
    // No wait between Escape and typing: a deferred focus return loses the key.
    await page.keyboard.press("x");
    await discard.waitFor({ state: "hidden" });
    assert.equal(await facility.inputValue(), "Syntheticx");
    assert(
      await facility.evaluate((field) => field === document.activeElement),
    );
    assert(await drawer.isVisible(), "dismissed confirm keeps the dialog");
    assert(
      await drawer.evaluate((d) => d.contains(document.activeElement)),
      "focus is back in the form",
    );
    await page.keyboard.press("Escape");
    await discard.waitFor();
    await tabTo(/^Discard$/, 4);
    await page.keyboard.press("Enter");
    await drawerGone();
    await focusOn(/^Schedule transfusion$/, "Discard returns focus");
    console.log(
      "PASS " +
        tag +
        ": keyboard-only search and profile, named dialog, focus in and back, Escape with dirty-form confirm",
    );

    // Print previews are named modal dialogs; Escape closes and returns focus.
    // Reached by keyboard: More, then Print or save PDF, then Complete file.
    await tabTo(/^More$/, 120);
    await page.keyboard.press("Enter");
    await page.getByRole("menu").waitFor();
    const arrowTo = async (re) => {
      // Radix schedules roving focus. Wait for the current menu to receive
      // focus and for each move to finish before sending another arrow.
      const target = page.getByRole("menuitem", { name: re });
      const menu = page.getByRole("menu").filter({ has: target }).last();
      await menu.locator('[role^="menuitem"]:focus').waitFor();
      for (let i = 0; i < 12 && !re.test(await focused()); i++) {
        const before = await page.evaluateHandle(() => document.activeElement);
        await page.keyboard.press("ArrowDown");
        await page.waitForFunction(
          (old) => document.activeElement !== old,
          before,
        );
        await before.dispose();
      }
      assert.match(await focused(), re);
    };
    await arrowTo(/^Print or save PDF$/);
    await page.keyboard.press("ArrowRight");
    await page.getByRole("menuitem", { name: "Complete file" }).waitFor();
    await arrowTo(/^Complete file$/);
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
    await page
      .getByRole("button", { name: "More", exact: true })
      .and(page.locator(":focus"))
      .waitFor();
    assert.match(await focused(), /^More$/);
    console.log(
      "PASS " +
        tag +
        ": print preview is a named modal, focus kept inside, Escape returns focus",
    );

    // Password dialog from the account menu by keyboard: name, Escape, focus
    // back to the menu button.
    await openNav(page);
    // Keep the pointer away from where the menu opens, as a keyboard user would.
    await page.mouse.move(viewport.width - 5, viewport.height - 5);
    await page.getByRole("button", { name: /^Account menu/ }).focus();
    await page.keyboard.press("Enter");
    await page
      .getByRole("menuitem", { name: "Change password", exact: true })
      .waitFor();
    for (let i = 0; i < 8; i++) {
      if (/^Change password$/.test(await focused())) break;
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(60);
    }
    assert.match(await focused(), /^Change password$/);
    await page.keyboard.press("Enter");
    const password = page.getByRole("dialog", { name: "Change password" });
    await password.waitFor();
    await page.keyboard.press("Escape");
    await password.waitFor({ state: "hidden" });
    if (viewport === WIDE) assert.match(await focused(), /^Account menu/);
    console.log(
      "PASS " + tag + ": password dialog named, Escape closes, focus returns",
    );
  }
  await page.setViewportSize(WIDE);

  // Dirty registration: leaving asks first; staying keeps the typed value.
  await go("Register child");
  await page.locator("[name=full_name]").fill("Unsaved synthetic child");
  await nav("Patients");
  await answerConfirm(page, "Stay", "Leave registration?");
  assert.equal(
    await page.locator("[name=full_name]").inputValue(),
    "Unsaved synthetic child",
  );
  await nav("Stock");
  await answerConfirm(page, "Leave", "Leave registration?");
  await page
    .getByRole("heading", { name: /Medicine/ })
    .first()
    .waitFor();
  await go("Register child");
  await page.getByText(/Unsaved registration draft restored/).waitFor();
  await page.getByRole("button", { name: "Discard draft" }).click();
  console.log(
    "PASS dirty registration: leaving asks first, staying keeps the value, draft restored",
  );

  // Attachment removal by keyboard keeps focus in the papers drop on the
  // Medical step: the next file's Remove, or Choose files when none is left.
  await page
    .getByRole("navigation", { name: "Registration steps" })
    .getByRole("button", { name: /^3\. / })
    .click();
  const papers = page.getByLabel("Add scans or photos of the papers");
  await papers.setInputFiles({
    name: "synthetic-bform.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 synthetic"),
  });
  const remove = page.getByRole("button", {
    name: "Remove synthetic-bform.pdf",
  });
  await remove.focus();
  await page.keyboard.press("Enter");
  await remove.waitFor({ state: "detached" });
  assert.match(
    await focused(),
    /^Choose files$/,
    "focus returns to the papers upload control",
  );
  await nav("Patients");
  await answerConfirm(page, "Leave", "Leave registration?");
  console.log(
    "PASS attachment removed by keyboard with a named button; focus kept",
  );

  // Empty and error states are written out; an unknown alert bucket and a
  // screen that fails to draw do not blank the application.
  await page.keyboard.press("Control+k");
  await page
    .getByRole("combobox", { name: "Search patients" })
    .fill("zz-no-such-child");
  await page
    .getByRole("dialog")
    .getByRole("status")
    .getByText("No patient records found", { exact: true })
    .waitFor();
  await page.getByText(/No child matches/).waitFor();
  await page.keyboard.press("Escape");
  await page.getByLabel("Filter patient list").fill("zz-no-such-child");
  await page
    .locator("main")
    .getByText(/^No child matches "zz-no-such-child"/)
    .waitFor();
  await page.getByLabel("Filter patient list").fill("");
  await page.route("**/api/v1/medicines?**", (r) =>
    r.fulfill({
      status: 500,
      json: { error: { code: "INTERNAL", message: "x", request_id: "r" } },
    }),
  );
  await go("Stock");
  await page.getByRole("alert").first().waitFor();
  await page.unroute("**/api/v1/medicines?**");
  // A local server that does not answer at all: worded for staff, not the
  // browser's "Failed to fetch".
  await page.route("**/api/v1/medicines?**", (r) => r.abort("failed"));
  await go("Patients");
  await go("Stock");
  await page
    .getByText(
      "Thalas could not reach its records on this computer. Try again. If it keeps happening, close and reopen Thalas.",
    )
    .first()
    .waitFor();
  assert.equal(await page.getByText("Failed to fetch").count(), 0);
  await page.unroute("**/api/v1/medicines?**");
  console.log("PASS an unreachable server shows the worded message");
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
  await go("Alerts and reminders");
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
  await page.route("**/api/v1/reports/**", async (r) => {
    const body = await (await r.fetch()).json();
    body.data.rows = { broken: true };
    await r.fulfill({ json: body });
  });
  await go("Reports");
  await page.getByText("This screen could not be displayed").waitFor();
  await page.unroute("**/api/v1/reports/**");
  assert(
    await page.getByRole("button", { name: /^Search patients/ }).isVisible(),
  );
  await page.getByRole("button", { name: "Try this screen again" }).click();
  await page.locator("[data-report-tables] [data-report]").waitFor();
  console.log(
    "PASS empty search and failed list show text; unknown alert bucket renders; a failing screen is contained and recovers",
  );

  // Visible status text after an action.
  const reports = page.locator("select[name=report]");
  await reports.selectOption("stock");
  await page.getByRole("button", { name: "Download CSV" }).click();
  await page.getByText(/^Saved \S+\.csv$/).waitFor();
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
  await (await searchPatient(page, "Muhammad Abdul")).click();
  await page.getByRole("heading", { name }).waitFor();
  const pdfs = {};
  for (const [label, file, min] of [
    ["Registration slip", "registration-slip.pdf", 1],
    ["Complete file", "complete-file.pdf", 2],
    ["Transfusion log", "transfusion-log.pdf", 2],
  ]) {
    await page
      .locator("main")
      .getByRole("button", { name: "More", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Print or save PDF" }).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: label + " preview" });
    await dialog.waitFor();
    if (label === "Registration slip")
      await dialog.getByText(/Authorised signature/).waitFor();
    pdfs[file] = await printTo(file, min);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }
  await go("Salaries");
  await page.getByRole("button", { name: "Print salary sheet" }).click();
  let dialog = page.getByRole("dialog", {
    name: /^Salary sheet for .* preview$/,
  });
  await dialog.waitFor();
  pdfs["payroll-sheet.pdf"] = await printTo("payroll-sheet.pdf", 1);
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: /^More for Synthetic Staff Member With An/ })
    .click();
  await page.getByRole("menuitem", { name: "Salary slip" }).click();
  dialog = page.getByRole("dialog", { name: /^Salary slip for .* preview$/ });
  await dialog.waitFor();
  await dialog.getByText("Employee signature").waitFor();
  assert.match(
    await dialog.locator("h1").first().innerText(),
    /^Salary slip, [A-Z][a-z]+ \d{4}$/,
  );
  for (const fact of [
    "Senior Thalassemia Counsellor and Programme Coordinator",
    "12345-0000000-0",
    "Draft",
  ])
    await dialog.getByText(fact, { exact: true }).waitFor();
  pdfs["salary-slip.pdf"] = await printTo("salary-slip.pdf", 1);
  await page.keyboard.press("Escape");
  console.log(
    "PASS A4 print output without clipping: " +
      Object.entries(pdfs)
        .map(([k, v]) => k + " " + v + "p")
        .join(", "),
  );

  // Theme: Dark and Light from the account menu apply at once and survive a
  // reload; Same as Windows follows the system setting live.
  await page.setViewportSize(WIDE);
  const isDark = () =>
    page.evaluate(() => document.documentElement.classList.contains("dark"));
  const theme = async (label) => {
    await page.getByRole("button", { name: /^Account menu/ }).click();
    await page.getByRole("menuitemradio", { name: label, exact: true }).click();
    await page.keyboard.press("Escape");
  };
  await page.emulateMedia({ colorScheme: "light" });
  await go("Patients");
  assert.equal(await isDark(), false, "light by default");
  await theme("Dark");
  assert.equal(await isDark(), true, "dark at once");
  const background = () =>
    page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(await background(), "rgb(15, 15, 16)");
  // Dark is neutral grey with no green tint: page, cards and the sidebar alike.
  const tints = await page.evaluate(() =>
    ["body", "[data-slot=sidebar-inner]", ".app-header", "main section"].map(
      (q) => {
        const el = document.querySelector(q);
        const m = el && getComputedStyle(el).backgroundColor.match(/\d+/g);
        return m
          ? Math.max(...m.slice(0, 3).map(Number)) -
              Math.min(...m.slice(0, 3).map(Number))
          : 0;
      },
    ),
  );
  assert(
    tints.every((t) => t <= 3),
    "tinted dark surface " + tints,
  );
  await page.reload();
  await page.locator("main h1").first().waitFor();
  assert.equal(await isDark(), true, "dark after reload");
  assert.equal(
    await page.evaluate(() => localStorage.getItem("thalas-theme")),
    "dark",
  );
  await theme("Same as Windows");
  assert.equal(await isDark(), false, "follows light Windows");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() =>
    document.documentElement.classList.contains("dark"),
  );
  assert.equal(
    await page.evaluate(() => localStorage.getItem("thalas-theme")),
    null,
  );
  await theme("Light");
  assert.equal(await isDark(), false, "light while Windows is dark");
  // Print paper stays white in dark mode.
  await theme("Dark");
  await go("Salaries");
  await page.getByRole("button", { name: "Print salary sheet" }).click();
  const paper = page.locator(".paper").first();
  await paper.waitFor();
  assert.equal(
    await paper.evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(255, 255, 255)",
  );
  await page.keyboard.press("Escape");
  await theme("Same as Windows");
  await page.emulateMedia({ colorScheme: "light" });
  console.log(
    "PASS theme: Dark and Light apply at once and persist across reload, Same as Windows follows the system, print paper stays white",
  );

  // Ctrl+K: Go to jumps to a screen; Escape returns focus to the opener.
  await go("Patients");
  const opener = page.getByRole("button", { name: /^Search patients/ });
  await opener.focus();
  await page.keyboard.press("Enter");
  const palette = page.getByRole("combobox", { name: "Search patients" });
  await palette.waitFor();
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  assert.match(await focused(), /^Search patients/);
  await page.keyboard.press("Control+k");
  await palette.fill("cash");
  await page
    .getByRole("option", { name: /^Cash book/ })
    .first()
    .click();
  await page
    .getByRole("heading", { name: /Cash Book/i })
    .first()
    .waitFor();
  assert.equal(
    await sidebar(page).locator("[aria-current=page]").first().innerText(),
    "Cash book",
  );
  await openPatient(page, "Muhammad Abdul");
  console.log(
    "PASS Ctrl+K: finds a child and opens the profile, Go to opens a screen, Escape returns focus",
  );

  // "/" goes to the list search, Ctrl+Enter submits the open drawer, and both
  // are listed under Keyboard shortcuts and help in the account menu.
  await go("Patient list");
  await page.getByLabel("Filter patient list").waitFor();
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.keyboard.press("/");
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.getAttribute("aria-label"),
    ),
    "Filter patient list",
  );
  await page.keyboard.type("zz");
  assert.equal(await page.getByLabel("Filter patient list").inputValue(), "zz");
  await page.getByLabel("Filter patient list").fill("");
  await go("Stock");
  await page
    .getByRole("button", { name: /^Add item$/ })
    .first()
    .click();
  const drawer = page.locator("[data-form-sheet]");
  await drawer.waitFor();
  await page.keyboard.press("Control+Enter");
  await drawer.locator("[aria-invalid=true]").first().waitFor();
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  await userMenu(page, "Keyboard shortcuts and help");
  const help = page.getByRole("dialog", {
    name: "Keyboard shortcuts and help",
  });
  for (const keys of ["Ctrl+K", "/", "Ctrl+Enter"])
    await help.getByText(keys, { exact: true }).waitFor();
  await help
    .getByText(/Thalas and Thalas Review each keep their own accounts/)
    .waitFor();
  await page.keyboard.press("Escape");
  await help.waitFor({ state: "hidden" });
  console.log(
    "PASS / focuses the list search, Ctrl+Enter submits a drawer, both listed in Keyboard shortcuts and help",
  );

  const raw = (method, path, options = {}) =>
    page.request.fetch(base + path, {
      method,
      ...options,
      headers: {
        authorization: bearer,
        "idempotency-key": crypto.randomUUID(),
        origin: ORIGIN,
        ...options.headers,
      },
    });
  await exercisePatients({ page, browser, api, village, raw });
  await exerciseM3b({ page, browser, api, raw, village });

  await exerciseSettings({ page, api });
  // Shell screenshots of every screen in both themes for review, plus the
  // overlays and the sidebar at short heights (only when asked for).
  if (process.env.M2_SHOTS) {
    const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const settle = async () => {
      await page.locator("main h1, main h2").first().waitFor();
      await page.waitForLoadState("networkidle");
      await page.evaluate(() => window.scrollTo(0, 0));
    };
    for (const mode of ["light", "dark"]) {
      const dir = join(process.env.M2_SHOTS, mode);
      await mkdir(dir, { recursive: true });
      const shot = (file) =>
        page.screenshot({ path: join(dir, file + ".png") });
      await page.setViewportSize(WIDE);
      await page.emulateMedia({ colorScheme: mode });
      for (const screen of Object.keys(SCREENS)) {
        await go(screen);
        await settle();
        await shot(slug(screen));
        // A restored registration draft would ask before leaving.
        const discard = page.getByRole("button", { name: "Discard draft" });
        if (await discard.count()) await discard.click();
      }
      await openPatient(page, "Muhammad Abdul");
      await settle();
      await shot("patient-profile");
      await page.keyboard.press("Control+k");
      await page.getByRole("combobox", { name: "Search patients" }).fill("mu");
      await page.getByRole("option").first().waitFor();
      // Let open and close animations finish before each overlay shot.
      await page.waitForTimeout(400);
      await shot("overlay-ctrl-k");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Alerts/ }).click();
      await page.locator("[data-slot=popover-content]").waitFor();
      await page.waitForTimeout(400);
      await shot("overlay-alerts");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      await page.getByRole("button", { name: /^Account menu/ }).click();
      await page.getByRole("menu").waitFor();
      await page.waitForTimeout(400);
      await shot("overlay-account-menu");
      await page.keyboard.press("Escape");
      await go("Data import and export");
      await page.locator(".csv-desk select").selectOption("medicines");
      await page.getByRole("button", { name: "Download records" }).click();
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(400);
      await shot("overlay-toast");
      await go("Patient list");
      await settle();
      await sidebar(page).getByRole("button", { name: "Patients" }).focus();
      await page.keyboard.press("Tab");
      await shot("focus-visible");
      await page.getByRole("button", { name: "Collapse navigation" }).click();
      await page.waitForTimeout(400);
      await shot("sidebar-collapsed");
      await page.getByRole("button", { name: "Expand navigation" }).click();
      // The tallest destination open at short laptop heights: the account
      // menu at the foot must stay on screen.
      for (const height of [768, 720]) {
        await page.setViewportSize({ width: 1366, height });
        await go("Payment setup");
        await settle();
        const foot = await page
          .getByRole("button", { name: /^Account menu/ })
          .boundingBox();
        assert(
          foot && foot.y + foot.height <= height,
          "account menu on screen",
        );
        await shot("sidebar-money-" + height);
      }
    }
    await page.setViewportSize(WIDE);
    await page.emulateMedia({ colorScheme: "light" });
  }

  const { exerciseM4 } = await import("./m4.mjs");
  await exerciseM4({ page, base, bearer: () => bearer });

  // A saved CSV file shows a toast as well as the status line.
  await go("Data import and export");
  await page.locator(".csv-desk select").selectOption("medicines");
  await page.getByRole("button", { name: "Download records" }).click();
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: /Saved Medicines_\d{4}-\d{2}-\d{2}\.csv/ })
    .waitFor();
  console.log("PASS toast after a CSV save on Data import and export");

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
        origin: ORIGIN,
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
  await viewer.goto(ORIGIN);
  await viewer.locator('[name="username"]').fill("ui-viewer");
  await viewer.locator('[name="password"]').fill("example-only-222");
  await viewer.getByRole("button", { name: "Sign in", exact: true }).click();
  await viewer
    .getByRole("heading", { name: /Medicine/ })
    .first()
    .waitFor();
  for (const label of [/^Add medicine/i, /^Receive stock/i, /^Issue/i])
    assert.equal(await viewer.getByRole("button", { name: label }).count(), 0);
  const visible = await listScreens(viewer);
  assert.deepEqual(visible.groups, ["Stock", "Settings"]);
  assert.deepEqual(visible.screens, ["Stock", "Data import and export"]);
  // Ctrl+K still jumps to screens; patient search is off for this account.
  await viewer.getByRole("button", { name: /^Go to a screen/ }).click();
  await viewer
    .getByText("Patient search is turned off for this account.")
    .waitFor();
  assert.equal(
    await viewer.getByRole("combobox", { name: "Search patients" }).count(),
    0,
  );
  await viewer.keyboard.press("Escape");
  await navTo(viewer, "Data import and export");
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
    "PASS restricted view-only manager at 390 px: stock and data screens only, patient search off, no write buttons, export-only CSV",
  );
  if (process.env.UI_EVIDENCE_DIR) console.log("UI evidence in " + out);
}
