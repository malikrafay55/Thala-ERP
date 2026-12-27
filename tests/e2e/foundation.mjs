import { ORIGIN } from "./origin.mjs";
import { QA_PUBLIC, controls } from "./controls.mjs";
import { finance } from "./finance.mjs";
import { addUser, setPermissions } from "./m6.mjs";
import { csvName } from "./csv.mjs";
import {
  canOpen,
  isNav,
  navTo,
  openPatient,
  userMenu,
  DIALOG,
} from "./nav.mjs";
import { chromium } from "playwright";
import { createServer } from "vite";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
// QA_BIN overrides the fixture path, e.g. when the example is built in another target dir.
const qa =
  process.env.QA_BIN ??
  "target/debug/examples/qa" + (process.platform === "win32" ? ".exe" : "");
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const QA_CSV_DIR = await mkdtemp(join(tmpdir(), "thalas-qa-csv-"));
const api = spawn(qa, [], {
  env: { ...process.env, QA_PUBLIC, QA_CSV_DIR },
  windowsHide: true,
  stdio: ["ignore", "pipe", "inherit"],
});
const server = await createServer();
let browser;
try {
  const [line] = await Promise.race([
    once(api.stdout, "data"),
    once(api, "exit").then(() => {
      throw Error("QA server exited");
    }),
  ]);
  const [host, setup] = line.toString().trim().split(" ");
  await server.listen();
  browser = await chromium.launch({
    // Installed Chrome on Windows; Playwright's bundled Chromium elsewhere.
    channel:
      process.env.E2E_CHANNEL ??
      (process.platform === "win32" ? "chrome" : undefined),
    headless: true,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => console.error(e));
  await page.addInitScript((config) => (window.__CLINIC__ = config), {
    url: "http://" + host + "/api/v1",
    setup,
    sessionKey:
      crypto.randomUUID().replaceAll("-", "") +
      crypto.randomUUID().replaceAll("-", ""),
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  // Sidebar screens open through their destination; account actions through
  // the account menu at the foot of the sidebar.
  const click = async (name) => {
    if (isNav(name)) return navTo(page, name);
    if (
      ["Sign out", "Change password", "Lock screen"].includes(name) &&
      !(await button(name).count())
    )
      return userMenu(page, name);
    return button(name).click();
  };
  // A typed date box (DateField) carries its name on data-date-for; the ISO value
  // rides in a hidden input under the real name.
  const fill = (name, v) =>
    page
      .locator(
        '[name="' +
          name +
          '"]:not([type=hidden]), [data-date-for="' +
          name +
          '"]',
      )
      .fill(v);
  const credentials = async (name) => {
    await fill("username", name);
    await fill("password", "example-only-222");
  };
  // The first load waits for Vite to prepare the dependencies of a fresh install.
  await page.goto(ORIGIN, { timeout: 120000 });
  // Vite may reload the page once while it optimizes dependencies on a fresh install.
  await button("Create account").waitFor({ timeout: 120000 });
  await page.screenshot({ path: ".tools/setup.png" });
  await credentials("demo-admin");
  await click("Create account");
  // Lands on Today. Districts and tehsils are pre-seeded; add a village from the area map.
  await page
    .getByRole("heading", {
      name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
    })
    .waitFor();
  workflows: {
    if (process.env.TEST_NATIVE_CSV) {
      await click("Reports");
      const key = await page.locator("select[name=report]").inputValue();
      const file = "qa-native-" + Date.now() + ".csv";
      const child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-File",
          "tests/e2e/save-picker.ps1",
          String(api.pid),
          join(QA_CSV_DIR, file),
        ],
        { windowsHide: true, stdio: "inherit" },
      );
      // Observe the short-lived toast while the picker helper is still running.
      const timeout = 30000;
      const [[code], , confirmation] = await Promise.all([
        once(child, "exit"),
        page
          .waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              new URL(r.url()).pathname.endsWith("/reports/" + key + "/save"),
            { timeout },
          )
          .then(async (r) => {
            assert.equal(r.status(), 200, "Native CSV export response");
            const body = await r.json();
            assert.equal(
              body.data,
              file,
              "Filename returned by the native picker",
            );
            console.log(
              "PASS native response filename matches the requested CSV",
            );
          }),
        page
          .locator("[data-sonner-toast]:visible [data-title]:visible")
          .filter({ hasText: /^Saved / })
          .first()
          .innerText({ timeout }),
        click("Download CSV"),
      ]);
      assert.equal(code, 0);
      assert.equal(confirmation, "Saved " + file);
      const data = await readFile(join(QA_CSV_DIR, file));
      assert.equal(data.subarray(0, 3).toString("hex"), "efbbbf");
      assert(data.length > 10);
      console.log(
        "PASS native Windows save dialog, saved filename and UTF-8 BOM",
        key,
      );
      break workflows;
    }
    if (process.env.TEST_SESSION) {
      const { exerciseSession } = await import("./session.mjs");
      await exerciseSession({
        page,
        browser,
        host,
        setup,
        server,
        click,
        fill,
        button,
        credentials,
      });
      break workflows;
    }
    if (process.env.TEST_UI) {
      // Before any child exists: Home's first-run checklist.
      const { exerciseHomeFirstRun, exerciseHome } = await import("./home.mjs");
      await exerciseHomeFirstRun({ page });
      const { exerciseUi } = await import("./ui.mjs");
      await exerciseUi({ page, browser, button, credentials });
      const { exerciseM5 } = await import("./m5.mjs");
      await exerciseM5({ page, browser });
      const { exerciseM8 } = await import("./m8.mjs");
      await exerciseM8({ page, browser });
      const { exerciseM7 } = await import("./m7.mjs");
      await exerciseM7({ page, browser });
      const { exerciseLoop2a } = await import("./loop2a.mjs");
      await exerciseLoop2a({ page });
      await exerciseHome({ page, browser });
      const { exerciseLoop2b } = await import("./loop2b.mjs");
      await exerciseLoop2b({ page });
      const { exerciseLoop2Review } = await import("./loop2m.mjs");
      await exerciseLoop2Review({ page });
      const { exerciseLoop3 } = await import("./loop3.mjs");
      await exerciseLoop3({ page });
      break workflows;
    }
    if (process.env.TEST_ALL_CSV) {
      const { exerciseCsv } = await import("./csv.mjs");
      await exerciseCsv(page, QA_CSV_DIR);
      break workflows;
    }
    if (process.env.TEST_CSV) {
      await click("Data import and export");
      const csv = page.locator(".csv-desk");
      const upload = (text) =>
        csv.locator("input[type=file]").setInputFiles({
          name: "input.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(text),
        });
      await csv.locator("select").selectOption("medicines");
      const line =
        'source_ref,name,strength,unit,low_threshold\r\nEX1,"Sample, A",100mg,tablets,10';
      await upload(line.replace(/10$/, "bad"));
      await csv.getByText(/Invalid number/).waitFor();
      assert(await button("Confirm import").isDisabled());
      await click("Export unsaved rows");
      await csv.getByText(/Unsaved rows exported/).waitFor();
      assert(
        (
          await readFile(
            join(
              QA_CSV_DIR,
              await csvName(csv.locator("select"), "unsaved rows"),
            ),
            "utf8",
          )
        ).includes("bad"),
      );
      await upload(line + "\r\nEX2,Sample B,200mg,tablets,10");
      await csv.getByText(/2 records/).waitFor();
      let release, started;
      const blocked = new Promise((resolve) => (release = resolve));
      const writing = new Promise((resolve) => (started = resolve));
      const writes = [];
      const pauseFirst = async (route) => {
        if (route.request().method() === "POST") {
          writes.push(route.request().postDataJSON().name);
          if (writes.length === 1) {
            started();
            await blocked;
          }
        }
        await route.continue();
      };
      await page.route("**/medicines", pauseFirst);
      await click("Confirm import");
      try {
        await Promise.race([
          writing,
          new Promise((_, reject) =>
            setTimeout(() => reject(Error("No medicine write")), 5000),
          ),
        ]);
        await click("Stop after current record");
      } finally {
        release();
      }
      await csv.getByText(/Stopped after the current record/).waitFor();
      assert.deepEqual(writes, ["Sample, A"]);
      await csv.getByText(/1 saved/).waitFor();
      await click("Confirm import");
      await csv.getByText(/Import complete/).waitFor();
      assert.deepEqual(writes, ["Sample, A", "Sample B"]);
      await page.unroute("**/medicines", pauseFirst);
      await upload(line);
      await csv.getByText(/Already imported/).waitFor();
      const paths = await csv
        .locator("select option")
        .evaluateAll((xs) => xs.map((x) => x.value));
      for (const path of paths) {
        await csv.locator("select").selectOption(path);
        for (const action of ["Download template", "Download records"]) {
          const name = await csvName(
            csv.locator("select"),
            action === "Download template" ? "template" : "",
          );
          await click(action);
          await csv.getByText("Saved " + name, { exact: true }).waitFor();
          const bytes = await readFile(join(QA_CSV_DIR, name));
          assert.equal(bytes.subarray(0, 3).toString("hex"), "efbbbf");
          assert(bytes.toString().startsWith('\uFEFF"source_ref"'), path);
          if (path === "medicines" && action === "Download records") {
            assert(bytes.toString().includes('"Sample, A"'));
            await upload(bytes.toString());
            await csv
              .getByText(/Already imported/)
              .nth(1)
              .waitFor();
            assert.equal(await csv.getByText(/Already imported/).count(), 2);
          }
        }
      }
      console.log(
        "PASS CSV preview, import, retry and template/export requests",
        paths.length,
      );
      const { exerciseCsvEdges } = await import("./csv.mjs");
      await exerciseCsvEdges(page, QA_CSV_DIR);
    }
    const openArea = async (...names) => {
      await click("Area map");
      for (const n of names)
        await page
          .locator(".bars button")
          .filter({
            has: page.locator(".bar-label", {
              hasText: new RegExp("^" + n + "$"),
            }),
          })
          .click();
    };
    await openArea("Kotli", "Kotli");
    await click("Back to Kotli");
    await click("Back to all districts");
    await openArea("Kotli", "Kotli");
    await click("Add village");
    await page.getByLabel("Village name").fill("Demo Village");
    await page
      .locator(DIALOG)
      .getByRole("button", { name: "Add village" })
      .click();
    await page
      .locator(".villages")
      .getByText("Demo Village", { exact: true })
      .waitFor();
    await page.screenshot({ path: ".tools/locations.png" });
    if (process.env.TEST_INTAKE) {
      // Searchable comboboxes from the shared LocationCascader.
      const pick = async (scope, label, text) => {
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
      };
      // Opens a child's profile through Ctrl+K search.
      const openChild = (name) => openPatient(page, name);
      // Registration runs in three steps; a step's fields are only visible on it.
      const step = (n) =>
        page
          .getByRole("navigation", { name: "Registration steps" })
          .getByRole("button", { name: new RegExp("^" + n + "\\. ") })
          .click();
      // Profile tabs, the Add menu and the More menu (Print or save PDF and the edits).
      const tab = (name) =>
        page.getByRole("tab", { name: new RegExp("^" + name) }).click();
      const addMenu = async (item) => {
        await page
          .locator("main")
          .getByRole("button", { name: "Add", exact: true })
          .click();
        await page.getByRole("menuitem", { name: item, exact: true }).click();
      };
      const moreMenu = async (item) => {
        await page
          .locator("main")
          .getByRole("button", { name: "More", exact: true })
          .click();
        await page.getByRole("menuitem", { name: item, exact: true }).click();
      };
      await click("Register child");
      await fill("full_name", "Draft example");
      await step(3);
      await page.locator("[name=diagnosis_preset]").selectOption("Other");
      await fill("diagnosis_other", "Synthetic draft diagnosis");
      page.once("dialog", (d) => d.accept());
      await page.waitForFunction(() =>
        Object.keys(sessionStorage).some((k) => k.includes(":registration:")),
      );
      assert.equal(
        await page.evaluate(() =>
          /Draft example|Synthetic draft diagnosis|access_token|"token"/.test(
            JSON.stringify(sessionStorage),
          ),
        ),
        false,
      );
      await page.reload();
      await navTo(page, "Register child");
      await page.getByText(/Unsaved registration draft restored/).waitFor();
      assert.equal(
        await page.locator("[name=full_name]").inputValue(),
        "Draft example",
      );
      await page.route(
        "**/api/v1/auth/me",
        (r) =>
          r.fulfill({
            status: 401,
            json: { error: { code: "UNAUTHENTICATED" } },
          }),
        { times: 1 },
      );
      await page.evaluate(() => window.dispatchEvent(new Event("policy")));
      await page
        .getByRole("dialog", { name: "Screen locked" })
        .locator('input[name="password"]')
        .fill("example-only-222");
      await click("Continue");
      await page
        .getByRole("dialog", { name: "Screen locked" })
        .locator('input[name="password"]')
        .waitFor({ state: "hidden" });
      assert.equal(
        await page.locator("[name=full_name]").inputValue(),
        "Draft example",
      );
      assert.equal(
        await page.locator("[name=diagnosis_other]").inputValue(),
        "Synthetic draft diagnosis",
      );
      await click("Discard draft");
      async function register(name, sibling) {
        // Toasts left by earlier steps (the M5 CSV exports leave a stack of "Saved" toasts) can
        // cover the form's pickers. Move the pointer off the toaster so they are not held open
        // by hover, and wait until they have closed.
        await page.mouse.move(0, 0);
        await page.waitForFunction(
          () => !document.querySelector("[data-sonner-toast]"),
          null,
          { timeout: 90_000 },
        );
        await fill("full_name", name);
        await fill("dob", "2018-05-10");
        await page.locator('[name="gender"]').selectOption("female");
        await page.locator('[name="blood_group"]').selectOption("B+");
        // The three lists are the fallback behind Choose by district; District defaults to Kotli.
        await click("Choose by district");
        assert.equal(
          await page.getByRole("combobox", { name: "District" }).inputValue(),
          "Kotli",
        );
        await pick(page, "Tehsil", "Kotli");
        await pick(page, "Village", "Demo Village");
        await fill("address", "Example Lane");
        await fill("phone", "03000000000");
        if (!sibling) {
          await click("Use webcam");
          await page.waitForFunction(
            () => document.querySelector("video")?.videoWidth > 0,
          );
          await click("Capture photo");
          await page
            .locator('img[alt="Child photo preview"][src^="blob:"]')
            .waitFor();
          await page
            .getByRole("button", { name: /^Remove Child photo/ })
            .waitFor();
        }
        await click("Next: Family");
        await page.getByRole("group", { name: "Family" }).waitFor();
        if (!sibling) {
          await fill("father_name", "Example Father");
          await fill("father_cnic", "00000-0000000-0");
          for (const [k, n] of Object.entries({
            income_pkr: 1,
            members: 4,
            earners: 1,
            affected_children: 2,
          }))
            await fill(k, String(n));
          await page.locator('[name="housing"]').selectOption("rented");
          await page.locator('[name="tier"]').selectOption("zakat_eligible");
        }
        await click("Next: Medical");
        await page.getByRole("group", { name: "Medical" }).waitFor();
        if (!sibling) {
          await page
            .getByRole("group", { name: "Medical" })
            .locator("input[type=file]")
            .setInputFiles({
              name: "synthetic.pdf",
              mimeType: "application/pdf",
              buffer: Buffer.from("%PDF-1.4 synthetic"),
            });
          await page
            .getByRole("button", { name: /^Remove synthetic\.pdf/ })
            .waitFor();
        }
        await page.locator('[name="diagnosis_preset"]').selectOption("Other");
        await fill("diagnosis_other", "Demo diagnosis");
        await page
          .locator("main")
          .getByRole("button", {
            name: sibling ? "Register sibling" : "Register child",
            exact: true,
          })
          .click();
        await page.getByRole("heading", { name: new RegExp(name) }).waitFor();
      }
      await register("Synthetic One", false);
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="Child summary"] img')
            ?.naturalWidth > 0,
      );
      await tab("Visits");
      await click("Schedule transfusion");
      await click("Save record");
      await button("Edit due date").waitFor();
      await click("Blood donors");
      await click("Add blood donor");
      await fill("name", "Demo blood donor");
      await fill("dob", "1990-01-01");
      const dialog = page.locator(DIALOG);
      await dialog.locator("[name=gender]").selectOption("male");
      await fill("phone", "00000000000");
      await dialog.locator("[name=blood_group]").selectOption("B+");
      await pick(dialog, "Tehsil", "Kotli");
      await pick(dialog, "Village", "Demo Village");
      await click("Save record");
      await click("Log donation");
      await fill("donated_on", "2024-01-01");
      await click("Save record");
      const donorRow = page
        .locator("main tbody tr")
        .filter({ hasText: "Demo blood donor" });
      await donorRow.getByText("1 Jan 2024", { exact: true }).waitFor();
      const donorMenu = async (item) => {
        await page
          .getByRole("button", { name: "More for Demo blood donor" })
          .click();
        await page.getByRole("menuitem", { name: item, exact: true }).click();
      };
      await donorMenu("Change status");
      await dialog
        .locator("[name=status]")
        .selectOption("temporarily_deferred");
      await fill("reason", "Demo deferral");
      await click("Save record");
      await donorRow.getByText("Deferred", { exact: true }).waitFor();
      // A deferred donor shows no "Now" and has no Log donation button.
      assert.equal(
        await donorRow.getByRole("button", { name: "Log donation" }).count(),
        0,
      );
      await donorMenu("Change status");
      await dialog.locator("[name=status]").selectOption("eligible");
      await fill("reason", "Manual clearance");
      await click("Save record");
      await donorRow.getByText("Ready now", { exact: true }).waitFor();
      await click("Blood demand");
      await click("Arrange B+");
      await click("Assign to child");
      await click("Blood arranged");
      await page
        .locator("main li")
        .getByText(/^Blood arranged/)
        .last()
        .waitFor();
      await page.screenshot({ path: ".tools/m5-board.png", fullPage: true });
      await click("Weekly sheet");
      await page.locator(".paper").waitFor();
      assert.equal(
        await page
          .locator(".paper tbody tr")
          .filter({ hasText: "B+" })
          .locator("td")
          .nth(3)
          .innerText(),
        "1",
      );
      await page.pdf({ path: ".tools/m5-weekly.pdf", preferCSSPageSize: true });
      await click("Back");
      await page.getByRole("button", { name: /^Alerts, / }).click();
      await click("Open today's list");
      await page.getByRole("heading", { name: "Today", exact: true }).waitFor();
      await click("Alerts and reminders");
      await page.getByRole("tab", { name: "Transfusions" }).click();
      // Parent contacted is the row button on an overdue row, and in the row
      // menu otherwise.
      const contact = page
        .locator("main li")
        .first()
        .getByRole("button", { name: "Parent contacted" });
      if (await contact.count()) await contact.click();
      else {
        await page
          .locator("main li")
          .first()
          .getByRole("button", { name: /^More for / })
          .click();
        await page.getByRole("menuitem", { name: "Parent contacted" }).click();
      }
      await fill("notes", "Demo call");
      await click("Save record");
      await page.getByText(/Demo call/).waitFor();
      await page
        .locator("main li")
        .filter({ hasText: "Demo call" })
        .getByRole("button", { name: /^More for / })
        .click();
      await page.getByRole("menuitem", { name: "Reschedule" }).click();
      await fill(
        "due_on",
        new Date(Date.now() + 3 * 86400000 + 18000000)
          .toISOString()
          .slice(0, 10),
      );
      await fill("reason", "Demo change");
      await click("Save record");
      // Moved three days ahead: the row now reads as a weekday, not overdue.
      await page
        .locator("main li")
        .filter({ hasText: "Demo call" })
        .getByText(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, /)
        .waitFor();
      await click("Reports");
      await page.locator("[data-report-tables] [data-report]").waitFor();
      await click("A4 report");
      await page.locator(".paper").waitFor();
      await click("Back");
      const reports = page.locator("select[name=report]");
      await reports.waitFor();
      const keys = await reports
        .locator("option")
        .evaluateAll((xs) => xs.map((x) => x.value));
      assert.equal(keys.length, 12);
      for (const key of keys) {
        await reports.selectOption(key);
        const response = page.waitForResponse(
          (r) =>
            r.url().includes("/reports/" + key + "/save") &&
            r.request().method() === "POST",
        );
        await click("Download CSV");
        const saved = await response;
        assert(saved.ok(), key);
        const name = (await saved.json()).data;
        // Report name and date, or month in words for monthly reports, e.g. Children_by_Area_2026-12-22.csv
        // or Income_and_Expense_December_2026.csv.
        assert.match(
          name,
          /^[A-Z][A-Za-z_]+_(\d{4}-\d{2}-\d{2}|[A-Z][a-z]+_\d{4})\.csv$/,
        );
        const bytes = await readFile(join(QA_CSV_DIR, name));
        assert.equal(bytes.subarray(0, 3).toString("hex"), "efbbbf");
      }
      console.log(
        "PASS M5 donor, deferral and manual clearance, demand assignment, arranged status, weekly A4, reminder history, rescheduling, dashboard and CSV",
      );
      await openChild("Synthetic One");
      await tab("Documents");
      await page.getByText("B-Form or CRC scan").first().waitFor();
      await tab("Overview");
      await click("Add sibling");
      await register("Synthetic Two", true);
      await click("Synthetic One");
      await page.getByRole("heading", { name: /Synthetic One/ }).waitFor();
      await openChild("Synthetic Two");
      await moreMenu("Edit shared household");
      await fill("father_name", "Edited Father");
      await fill("reason", "Synthetic correction");
      await click("Save changes");
      await page
        .getByRole("region", { name: "Child summary" })
        .getByText(/father Edited Father/)
        .waitFor();
      await moreMenu("Update support");
      await fill("reason", "Synthetic review");
      await page.locator("[name=free_medicines]").check();
      await click("Save changes");
      await page
        .locator("[data-support]")
        .getByText(/free medicines/i)
        .waitFor();
      await moreMenu("Change status");
      await page.locator("[name=lifecycle_status]").selectOption("transferred");
      await fill("status_note", "Synthetic transfer");
      await click("Save changes");
      await page
        .getByRole("region", { name: "Child summary" })
        .getByText(/transferred/i)
        .first()
        .waitFor();
      // A skipped allergy field reads as not recorded, never as "None".
      await page
        .getByRole("note", { name: "Allergies" })
        .getByText(
          "Allergies not recorded. Ask the parent before the next transfusion.",
          { exact: true },
        )
        .waitFor();
      await click("Edit child details");
      await fill("allergies", "Synthetic warning");
      await fill("reason", "Baseline correction");
      await click("Save changes");
      await page
        .getByRole("note", { name: "Allergies and warnings" })
        .getByText("Allergy: Synthetic warning", { exact: true })
        .waitFor();
      assert.equal(await page.getByText("Allergies not recorded").count(), 0);
      await page.screenshot({ path: ".tools/m4-profile.png" });
      // The next booked visit reads in the booking line of Visits (a past date
      // shows as overdue in the header facts).
      const nextBooked = (day) =>
        page
          .getByText(new RegExp("Next visit booked for " + day))
          .first()
          .waitFor();
      const saveRecord = async () => {
        await click("Save record");
        await page.locator(DIALOG).waitFor({ state: "hidden" });
      };
      const uploadClinical = async () => {
        await page.locator(DIALOG + " input[type=file]").setInputFiles({
          name: "demo.png",
          mimeType: "image/png",
          buffer: await page.locator("h1").first().screenshot(),
        });
        await button("Remove demo.png").waitFor();
      };
      // Record visit links to the open booking by default (C1): the first visit
      // has none and books the next, which the second visit links to.
      for (const [day, due] of [
        ["2024-02-10", "2024-02-28"],
        ["2024-02-29", "2024-03-20"],
      ]) {
        await click("Record visit");
        const sheet = page.locator("[data-form-sheet]");
        await sheet
          .getByText(
            day.endsWith("29")
              ? "Linked to booking on 28 Feb 2024"
              : "No booked visit. This is recorded as a new visit.",
          )
          .waitFor();
        await fill("facility", "Demo Centre");
        await fill("performed_on", day);
        await fill("pre_hb", "8");
        await fill("quantity", "1");
        await page.locator("[name=group]").selectOption("A+");
        await fill("mismatch_reason", "External record checked");
        if (day.endsWith("29")) {
          await sheet.getByText(/Suggested by repeating the 19 days/).waitFor();
          assert.equal(
            await sheet.locator('[name="next_due_on"]').inputValue(),
            "2024-03-19",
          );
        }
        await fill("next_due_on", due);
        await click("Save visit");
        await sheet.waitFor({ state: "hidden" });
      }
      await tab("Visits");
      await nextBooked("20 Mar 2024");
      assert.equal(
        await page
          .getByRole("table", { name: "Transfusions" })
          .locator("tbody tr")
          .filter({ hasText: "Demo Centre" })
          .count(),
        2,
      );
      await click("Edit due date");
      await fill("due_on", "2024-03-22");
      await fill("reason", "Changed by provider");
      await saveRecord();
      await nextBooked("22 Mar 2024");
      await page
        .locator("main")
        .getByRole("button", { name: "Lab tests" })
        .click();
      await page.getByRole("menuitem", { name: "Add metric" }).click();
      await fill("name", "Demo reading");
      await fill("unit", "demo");
      await saveRecord();
      const source = await browser.newPage();
      await source.setContent(
        "<h1>Synthetic lab document</h1><p>Workflow fixture only</p>",
      );
      const pdf = await source.pdf({ format: "A4" });
      await source.close();
      for (const d of ["01", "02"]) {
        await addMenu("Lab report");
        await fill("test_date", "2024-02-" + d);
        await fill("lab_name", "Demo Lab");
        await uploadClinical();
        if (d === "02") {
          await page.locator(DIALOG + " input[type=file]").setInputFiles({
            name: "demo.pdf",
            mimeType: "application/pdf",
            buffer: pdf,
          });
          await button("Remove demo.pdf").waitFor();
        }
        await saveRecord();
        // The new report's own row, once the list shows it.
        await page
          .getByRole("table", { name: "Lab reports" })
          .locator("tbody tr")
          .filter({ hasText: Number(d) + " Feb 2024" })
          .getByRole("button", { name: "Edit readings" })
          .click();
        await fill("reason", "Deferred entry");
        await page
          .getByLabel("Demo reading (demo)")
          .fill(d === "01" ? "3" : "4");
        await saveRecord();
      }
      const files = page
        .getByRole("table", { name: "Lab reports" })
        .getByRole("button", { name: "Open lab report file" });
      await files.first().click();
      await page
        .locator(DIALOG + " img")
        .first()
        .waitFor();
      await click("Zoom in");
      await click("Close");
      await files.nth(1).click();
      await page.locator(DIALOG + ' iframe[src^="blob:"]').waitFor();
      assert.equal(await button("Zoom in").count(), 0);
      assert.equal(
        await page.locator(DIALOG + " iframe").evaluate((e) => e.style.width),
        "100%",
      );
      await click("Close");
      console.log(
        "PASS multi-file image and valid PDF upload, retrieval, PDF viewer and zoom control",
      );
      for (const d of ["1", "2"])
        await page.getByLabel("Compare " + d + " Feb 2024").check();
      await click("Compare 2–5 dates (2 selected)");
      const side = page.getByRole("table", { name: "Readings side by side" });
      await side.waitFor();
      assert.match(
        await side
          .locator("tbody tr")
          .filter({ hasText: "Demo reading" })
          .innerText(),
        /Demo reading.*\b3\b.*\b4\b|Demo reading.*\b4\b.*\b3\b/s,
      );
      await page.screenshot({ path: ".tools/m4-lab.png", fullPage: true });
      await addMenu("Checkup");
      await fill("doctor", "Demo Doctor");
      await fill("facility", "Demo Clinic");
      await fill("purpose", "Demo visit");
      await fill("scheduled_on", "2024-03-01");
      await saveRecord();
      await click("Update visit");
      await fill("reason", "External visit");
      await fill("completed_on", "2024-03-02");
      await fill("weight_kg", "20");
      await fill("height_cm", "110");
      await fill("follow_up_on", "2024-04-01");
      await uploadClinical();
      await saveRecord();
      // Growth: the completed checkup shows weight and height, and the follow-up date.
      const checkup = page
        .getByRole("table", { name: "Checkups" })
        .locator("tbody tr")
        .filter({ hasText: "Demo Doctor" })
        .filter({ hasText: "2 Mar 2024" });
      await checkup.getByText("20 kg, 110 cm", { exact: true }).waitFor();
      await checkup.getByText("1 Apr 2024", { exact: true }).waitFor();
      await checkup
        .getByRole("button", { name: "Open prescription from Demo Doctor" })
        .first()
        .click();
      await click("Close");
      await tab("Documents");
      await page.getByText("Prescription", { exact: true }).first().waitFor();
      await tab("Visits");
      console.log(
        "PASS mismatch, suggestion, manual due, upload-only, deferred readings, comparison, zoom, consultation, growth, prescription and follow-up",
      );
      await click("Stock");
      await click("Add item");
      await fill("name", "Demo supply");
      await fill("strength", "Small");
      await fill("unit", "piece");
      await fill("low_threshold", "1");
      await saveRecord();
      const now = new Date(Date.now() + 18000000);
      const previous = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
      )
        .toISOString()
        .slice(0, 10);
      for (const [source, batch, days, n] of [
        ["purchased", "DEMO-60", 60, "2"],
        ["in_kind", "DEMO-61", 61, "1"],
      ]) {
        await click("Receive stock");
        await fill("batch_no", batch);
        await fill("received", n);
        await fill("received_on", previous);
        await fill(
          "expires_on",
          new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10),
        );
        await page.locator("[name=source]").selectOption(source);
        await saveRecord();
        await page
          .getByText(new RegExp("Batch " + batch))
          .waitFor({ state: "attached" });
        const batches = page
          .locator("main tbody tr")
          .filter({ hasText: "Demo supply" })
          .locator("details");
        if (!(await batches.evaluate((d) => d.open)))
          await batches.locator("summary").click();
        await page.getByText(new RegExp("Batch " + batch)).waitFor();
      }
      assert.equal(
        await page
          .locator("main details li")
          .getByText("Expires within 60 days")
          .count(),
        1,
      );
      await page.screenshot({ path: ".tools/m4-stock.png", fullPage: true });
      const given = page.getByRole("table", { name: "Medicines given" });
      await openChild("Synthetic Two");
      await addMenu("Medicine");
      await fill("issued_on", previous);
      await fill("dosage0", "Synthetic directions");
      await fill("quantity0", "1");
      await fill("duration0", "5");
      await saveRecord();
      await given
        .getByText(/Batch DEMO-60, given by/)
        .first()
        .waitFor();
      await click("Repeat last month's medicines");
      await page.locator("[name=quantity0]").waitFor();
      assert.equal(await page.locator("[name=quantity0]").inputValue(), "1");
      await saveRecord();
      await given
        .getByText(/Batch DEMO-60, given by/)
        .nth(1)
        .waitFor();
      await click("Stock");
      await page
        .locator("main tbody tr")
        .filter({ hasText: "Demo supply" })
        .getByText("Low stock", { exact: true })
        .waitFor();
      const supply = page
        .locator("main tbody tr")
        .filter({ hasText: "Demo supply" })
        .locator("details");
      if (!(await supply.evaluate((d) => d.open)))
        await supply.locator("summary").click();
      await page.getByText(/Batch DEMO-60.*0 of 2 left/).waitFor();
      await openChild("Synthetic Two");
      await addMenu("Medicine");
      await fill("dosage0", "Demo");
      await fill("quantity0", "1");
      await fill("duration0", "1");
      assert.equal(
        await page.locator("[name=funding0]").inputValue(),
        "in_kind",
      );
      await saveRecord();
      await given.getByText(/Batch DEMO-61, given by/).waitFor();
      await click("Payment setup");
      await click("Add account");
      await fill("account_name", "Demo wallet");
      await saveRecord();
      await page.getByText(/Demo wallet/).waitFor();
      await openChild("Synthetic Two");
      await addMenu("Financial aid");
      await fill("amount", "1200.05");
      await fill("recipient", "Demo recipient");
      await page.locator("[name=fund]").selectOption("zakat");
      assert.equal(await page.locator("[name=auto_post]").isChecked(), true);
      await uploadClinical();
      await saveRecord();
      await page.getByText(/Posted EXP-/).waitFor();
      await addMenu("Financial aid");
      await fill("amount", "100");
      await fill("recipient", "Demo recipient");
      await page.locator("[name=method]").selectOption("jazzcash");
      await page.locator("[name=auto_post]").uncheck();
      await page.getByText(/No accounting voucher will be created/).waitFor();
      let lostKey;
      await page.route(
        "**/api/v1/aid",
        async (route) => {
          lostKey = route.request().headers()["idempotency-key"];
          const actual = await route.fetch();
          assert.equal(actual.status(), 201);
          await route.abort("failed");
        },
        { times: 1 },
      );
      await click("Save record");
      await page.locator(DIALOG + " [role=alert]").waitFor();

      await page.route(
        "**/api/v1/aid",
        async (route) => {
          assert.equal(route.request().headers()["idempotency-key"], lostKey);
          await route.continue();
        },
        { times: 1 },
      );

      await saveRecord();
      await page.getByText("Auto-post off").waitFor();
      assert.equal(await page.getByText("Auto-post off").count(), 1);
      console.log(
        "PASS aid response lost after commit, retry with original key created no duplicate",
      );
      await tab("Documents");
      await page.getByText("Aid receipt", { exact: true }).first().waitFor();
      await tab("Support and money");
      await page.screenshot({ path: ".tools/m4-aid.png", fullPage: true });
      console.log(
        "PASS M4 catalog, purchased/in-kind intake, 60/61 warnings, issuance, repeat, final unit, wallet, aid posting on/off and receipt gallery",
      );
      for (const name of [
        "Registration slip",
        "Complete file",
        "Transfusion log",
      ]) {
        await page
          .locator("main")
          .getByRole("button", { name: "More", exact: true })
          .click();
        await page.getByRole("menuitem", { name: "Print or save PDF" }).click();
        await page.getByRole("menuitem", { name, exact: true }).click();
        await page.locator(".paper").waitFor();
        const printed = await page.locator(".paper").innerText();
        if (name === "Complete file") {
          assert.match(printed, /DEMO-60/);
          assert.match(printed, /1,200.05/);
        } else {
          assert.doesNotMatch(printed, /DEMO-60|Demo recipient/);
        }
        if (name === "Transfusion log")
          assert.match(await page.locator(".paper").innerText(), /Demo Centre/);
        await page.pdf({
          path: ".tools/" + name + ".pdf",
          preferCSSPageSize: true,
        });
        await click("Back to profile");
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      // Keyboard only: Add opens its menu, the arrow keys reach the item, Enter
      // opens the drawer, Escape closes it and focus returns to Add.
      const addButton = page
        .locator("main")
        .getByRole("button", { name: "Add", exact: true });
      for (const action of ["Medicine", "Financial aid"]) {
        await addButton.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("menu").waitFor();
        for (let i = 0; i < 8; i++) {
          const focused = await page.evaluate(
            () => document.activeElement?.textContent?.trim() ?? "",
          );
          if (focused === action) break;
          await page.keyboard.press("ArrowDown");
        }
        await page.keyboard.press("Enter");
        await page.getByRole("dialog", { name: /.+/ }).waitFor();
        assert.equal(
          await page
            .locator(DIALOG)
            .evaluate((el) => el.scrollWidth <= el.clientWidth),
          true,
        );
        await page.keyboard.press("Escape");
        await page.locator(DIALOG).waitFor({ state: "hidden" });
        await page.waitForFunction(
          (el) => document.activeElement === el,
          await addButton.elementHandle(),
        );
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: ".tools/m4-phone.png", fullPage: true });
      console.log(
        "PASS mobile keyboard opens both M4 drawers and Escape closes them",
      );
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      await page.setViewportSize({ width: 1280, height: 800 });
      await finance({ page, click, fill, button, saveRecord, uploadClinical });
      // Safe delete with a required reason, then restore from Deleted Records.
      const archive = async (reason) => {
        const d = page
          .locator(DIALOG)
          .filter({ hasText: "Reason for deleting" });
        const confirm = d.getByRole("button", { name: "Delete record" });
        assert.equal(await confirm.isDisabled(), true);
        await d.locator("textarea").fill(reason);
        await confirm.click();
        await d.waitFor({ state: "hidden" });
      };
      await click("Patients");
      await page
        .getByRole("button", { name: "More for Synthetic One" })
        .click();
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
      await archive("Duplicate test registration");
      await page
        .locator("main tbody tr")
        .filter({ hasText: "Synthetic One" })
        .waitFor({ state: "detached" });
      await click("Blood donors");
      await page
        .getByRole("button", { name: "More for Demo blood donor" })
        .click();
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
      await archive("Test donor entered twice");
      await page.getByText(/Demo blood donor was deleted/).waitFor();
      await click("Donors");
      await page
        .locator("main tbody tr")
        .filter({ hasText: "Synthetic donor" })
        .first()
        .getByRole("button", { name: "More for Synthetic donor" })
        .click();
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
      await page
        .locator(DIALOG)
        .getByText(/recorded donation/)
        .waitFor();
      await archive("Test donor entered twice");
      await click("Cash book");
      await page
        .locator("[data-money=in]")
        .filter({ hasText: /^7,700\.55$/ })
        .waitFor();
      await click("Deleted records");
      const deleted = page.locator("main tbody tr");
      await deleted
        .filter({ hasText: "Duplicate test registration" })
        .waitFor();
      assert.equal(await deleted.count(), 3);
      for (const name of [
        "Synthetic One",
        "Demo blood donor",
        "Synthetic donor",
      ]) {
        await deleted
          .filter({ hasText: name })
          .getByRole("button", { name: "Restore" })
          .click();
        await page.getByText(name + " was restored.").waitFor();
      }
      await click("Patients");
      await page
        .locator("main tbody tr")
        .filter({ hasText: "Synthetic One" })
        .waitFor();
      console.log(
        "PASS safe delete with reason, exclusion, NGO donor warning, posted income kept and restore",
      );
      await controls({ page, click, fill, button, credentials, openArea });
      console.log(
        "PASS camera simulation, B-Form, family, support, status, child correction, print and mobile",
      );
      console.log(
        "PASS intake, sibling linkage, direct sibling navigation and global search",
      );
    }
    await click("Backups and licence");
    await page.getByRole("heading", { name: "Software updates" }).waitFor();
    await click("Users and permissions");
    await addUser(page, "demo-manager");
    await setPermissions(page, "demo-manager", [
      ["Areas and villages", "view"],
      ["Medicine stock", "none"],
      ["Financial aid to families", "none"],
      ["Staff, attendance and salaries", "none"],
      ["NGO donors and donations", "none"],
    ]);
    await addUser(page, "backup-manager");
    await setPermissions(page, "backup-manager", [
      ["Backups, audit log and deleted records", "edit"],
    ]);
    await click("Audit log");
    await page
      .getByRole("table", { name: "Audit log" })
      .locator("tbody tr")
      .first()
      .waitFor();
    await click("Deleted records");
    await page.getByRole("heading", { name: "Deleted records" }).waitFor();
    await click("Sign out");
    await credentials("backup-manager");
    await click("Sign in");
    await page
      .getByRole("heading", {
        name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
      })
      .waitFor();
    await click("Backups and licence");
    await page.getByRole("heading", { name: "Backups and licence" }).waitFor();
    assert.equal(
      await page.getByRole("heading", { name: "Software updates" }).count(),
      0,
    );
    assert.equal(await button("Review update").count(), 0);
    console.log(
      "PASS sidebar shows updates only to Super Admin, even with manager backup access",
    );
    await click("Sign out");
    await credentials("demo-manager");
    await click("Sign in");
    await page
      .getByRole("heading", {
        name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
      })
      .waitFor();
    for (const hidden of [
      "Users and permissions",
      "Audit log",
      "Deleted records",
      "Stock",
      "Staff",
      "Donors",
    ])
      assert.equal(await canOpen(page, hidden), false, hidden);
    await openArea("Kotli", "Kotli");
    await page
      .locator(".villages")
      .getByText("Demo Village", { exact: true })
      .waitFor();
    assert.equal(await button("Add village").count(), 0);
    assert.equal(
      await page
        .getByRole("button", { name: /^Merge duplicate village/ })
        .count(),
      0,
    );
    if (process.env.TEST_INTAKE) {
      await click("Patients");
      await page
        .locator("main tbody tr")
        .filter({ hasText: /Synthetic/ })
        .first()
        .click();
      const tabNamed = (name) =>
        page.getByRole("tab", { name: new RegExp("^" + name) });
      await tabNamed("Overview").waitFor();
      // No medicines tab, no aid table and no Add entries for either.
      assert.equal(await tabNamed("Medicines").count(), 0);
      const add = page
        .locator("main")
        .getByRole("button", { name: "Add", exact: true });
      if (await add.count()) {
        await add.click();
        await page.getByRole("menu").waitFor();
        for (const label of ["Medicine", "Financial aid"])
          assert.equal(
            await page.getByRole("menuitem", { name: label }).count(),
            0,
          );
        await page.keyboard.press("Escape");
      }
      await tabNamed("Support and money").click();
      await page.getByRole("tabpanel").getByRole("heading").first().waitFor();
      assert.equal(
        await page
          .getByRole("heading", { name: "Money paid to the family" })
          .count(),
        0,
      );
      if (await tabNamed("Documents").count()) {
        await tabNamed("Documents").click();
        assert.equal(
          await page.getByText("Aid receipt", { exact: true }).count(),
          0,
        );
      }
      await click("Cash book");
      await page
        .locator("[data-money=in]")
        .filter({ hasText: /^7,700\.55$/ })
        .waitFor();
      // Edit grant without void: no Cancel entry in the row menu.
      await page
        .getByRole("button", { name: /^More for receipt / })
        .first()
        .click();
      await page.getByRole("menuitem", { name: "Print receipt" }).waitFor();
      assert.equal(
        await page.getByRole("menuitem", { name: "Cancel entry" }).count(),
        0,
      );
      await page.keyboard.press("Escape");
      for (const label of ["Salaries", "Staff", "Donors", "Attendance"])
        assert.equal(await canOpen(page, label), false, label);
      console.log(
        "PASS manager accounting edit grants exclude voids, HR and donations",
      );
      console.log(
        "PASS restricted manager cannot see stock, aid, issues or signed receipt",
      );
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: ".tools/mobile.png", fullPage: true });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await click("Sign out");
    await button("Sign in").waitFor();
    console.log(
      "PASS bootstrap, seeded AJK places, area map village, audit, deleted records, grant change, restricted manager, mobile, logout",
    );
  }
} finally {
  api.kill();
  await rm(QA_CSV_DIR, { recursive: true, force: true });
  await browser?.close();
  await server.close();
}
