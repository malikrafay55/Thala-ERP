import { generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import { canOpen, sidebar } from "./nav.mjs";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
export const QA_PUBLIC = publicKey
  .export({ format: "der", type: "spki" })
  .subarray(-32)
  .toString("hex");
/** Signed synthetic license issued `offset` seconds ago, as file bytes. */
export function signedGrant(offset) {
  const payload = JSON.stringify({
    machine_id: "demo",
    license_id: "demo",
    organization: "Synthetic Foundation",
    logo: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    modules:
      "registration profile transfusions labs consultations medicines aid demand blood_donors alerts locations dashboard donations accounting hr administration".split(
        " ",
      ),
    renewal_on: null,
    issued_at: Math.floor(Date.now() / 1000) - offset,
  });
  return Buffer.from(
    JSON.stringify({
      payload,
      signature: sign(null, Buffer.from(payload), privateKey).toString("hex"),
    }),
  );
}
export async function controls({
  page,
  click,
  fill,
  button,
  credentials,
  openArea,
}) {
  await click("Backups and licence");
  await click("Back up to this computer");
  await page
    .locator("tr")
    .filter({ hasText: "This computer" })
    .filter({ hasText: "Verified" })
    .first()
    .waitFor();
  // The recovery sheet prints like every other document, also in dark mode: white paper,
  // dark ink, and nothing of the screen behind it on the printout.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() =>
    document.documentElement.classList.contains("dark"),
  );
  await fill("password", "example-only-222");
  await click("Print recovery sheet");
  await button("Close sheet").waitFor();
  const sheet = page.locator(
    "body > [data-print-preview] [data-recovery-sheet]",
  );
  const key = await sheet.locator(".doc-key").innerText();
  assert.match(key, /^([0-9a-f]{4} ){15}[0-9a-f]{4}$/);
  const ink = () =>
    sheet.evaluate((x) => {
      const dd = x.querySelector(".doc-key");
      return [getComputedStyle(x).backgroundColor, getComputedStyle(dd).color];
    });
  assert.deepEqual(await ink(), ["rgb(255, 255, 255)", "rgb(27, 42, 45)"]);
  await page.emulateMedia({ media: "print" });
  assert(await sheet.isVisible());
  assert.deepEqual(await ink(), ["rgb(255, 255, 255)", "rgb(27, 42, 45)"]);
  for (const behind of [
    page.getByRole("heading", { name: "Backups and licence" }),
    page.getByRole("heading", { name: "Encrypted backups" }),
    page.locator("[data-print-preview] .print-toolbar"),
  ])
    assert.equal(await behind.first().isVisible(), false, behind + " printed");
  await page.emulateMedia({ media: "screen", colorScheme: "light" });
  await click("Close sheet");
  console.log(
    "PASS recovery key sheet prints on white paper with dark ink in dark mode and alone",
  );
  await page.getByRole("button", { name: /^Support diagnostics/ }).click();
  await fill("operator", "tester");
  await fill("consent_ref", "example");
  await click("Allow diagnostics for 15 minutes");
  await click("End diagnostics access");
  let token = "";
  page.on("request", (r) => {
    if (r.headers().authorization) token = r.headers().authorization;
  });
  async function activate(offset) {
    const payload = JSON.stringify({
      machine_id: "demo",
      license_id: "demo",
      organization: "Synthetic Foundation",
      logo: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      modules:
        "registration profile transfusions labs consultations medicines aid demand blood_donors alerts locations dashboard donations accounting hr administration".split(
          " ",
        ),
      renewal_on: null,
      issued_at: Math.floor(Date.now() / 1000) - offset,
    });
    const bytes = Buffer.from(
      JSON.stringify({
        payload,
        signature: sign(null, Buffer.from(payload), privateKey).toString("hex"),
      }),
    );
    const reloaded = page.waitForEvent("domcontentloaded");
    await page.locator('input[accept=".lic"]').setInputFiles({
      name: "test.lic",
      mimeType: "application/octet-stream",
      buffer: bytes,
    });
    await reloaded;
    await sidebar(page)
      .getByRole("button", { name: "Settings", exact: true })
      .waitFor();
  }
  await activate(46 * 86400);
  await page
    .getByText(/Read-only emergency mode/)
    .first()
    .waitFor();
  // Users and permissions stays listed for Super Admin in emergency mode.
  assert(await canOpen(page, "Users and permissions"));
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
  await click("Blood donors");
  assert.equal(await button("Add blood donor").count(), 0);
  await click("Payment setup");
  assert.equal(await button("Add account").count(), 0);
  await click("Cash book");
  assert.equal(await button("Add money spent").count(), 0);
  await click("Donors");
  assert.equal(await button("Add donor").count(), 0);
  await click("Deleted records");
  assert.equal(
    await page
      .locator("main button:enabled")
      .filter({ hasText: "Restore" })
      .count(),
    0,
  );
  await page.evaluate(() => {
    window.__CLINIC__.licenseConfigured = false;
  });
  await click("Backups and licence");
  await page.getByText("Activation unavailable").waitFor();
  assert.equal(await page.locator('input[accept=".lic"]').count(), 0);
  await page.evaluate(() => {
    window.__CLINIC__.licenseConfigured = true;
  });
  await click("Patients");
  // The Register child button on Patients is hidden; only the sidebar link remains.
  assert.equal(
    await page
      .locator("main")
      .getByRole("button", { name: "Register child", exact: true })
      .count(),
    0,
  );
  await page
    .locator("main tbody tr")
    .filter({ hasText: /Synthetic/ })
    .first()
    .click();
  await page.getByRole("tab", { name: "Overview" }).waitFor();
  // No print or aid entry for this role: the More menu has no Print or save PDF
  // and there is no Add menu with Financial aid.
  await page
    .locator("main")
    .getByRole("button", { name: "More", exact: true })
    .click();
  await page.getByRole("menu").waitFor();
  assert.equal(
    await page.getByRole("menuitem", { name: "Print or save PDF" }).count(),
    0,
  );
  // The menu says why printing is missing instead of leaving it out silently.
  await page
    .getByRole("menuitem", {
      name: /Printing is off in read-only emergency mode/,
    })
    .waitFor();
  assert.equal(
    await page.locator("[data-print-off]").getAttribute("aria-disabled"),
    "true",
  );
  await page.keyboard.press("Escape");
  const addMenu = page
    .locator("main")
    .getByRole("button", { name: "Add", exact: true });
  if (await addMenu.count()) {
    await addMenu.click();
    assert.equal(
      await page.getByRole("menuitem", { name: "Financial aid" }).count(),
      0,
    );
    await page.keyboard.press("Escape");
  }
  assert.match(
    await page.getByRole("region", { name: "Child summary" }).innerText(),
    /B\+/,
  );
  const host = await page.evaluate(() => window.__CLINIC__.url);
  for (const [path, method] of [
    ["patients", "POST"],
    ["outputs/receipt", "POST"],
    ["reports/ledger?format=csv", "GET"],
    ["media", "POST"],
    ["users", "POST"],
  ]) {
    const r = await page.request.fetch(host + "/" + path, {
      method,
      headers: { authorization: token },
    });
    assert.equal(r.status(), 403);
    assert.equal((await r.json()).error.code, "EMERGENCY_MODE");
  }
  await click("Backups and licence");
  await activate(0);
  await openArea("Kotli", "Kotli");
  await button("Add village").waitFor();
  await click("Blood donors");
  await button("Add blood donor").waitFor();
  await click("Patients");
  await page
    .locator("main")
    .getByRole("button", { name: "Register child", exact: true })
    .waitFor();
  await click("Payment setup");
  await button("Add account").waitFor();
  await click("Cash book");
  await button("Add money spent").waitFor();
  await click("Donors");
  await button("Add donor").waitFor();
  console.log(
    "PASS entry controls locked in emergency and restored after signed activation",
  );
  // A donation's receipt, printed from its line in the cash book.
  await click("Cash book");
  await page
    .getByRole("table", { name: /^Cash book, / })
    .locator("tbody tr")
    .filter({ has: page.locator("[data-money=in]") })
    .first()
    .getByRole("button", { name: /^More for receipt / })
    .click();
  await page.getByRole("menuitem", { name: "Print receipt" }).click();
  await page
    .locator(".paper header")
    .filter({ hasText: "Synthetic Foundation" })
    .waitFor();
  await page.locator(".paper img").waitFor();
  await click("Back");
  console.log(
    "PASS encrypted backup, recovery print protection, consent, emergency history and API denials, signed reactivation and receipt branding",
  );
}
