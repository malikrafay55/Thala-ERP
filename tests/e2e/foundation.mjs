import { QA_PUBLIC, controls } from "./controls.mjs";
import { finance } from "./finance.mjs";
import { chromium } from "playwright";
import { createServer } from "vite";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
const api = spawn("target/debug/examples/qa.exe", [], {
  env: { ...process.env, QA_PUBLIC },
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
    channel: "chrome",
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
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const fill = (name, v) => page.locator('[name="' + name + '"]').fill(v);
  const credentials = async (name) => {
    await fill("username", name);
    await fill("password", "example-only-222");
  };
  await page.goto("http://localhost:5173");
  await button("Create account").waitFor();
  await page.screenshot({ path: ".tools/setup.png" });
  await credentials("demo-admin");
  await click("Create account");
  for (const [title, name] of [
    ["Districts", "Demo District"],
    ["Tehsils", "Demo Tehsil"],
    ["Villages", "Demo Village"],
  ]) {
    await click("Add " + title);
    await fill("value", name);
    await click("Save");
    await page.getByText(name, { exact: true }).waitFor();
  }
  await page.screenshot({ path: ".tools/locations.png" });
  if (process.env.TEST_INTAKE) {
    await click("Patient Care");
    await click("Register child");
    async function register(name, sibling) {
      await fill("full_name", name);
      await fill("dob", "2018-05-10");
      await page.locator('[name="blood_group"]').selectOption("B+");
      await page
        .getByRole("combobox", { name: "District" })
        .selectOption({ label: "Demo District" });
      await page
        .getByRole("combobox", { name: "Tehsil" })
        .selectOption({ label: "Demo Tehsil" });
      await page
        .getByRole("combobox", { name: "Village" })
        .selectOption({ label: "Demo Village" });
      await fill("address", "Example Lane");
      await fill("phone", "03000000000");
      if (!sibling) {
        await click("Use webcam");
        await page.waitForFunction(
          () => document.querySelector("video")?.videoWidth > 0,
        );
        await click("Capture photo");
        await button("Remove").waitFor();
        await page
          .locator("input[type=file]")
          .nth(1)
          .setInputFiles({
            name: "synthetic.pdf",
            mimeType: "application/pdf",
            buffer: Buffer.from("%PDF-1.4 synthetic"),
          });
        await button("Remove").nth(1).waitFor();
        await fill("father_name", "Example Father");
        await fill("father_cnic", "00000-0000000-0");
        for (const [k, n] of Object.entries({
          income_pkr: 1,
          members: 4,
          earners: 1,
          affected_children: 2,
        }))
          await fill(k, String(n));
      }
      await fill("diagnosis", "Demo diagnosis");
      await click("Save registration");
      await page.getByRole("heading", { name: new RegExp(name) }).waitFor();
    }
    await register("Synthetic One", false);
    await page.waitForFunction(
      () => document.querySelector(".summary img")?.naturalWidth > 0,
    );
    await click("Transfusions");
    await click("Schedule transfusion");
    await click("Save record");
    await button("Edit due date").waitFor();
    await click("Blood Bank & Alerts");
    await click("Blood donors");
    await click("Add blood donor");
    await fill("name", "Demo blood donor");
    await fill("dob", "1990-01-01");
    await fill("gender", "Demo");
    await fill("phone", "00000000000");
    const dialog = page.locator("dialog");
    await dialog.locator("[name=blood_group]").selectOption("B+");
    for (const [name, label] of [
      ["district_id", "Demo District"],
      ["tehsil_id", "Demo Tehsil"],
      ["village_id", "Demo Village"],
    ])
      await dialog.locator("[name=" + name + "]").selectOption({ label });
    await click("Save record");
    await click("Log donation");
    await fill("donated_on", "2024-01-01");
    await click("Save record");
    await page.getByText(/Last donation 2024-01-01/).waitFor();
    await click("Change status");
    await dialog.locator("[name=status]").selectOption("temporarily_deferred");
    await fill("reason", "Demo deferral");
    await click("Save record");
    await page.getByText("temporarily deferred", { exact: true }).waitFor();
    await click("Change status");
    await dialog.locator("[name=status]").selectOption("eligible");
    await fill("reason", "Manual clearance");
    await click("Save record");
    await page.getByText("Eligible today", { exact: true }).waitFor();
    await click("Blood demand");
    await click("B+");
    await click("Assign to child");
    await click("Blood arranged");
    await page.getByText("blood arranged", { exact: true }).last().waitFor();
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
    await click("Close preview");
    await click("Alerts");
    await click("Parent contacted");
    await fill("notes", "Demo call");
    await click("Save record");
    await page.getByText(/Demo call/).waitFor();
    await click("Reschedule");
    await fill(
      "due_on",
      new Date(Date.now() + 3 * 86400000 + 18000000).toISOString().slice(0, 10),
    );
    await fill("reason", "Demo change");
    await click("Save record");
    await page.getByText(/next 7 · 1/).waitFor();
    await click("Dashboard");
    await page.getByText("30-day blood demand").waitFor();
    await click("A4 report");
    await page.locator(".paper").waitFor();
    await click("Close preview");
    const download = page.waitForEvent("download");
    await click("Download CSV");
    assert.match((await download).suggestedFilename(), /\.csv$/);
    console.log(
      "PASS M5 donor, deferral and manual clearance, demand assignment, arranged status, weekly A4, reminder history, rescheduling, dashboard and CSV",
    );
    await click("Patient Care");
    await click("Documents");
    await page.getByText("b form", { exact: true }).waitFor();
    await click("Overview");
    await click("Add sibling");
    await register("Synthetic Two", true);
    await click("Synthetic One");
    await page.getByRole("heading", { name: /Synthetic One/ }).waitFor();
    await page.getByLabel("Search patients").fill("Synthetic Two");
    await page.locator(".search button").first().click();
    await page.getByRole("heading", { name: /Synthetic Two/ }).waitFor();
    await click("Family & financials");
    await click("Edit shared household");
    await fill("father_name", "Edited Father");
    await click("Save changes");
    await page.getByText("Edited Father", { exact: true }).waitFor();
    await click("Overview");
    await click("Update support status");
    await fill("reason", "Synthetic review");
    await page.locator("[name=free_medicines]").check();
    await click("Save changes");
    await page.locator(".badge").first().waitFor();
    await click("Change lifecycle");
    await page.locator("[name=lifecycle_status]").selectOption("transferred");
    await click("Save changes");
    await page
      .locator(".summary")
      .getByText(/transferred/)
      .waitFor();
    await click("Edit child details");
    await fill("allergies", "Synthetic warning");
    await fill("reason", "Baseline correction");
    await click("Save changes");
    await page.locator(".warning").waitFor();
    await page.screenshot({ path: ".tools/m4-profile.png" });
    const saveRecord = async () => {
      await click("Save record");
      await page.locator("dialog").waitFor({ state: "hidden" });
    };
    const uploadClinical = async () => {
      await page.locator("dialog input[type=file]").setInputFiles({
        name: "demo.png",
        mimeType: "image/png",
        buffer: await page.locator("h1").first().screenshot(),
      });
      await button("Remove").waitFor();
    };
    for (const [day, due] of [
      ["2024-02-10", "2024-02-28"],
      ["2024-02-29", "2024-03-20"],
    ]) {
      await click("+ Transfusion");
      await fill("facility", "Demo Centre");
      await fill("performed_on", day);
      await fill("pre_hb", "8");
      await fill("quantity", "1");
      await page.locator("[name=group]").selectOption("A+");
      await fill("mismatch_reason", "External record checked");
      if (day.endsWith("29"))
        await page.getByText(/Suggested 2024-03-19/).waitFor();
      await fill("next_due_on", due);
      await saveRecord();
    }
    await page
      .getByText(/Next transfusion · 2024-03-20/)
      .first()
      .waitFor();
    assert.equal(
      await page.locator(".event").filter({ hasText: "Completed" }).count(),
      2,
    );
    await click("Edit due date");
    await fill("due_on", "2024-03-22");
    await fill("reason", "Changed by provider");
    await saveRecord();
    await page
      .getByText(/Next transfusion · 2024-03-22/)
      .first()
      .waitFor();
    await click("Lab reports");
    await click("Add metric");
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
      await click("+ Lab report");
      await fill("test_date", "2024-02-" + d);
      await fill("lab_name", "Demo Lab");
      await uploadClinical();
      if (d === "02") {
        await page.locator("dialog input[type=file]").setInputFiles({
          name: "demo.pdf",
          mimeType: "application/pdf",
          buffer: pdf,
        });
        await button("Remove").nth(1).waitFor();
      }
      await saveRecord();
      await button("Edit readings").first().click();
      await fill("reason", "Deferred entry");
      await page.getByLabel("Demo reading (demo)").fill(d === "01" ? "3" : "4");
      await saveRecord();
    }
    await button("View").first().click();
    await page.locator("dialog img").waitFor();
    await click("Zoom in");
    await click("Close");
    await button("View").nth(1).click();
    await page.locator('dialog iframe[src^="blob:"]').waitFor();
    await click("Zoom in");
    assert.equal(
      await page.locator("dialog iframe").evaluate((e) => e.style.width),
      "125%",
    );
    await click("Close");
    console.log(
      "PASS multi-file image and valid PDF upload, retrieval, PDF viewer and zoom control",
    );
    for (const d of ["01", "02"])
      await page.getByLabel("Compare 2024-02-" + d).check();
    await click("Compare 2–5 dates");
    await page.locator("figure").first().waitFor();
    await page.screenshot({ path: ".tools/m4-lab.png", fullPage: true });
    await click("+ Checkup");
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
    await page.getByText("Height (cm)", { exact: true }).waitFor();
    await page
      .getByText(/Next visit · 2024-04-01/)
      .first()
      .waitFor();
    await click("Documents");
    await page.getByText("prescription", { exact: true }).waitFor();
    await click("Transfusions");
    console.log(
      "PASS mismatch, suggestion, manual due, upload-only, deferred readings, comparison, zoom, consultation, growth, prescription and follow-up",
    );
    await click("Medicine stock");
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
      await page.getByText(new RegExp("Batch " + batch)).waitFor();
    }
    assert.equal(
      await page
        .locator(".event .badge")
        .filter({ hasText: "Expires within 60 days" })
        .count(),
      1,
    );
    await page.screenshot({ path: ".tools/m4-stock.png", fullPage: true });
    await click("Back to patient care");
    await click("+ Medicine");
    await fill("issued_on", previous);
    await fill("dosage0", "Synthetic directions");
    await fill("quantity0", "1");
    await fill("duration0", "5");
    await saveRecord();
    await page
      .getByText(/Batch DEMO-60/)
      .first()
      .waitFor();
    await click("Repeat Last Month's Medicines");
    await page.locator("[name=quantity0]").waitFor();
    assert.equal(await page.locator("[name=quantity0]").inputValue(), "1");
    await saveRecord();
    await page
      .getByText(/Batch DEMO-60/)
      .nth(1)
      .waitFor();
    await click("Medicine stock");
    await page
      .locator(".event .badge")
      .filter({ hasText: "Low stock" })
      .waitFor();
    await page.getByText(/DEMO-60.*0 of 2/).waitFor();
    await click("Back to patient care");
    await click("+ Medicine");
    await fill("dosage0", "Demo");
    await fill("quantity0", "1");
    await fill("duration0", "1");
    assert.equal(await page.locator("[name=funding0]").inputValue(), "in_kind");
    await saveRecord();
    await page.getByText(/Batch DEMO-61/).waitFor();
    await click("NGO Finance & HR");
    await click("Add account");
    await fill("account_name", "Demo wallet");
    await saveRecord();
    await page.getByText(/Demo wallet/).waitFor();
    await click("Patient Care");
    await click("+ Financial Aid");
    await fill("amount", "1200.05");
    await fill("recipient", "Demo recipient");
    await page.locator("[name=fund]").selectOption("zakat");
    assert.equal(await page.locator("[name=auto_post]").isChecked(), true);
    await uploadClinical();
    await saveRecord();
    await page.getByText(/Posted EXP-/).waitFor();
    await click("+ Financial Aid");
    await fill("amount", "100");
    await fill("recipient", "Demo recipient");
    await page.locator("[name=method]").selectOption("jazzcash");
    await page.locator("[name=auto_post]").uncheck();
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
    await page.locator("dialog [role=alert]").waitFor();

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
    await click("Documents");
    await page.getByText("aid receipt", { exact: true }).waitFor();
    await click("Financial aid");
    await page.screenshot({ path: ".tools/m4-aid.png", fullPage: true });
    console.log(
      "PASS M4 catalog, purchased/in-kind intake, 60/61 warnings, issuance, repeat, final unit, wallet, aid posting on/off and receipt gallery",
    );
    await page.locator("summary").click();
    for (const name of [
      "Registration slip",
      "Complete file",
      "Transfusion log",
    ]) {
      await click(name);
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
    for (const action of ["+ Medicine", "+ Financial Aid"]) {
      await button(action).focus();
      await page.keyboard.press("Enter");
      await page.locator("dialog").waitFor();
      assert.equal(
        await page
          .locator("dialog")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
        true,
      );
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({ state: "hidden" });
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
    await controls({ page, click, fill, button, credentials });
    console.log(
      "PASS camera simulation, B-Form, family, support, status, child correction, print and mobile",
    );
    console.log(
      "PASS intake, sibling linkage, direct sibling navigation and global search",
    );
  }
  await click("Administration");
  await credentials("demo-manager");
  await click("Add user");
  await click("Permissions");
  await page
    .locator(".matrix label")
    .filter({ hasText: "locations" })
    .locator("select")
    .selectOption("view");
  for (const m of ["medicines", "aid", "hr", "donations"])
    await page
      .locator(".matrix label")
      .filter({ hasText: new RegExp("^" + m, "i") })
      .locator("select")
      .selectOption("none");
  await click("Save permissions");
  await button("Save permissions").waitFor({ state: "hidden" });
  await click("Audit log");
  await page.locator(".line").first().waitFor();
  await click("Sign out");
  await credentials("demo-manager");
  await click("Sign in");
  await page.getByText("Demo Village").waitFor();
  assert.equal(await button("Administration").count(), 0);
  assert.equal(await button("Add Districts").count(), 0);
  if (process.env.TEST_INTAKE) {
    await click("Patient Care");
    await button("Medicine stock").waitFor({ state: "hidden" });
    await page
      .locator("main button")
      .filter({ hasText: /Synthetic/ })
      .first()
      .click();
    await button("Overview").waitFor();
    for (const label of [
      "Medicines",
      "Financial aid",
      "+ Medicine",
      "+ Financial Aid",
    ])
      assert.equal(await button(label).count(), 0);
    await click("Documents");
    assert.equal(
      await page.getByText("aid receipt", { exact: true }).count(),
      0,
    );
    await click("NGO Finance & HR");
    await click("Cash book");
    await page.getByText(/income · PKR 7700.55/).waitFor();
    for (const label of ["Void", "Payroll", "Staff", "Donations", "Attendance"])
      assert.equal(await button(label).count(), 0);
    console.log(
      "PASS manager accounting edit grants exclude voids, HR and donations",
    );
    await click("Blood Bank & Alerts");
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
  await click("Workspaces");
  await click("Sign out");
  await button("Sign in").waitFor();
  console.log(
    "PASS bootstrap, cascade, audit, grant change, restricted manager, mobile, logout",
  );
} finally {
  api.kill();
  await browser?.close();
  await server.close();
}
