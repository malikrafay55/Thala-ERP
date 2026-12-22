// Patients list (DataTable), shared form sheet, confirm dialog and image viewer.
// Seeds a few synthetic children with every next-transfusion state, then checks
// the list, the status Tabs, the row menu, Save on screen in a long sheet,
// plain-word field errors and the viewer. M3A_SHOTS=<dir> keeps review shots.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { navTo, searchPatient } from "./nav.mjs";

const DAY = 86400000;
const karachiDay = (offset) =>
  new Date(Date.now() + 18000000 + offset * DAY).toISOString().slice(0, 10);

export async function exercisePatients({ page, browser, api, raw, village }) {
  // A synthetic portrait drawn in the browser (no real photo anywhere).
  const easel = await browser.newPage();
  await easel.setContent(
    '<div id="p" style="width:160px;height:160px;background:#d9cbbd;display:grid;place-items:end center;overflow:hidden">' +
      '<svg width="160" height="160" viewBox="0 0 160 160"><circle cx="80" cy="62" r="30" fill="#8a6a52"/>' +
      '<path d="M24 160c4-38 28-56 56-56s52 18 56 56z" fill="#3f6f73"/></svg></div>',
  );
  const portrait = await easel.locator("#p").screenshot();
  await easel.close();
  const upload = await raw("POST", "/media", {
    multipart: {
      purpose: "photo",
      owner_kind: "patient",
      file: { name: "portrait.png", mimeType: "image/png", buffer: portrait },
    },
  });
  assert(upload.ok(), "photo upload " + upload.status());
  const photo = (await upload.json()).data.id;

  const register = (name, father, group, media_ids = []) =>
    api("POST", "/patients", {
      patient: {
        full_name: name,
        dob: "2017-06-01",
        gender: "female",
        blood_group: group,
        b_form: null,
        village_id: village.id,
        address: "Synthetic street",
        phone: "03001112233",
        secondary_phone: null,
        lifecycle_status: "active",
        status_date: "2024-01-01",
        status_note: null,
        diagnosis: "Beta thalassemia major",
        diagnosed_on: null,
        diagnosis_center: null,
        previous_treatments: null,
        allergies: null,
        hep_b: null,
        hep_c: null,
        hiv: null,
        splenectomy: null,
        clinical_notes: null,
        extra_data: null,
      },
      family: {
        father_name: father,
        father_cnic: null,
        father_alive: true,
        occupation: null,
        work_details: null,
        mother_name: null,
        mother_occupation: null,
        income_paisa: 1000000,
        members: 5,
        earners: 1,
        affected_children: 1,
        housing: "rented",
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
      confirm_duplicate: true,
      media_ids,
    });
  const book = (child, due_on) =>
    api("POST", "/transfusions", { patient_id: child.id, due_on });
  const stop = async (child, status) => {
    const r = await raw("POST", "/patients/" + child.id + "/lifecycle", {
      headers: { "if-match": child.updated_at },
      data: {
        lifecycle_status: status,
        status_date: karachiDay(-1),
        status_note: "Synthetic",
      },
    });
    assert(r.ok(), "lifecycle " + r.status() + " " + (await r.text()));
  };
  const overdue = await register(
    "Ayesha Synthetic Bibi",
    "Synthetic Father Akram",
    "A+",
    [photo],
  );
  await book(overdue, karachiDay(-3));
  const today = await register(
    "Zainab Synthetic Noor",
    "Synthetic Father Tariq",
    "O+",
  );
  await book(today, karachiDay(0));
  const later = await register(
    "Hamza Synthetic Ali",
    "Synthetic Father Imran",
    "B-",
  );
  await book(later, karachiDay(9));
  const moved = await register(
    "Maryam Synthetic Khan",
    "Synthetic Father Saleem",
    "AB+",
  );
  await book(moved, karachiDay(-20));
  await stop(moved, "transferred");
  const died = await register(
    "Bilal Synthetic Raza",
    "Synthetic Father Javed",
    "O-",
  );
  await stop(died, "deceased");

  await navTo(page, "Patient list");
  const table = page.getByRole("table", { name: "Patients" });
  const row = (name) => table.locator("tbody tr").filter({ hasText: name });
  await row("Ayesha Synthetic Bibi").waitFor();
  const cells = async (name) =>
    (await row(name).innerText()).replace(/\s+/g, " ");
  assert.match(
    await cells("Ayesha Synthetic Bibi"),
    /Overdue 3 days Was due \d{1,2} \w{3} \d{4}/,
  );
  assert.match(
    await cells("Ayesha Synthetic Bibi"),
    /Father Synthetic Father Akram/,
  );
  assert.match(await cells("Zainab Synthetic Noor"), /Due today/);
  assert.match(await cells("Hamza Synthetic Ali"), /In 9 days/);
  assert.match(await cells("Maryam Synthetic Khan"), /Transferred.*Stopped/);
  assert.doesNotMatch(await cells("Maryam Synthetic Khan"), /Overdue|Was due/);
  assert.match(await cells("Bilal Synthetic Raza"), /Deceased.*Stopped/);
  // The red overdue words and the muted Stopped use the theme's status colours.
  const colour = (loc) => loc.evaluate((e) => getComputedStyle(e).color);
  assert.notEqual(
    await colour(row("Ayesha Synthetic Bibi").getByText(/^Overdue 3 days$/)),
    await colour(row("Hamza Synthetic Ali").getByText(/^In 9 days$/)),
  );
  // The photo comes through the media API; children without one show initials.
  await page.waitForFunction(() =>
    [...document.querySelectorAll("table tbody tr")].some(
      (tr) =>
        tr.textContent.includes("Ayesha Synthetic Bibi") &&
        tr.querySelector("img")?.naturalWidth > 0,
    ),
  );
  assert.equal(await row("Zainab Synthetic Noor").locator("img").count(), 0);
  assert.match(await row("Zainab Synthetic Noor").innerText(), /^ZN/);
  // No pills or badges on the list.
  assert.equal(await table.locator(".pill, .badge, .pills").count(), 0);
  // Reg no column reads in tabular figures.
  assert.equal(
    await row("Ayesha Synthetic Bibi")
      .locator("td")
      .nth(1)
      .locator("span")
      .evaluate((e) => getComputedStyle(e).fontVariantNumeric),
    "tabular-nums",
  );
  // Status Tabs use the server filter.
  const tabs = page.getByRole("tablist", { name: "Status" });
  const filterBy = async (label, lifecycle) => {
    const response = page.waitForResponse(
      (r) =>
        r.url().includes("/patients?") &&
        (lifecycle
          ? r.url().includes("lifecycle=" + lifecycle)
          : !r.url().includes("lifecycle=")),
    );
    await tabs.getByRole("tab", { name: label, exact: true }).click();
    await response;
    await table.locator("tbody tr").first().waitFor();
  };
  await filterBy("Deceased", "deceased");
  await row("Bilal Synthetic Raza").waitFor();
  assert.equal(await table.locator("tbody tr").count(), 1);
  await filterBy("Transferred", "transferred");
  await row("Maryam Synthetic Khan").waitFor();
  assert.equal(await table.locator("tbody tr").count(), 1);
  await filterBy("Active", "active");
  await row("Ayesha Synthetic Bibi").waitFor();
  assert.equal(await row("Bilal Synthetic Raza").count(), 0);
  await filterBy("All", "");
  await row("Bilal Synthetic Raza").waitFor();
  // Sorting by next transfusion puts the overdue child first and stopped ones last.
  await table.getByRole("button", { name: "Next transfusion" }).click();
  const order = (
    await table.locator("tbody tr td:first-child").allInnerTexts()
  ).map((t) => t.replace(/\s+/g, " "));
  const at = (name) => order.findIndex((t) => t.includes(name));
  assert(at("Ayesha Synthetic") < at("Zainab Synthetic"), order.join(", "));
  assert(at("Zainab Synthetic") < at("Hamza Synthetic"), order.join(", "));
  assert(at("Hamza Synthetic") < at("Maryam Synthetic"), order.join(", "));
  assert(at("Hamza Synthetic") < at("Bilal Synthetic"), order.join(", "));
  // Search narrows the rows; a miss says so in plain words.
  await page.getByLabel("Filter patient list").fill("Zainab Synthetic");
  await row("Zainab Synthetic Noor").waitFor();
  await row("Ayesha Synthetic Bibi").waitFor({ state: "detached" });
  await page.getByLabel("Filter patient list").fill("");
  await row("Ayesha Synthetic Bibi").waitFor();
  // Keyboard: Enter on a row opens the profile.
  await row("Hamza Synthetic Ali").focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: /Hamza Synthetic Ali/ }).waitFor();
  await navTo(page, "Patient list");
  // Row menu: Open, Record visit (opens the transfusion form), Delete for admins.
  await page
    .getByRole("button", { name: "More for Zainab Synthetic Noor" })
    .click();
  const items = await page.getByRole("menuitem").allInnerTexts();
  assert.deepEqual(
    items.map((t) => t.trim()),
    ["Open", "Record visit", "Delete"],
  );
  await page.getByRole("menuitem", { name: "Record visit" }).click();
  const visit = page.getByRole("dialog", { name: "Record visit" });
  await visit.waitFor();
  await page.keyboard.press("Escape");
  await visit.waitFor({ state: "hidden" });
  await navTo(page, "Patient list");
  // Stopped children are not offered Record visit.
  await page
    .getByRole("button", { name: "More for Bilal Synthetic Raza" })
    .click();
  assert.equal(
    await page.getByRole("menuitem", { name: "Record visit" }).count(),
    0,
  );
  await page.keyboard.press("Escape");
  console.log(
    "PASS patients list: photo or initials, father, overdue in red with the was-due date, due today, Stopped for moved and deceased children, status Tabs on the server filter, sort, search, Enter opens, row menu with Record visit",
  );

  // A long form sheet keeps Save on screen at laptop heights; empty required
  // fields get a plain sentence under them.
  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    await navTo(page, "Blood donors");
    await page.getByRole("button", { name: "Add blood donor" }).click();
    const sheet = page.locator("[data-form-sheet]");
    await sheet.waitFor();
    const save = sheet.getByRole("button", { name: "Save record" });
    const body = sheet.locator("[data-sheet-body]");
    const box = await save.boundingBox();
    assert(
      box && box.y >= 0 && box.y + box.height <= viewport.height,
      "Save on screen at " + viewport.width + "x" + viewport.height,
    );
    assert(
      await body.evaluate((b) => b.scrollHeight > b.clientHeight),
      "the long form scrolls inside the sheet",
    );
    await body.evaluate((b) => b.scrollTo(0, b.scrollHeight));
    const after = await save.boundingBox();
    assert.equal(Math.round(after.y), Math.round(box.y), "Save stays pinned");
    await save.click();
    const first = sheet.locator(".field-error").first();
    await first.waitFor();
    assert.equal(await first.innerText(), "Enter full name.");
    assert.equal(
      await sheet
        .locator("[aria-invalid=true]")
        .first()
        .evaluate((e) => e === document.activeElement),
      true,
      "focus goes to the first field that needs attention",
    );
    // Typing clears that field's sentence.
    await sheet.locator("[name=name]").fill("Synthetic donor typing");
    assert.equal(
      await sheet.locator("[name=name]").getAttribute("aria-invalid"),
      null,
    );
    await page.keyboard.press("Escape");
    const discard = page.getByRole("alertdialog", {
      name: "Discard unsaved changes?",
    });
    await discard.waitFor();
    await discard.getByRole("button", { name: "Discard" }).click();
    await sheet.waitFor({ state: "detached" });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  console.log(
    "PASS form sheet: Save visible and pinned at 1366x768 and 1280x720 in a long form, plain-word field errors, focus to the first, unsaved-changes confirm",
  );

  // The child's photo opens in the viewer from Documents: title, zoom, Download.
  const hit = await searchPatient(page, "Ayesha Synthetic");
  await hit.click();
  await page.getByRole("heading", { name: /Ayesha Synthetic Bibi/ }).waitFor();
  await page.getByRole("tab", { name: /^Documents/ }).click();
  await page
    .getByRole("button", { name: /^Open portrait\.png/ })
    .first()
    .click();
  const viewer = page.locator("[data-image-viewer]");
  await viewer.locator("img").waitFor();
  assert.equal(
    await viewer.getByRole("heading").first().innerText(),
    "portrait.png",
  );
  await page.keyboard.press("+");
  await viewer.getByText("125%").waitFor();
  await viewer.getByRole("button", { name: "Zoom out" }).click();
  await viewer.getByText("100%").waitFor();
  const saved = page.waitForResponse(
    (r) =>
      /\/media\/[^/]+\/save$/.test(r.url()) && r.request().method() === "POST",
  );
  await viewer.getByRole("button", { name: "Download" }).click();
  assert((await saved).ok(), "download through the backend save dialog");
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });
  console.log(
    "PASS image viewer: title, keyboard zoom, Download through POST /media/{id}/save, Escape closes",
  );

  if (process.env.M3A_SHOTS) await reviewShots(page);
}

let mode = "light";
async function shots(page, name, prepare) {
  const root = process.env.M3A_SHOTS;
  await prepare();
  // Toasts from earlier steps would cover the page.
  await page
    .locator("[data-sonner-toast]")
    .first()
    .waitFor({ state: "detached", timeout: 8000 })
    .catch(() => {});
  assert.equal(
    await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    ),
    mode === "dark",
    name + " in " + mode,
  );
  await page.waitForTimeout(450);
  await mkdir(join(root, mode), { recursive: true });
  await page.screenshot({ path: join(root, mode, name + ".png") });
}

/** Review screenshots at 1366x768 in both themes. */
async function reviewShots(page) {
  for (mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await page.setViewportSize({ width: 1366, height: 768 });
    await navTo(page, "Patient list");
    await page
      .getByRole("table", { name: "Patients" })
      .locator("img")
      .first()
      .waitFor();
    await page.waitForLoadState("networkidle");
    await shots(page, "patients-list", async () => {});
    await page
      .getByRole("button", { name: "More for Ayesha Synthetic Bibi" })
      .click();
    await shots(page, "patients-row-menu", async () => {});
    await page.keyboard.press("Escape");
    await page
      .getByRole("tablist", { name: "Status" })
      .getByRole("tab", { name: "Deceased" })
      .click();
    await page.getByText("Bilal Synthetic Raza").waitFor();
    await shots(page, "patients-deceased-tab", async () => {});
    await page
      .getByRole("tablist", { name: "Status" })
      .getByRole("tab", { name: "All" })
      .click();
    await page
      .getByRole("button", { name: "More for Ayesha Synthetic Bibi" })
      .click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("alertdialog").waitFor();
    await shots(page, "delete-with-reason", async () => {});
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Cancel" })
      .click();
    await navTo(page, "Blood donors");
    await page.getByRole("button", { name: "Add blood donor" }).click();
    const sheet = page.locator("[data-form-sheet]");
    await sheet.waitFor();
    await shots(page, "form-sheet", async () => {});
    await sheet.getByRole("button", { name: "Save record" }).click();
    await sheet.locator(".field-error").first().waitFor();
    await shots(page, "form-sheet-errors", async () => {});
    await sheet.locator("[name=name]").fill("Synthetic donor typing");
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog").waitFor();
    await shots(page, "confirm-dialog", async () => {});
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Discard" })
      .click();
    await sheet.waitFor({ state: "detached" });
    const hit = await searchPatient(page, "Ayesha Synthetic");
    await hit.click();
    await page
      .getByRole("heading", { name: /Ayesha Synthetic Bibi/ })
      .waitFor();
    await page.getByRole("button", { name: "Documents", exact: true }).click();
    await page
      .getByRole("button", { name: "View", exact: true })
      .first()
      .click();
    await page.locator("[data-image-viewer] img").waitFor();
    await shots(page, "image-viewer", async () => {});
    await page.keyboard.press("Escape");
  }
  await page.emulateMedia({ colorScheme: "light" });
}
