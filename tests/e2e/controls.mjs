import { generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
export const QA_PUBLIC = publicKey
  .export({ format: "der", type: "spki" })
  .subarray(-32)
  .toString("hex");
export async function controls({ page, click, fill, button, credentials }) {
  await click("Administration");
  await click("Backups & license");
  await click("Back up to local");
  await page
    .getByText(/local · manual · verified/)
    .first()
    .waitFor();
  await fill("password", "example-only-222");
  await click("Recovery sheet");
  await button("Close sheet").waitFor();
  assert.equal(
    await page.locator(".paper .font-mono").evaluate((x) => x.innerText.length),
    64,
  );
  await page.emulateMedia({ media: "print" });
  assert(await page.locator(".paper").isVisible());
  await page.emulateMedia({ media: "screen" });
  await click("Close sheet");
  await page
    .locator("summary")
    .filter({ hasText: "Support diagnostics" })
    .click();
  await fill("operator", "tester");
  await fill("consent_ref", "example");
  await click("Allow local diagnostics for 15 minutes");
  await click("End consent");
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
    await page
      .locator('input[accept=".lic"]')
      .setInputFiles({
        name: "test.lic",
        mimeType: "application/octet-stream",
        buffer: bytes,
      });
    await button("Sign in").waitFor();
    await credentials("demo-admin");
    await click("Sign in");
    await page
      .getByRole("button", { name: "Administration", exact: true })
      .waitFor();
  }
  await activate(46 * 86400);
  await page.getByText(/Read-only emergency mode/).waitFor();
  assert.equal(await button("Add Districts").count(), 0);
  await click("Blood donors");
  assert.equal(await button("Add blood donor").count(), 0);
  await click("NGO Finance & HR");
  assert.equal(await button("Add account").count(), 0);
  await click("Cash book");
  assert.equal(await button("Add expense").count(), 0);
  await click("Donations");
  assert.equal(await button("Add donor").count(), 0);
  await page.evaluate(() => { window.__CLINIC__.licenseConfigured = false; });
  await click("Administration");
  await page.getByText("Activation unavailable").waitFor();
  assert.equal(await page.locator('input[accept=".lic"]').count(), 0);
  await page.evaluate(() => { window.__CLINIC__.licenseConfigured = true; });
  await click("Patient Care");
  assert.equal(await button("Register child").count(), 0);
  await page
    .locator("main button")
    .filter({ hasText: /Synthetic/ })
    .first()
    .click();
  await button("Overview").waitFor();
  assert.equal(await button("Complete file").count(), 0);
  assert.equal(await button("+ Financial Aid").count(), 0);
  assert.match(await page.locator("main h1").first().innerText(), /B\+/);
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
  await click("Administration");
  await activate(0);
  await button("Add Districts").waitFor();
  await click("Blood donors");
  await button("Add blood donor").waitFor();
  await click("Patient Care");
  await button("Register child").waitFor();
  await click("NGO Finance & HR");
  await button("Add account").waitFor();
  await click("Cash book");
  await button("Add expense").waitFor();
  await click("Donations");
  await button("Add donor").waitFor();
  console.log("PASS entry controls locked in emergency and restored after signed activation");
  await click("A4 receipt");
  await page
    .locator(".paper header")
    .filter({ hasText: "Synthetic Foundation" })
    .waitFor();
  await page.locator(".paper img").waitFor();
  await click("Close preview");
  console.log(
    "PASS encrypted backup, recovery print protection, consent, emergency history and API denials, signed reactivation and receipt branding",
  );
}
