// Settings screens (0.1.7 M6): users and permissions with the last Super Admin
// refusal, audit log area filter and readable entries, clinic settings save,
// lab category retire, and review screenshots of each screen in both themes
// (M6_SHOTS=<dir>).
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { navTo, waitHome } from "./nav.mjs";

const PASSWORD = "example-only-222";

/** Adds a user through the Add user dialog on Users and permissions. */
export async function addUser(page, name, role = "manager") {
  await page.getByRole("button", { name: "Add user", exact: true }).click();
  const d = page.getByRole("dialog", { name: "Add user" });
  await d.locator("[name=username]").fill(name);
  await d.locator("[name=password]").fill(PASSWORD);
  await d.locator("[name=role]").selectOption(role);
  await d.getByRole("button", { name: "Add user", exact: true }).click();
  await d.waitFor({ state: "hidden" });
  await page
    .locator("main tbody tr")
    .filter({ hasText: name })
    .first()
    .waitFor();
}

/** Opens a user's row menu item. */
export async function userAction(page, name, item) {
  await page
    .getByRole("button", { name: "More for " + name, exact: true })
    .click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** Sets a Manager's permission levels by area label, then saves. */
export async function setPermissions(page, name, levels) {
  await userAction(page, name, "Permissions");
  const sheet = page.getByRole("dialog", { name: "Permissions for " + name });
  for (const [area, level] of levels)
    await sheet.getByLabel(area, { exact: true }).selectOption(level);
  await sheet.getByRole("button", { name: "Save permissions" }).click();
  await sheet.waitFor({ state: "hidden" });
}

const row = (page, name) =>
  page.locator("main tbody tr").filter({ hasText: name }).first();

export async function exerciseSettings({ page, api }) {
  const me = await api("GET", "/auth/me");
  const self = me.user.username;

  // Users and permissions.
  await navTo(page, "Users and permissions");
  await page.getByRole("heading", { name: "Users and permissions" }).waitFor();
  await page.getByRole("heading", { name: "What each role can do" }).waitFor();
  await addUser(page, "m6-clerk");
  // The only active Super Admin cannot demote or turn off their own sign-in.
  await userAction(page, self, "Change role");
  let d = page.getByRole("dialog", { name: "Change role for " + self });
  await d.getByRole("button", { name: "Change role" }).click();
  await d.getByText("This is the last active Super Admin").waitFor();
  await d.getByRole("button", { name: "Cancel" }).click();
  await d.waitFor({ state: "hidden" });
  await userAction(page, self, "Turn off sign-in");
  d = page.getByRole("alertdialog", { name: /^Turn off sign-in for/ });
  await d.getByRole("button", { name: "Turn off sign-in" }).click();
  await d.getByText("This is the last active Super Admin").waitFor();
  await d.getByRole("button", { name: "Cancel" }).click();
  await d.waitFor({ state: "hidden" });
  assert.equal(
    (await api("GET", "/users")).find((u) => u.username === self).role,
    "super_admin",
  );
  // Permissions in plain words, never module codes.
  await userAction(page, "m6-clerk", "Permissions");
  const sheet = page.getByRole("dialog", { name: "Permissions for m6-clerk" });
  await sheet.getByLabel("Staff, attendance and salaries").waitFor();
  const words = await sheet.innerText();
  for (const code of [/\bHr\b/, /\bAid\b/, /\bfull_void\b/, /\bblood_donors\b/])
    assert.doesNotMatch(words, code);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await sheet.waitFor({ state: "hidden" });
  await setPermissions(page, "m6-clerk", [
    ["Staff, attendance and salaries", "none"],
  ]);
  const clerk = (await api("GET", "/users")).find(
    (u) => u.username === "m6-clerk",
  );
  assert.equal((await api("GET", "/users/" + clerk.id)).permissions.hr, "none");
  // Change role, reset password, turn off sign-in.
  await userAction(page, "m6-clerk", "Change role");
  d = page.getByRole("dialog", { name: "Change role for m6-clerk" });
  await d.locator("[name=role]").selectOption("super_admin");
  await d.getByRole("button", { name: "Change role" }).click();
  await d.waitFor({ state: "hidden" });
  await row(page, "m6-clerk").filter({ hasText: "Super Admin" }).waitFor();
  await userAction(page, "m6-clerk", "Reset password");
  d = page.getByRole("dialog", { name: "Reset password for m6-clerk" });
  await d.locator("[name=new_password]").fill("example-only-444");
  await d.getByRole("button", { name: "Reset password" }).click();
  await d.waitFor({ state: "hidden" });
  await userAction(page, "m6-clerk", "Turn off sign-in");
  d = page.getByRole("alertdialog", { name: /^Turn off sign-in for m6-clerk/ });
  await d.getByRole("button", { name: "Turn off sign-in" }).click();
  await d.waitFor({ state: "hidden" });
  await row(page, "m6-clerk").filter({ hasText: "Turned off" }).waitFor();
  console.log(
    "PASS users: add, plain-word permissions, change role, reset password, turn off sign-in, last Super Admin refusal shown",
  );

  // Audit log: area filter and readable entries.
  await navTo(page, "Audit log");
  const table = page.getByRole("table", { name: "Audit log" });
  // Wait for real entries, not the loading placeholder rows.
  await table
    .locator("tbody tr")
    .filter({ hasText: /\d{4}, \d{1,2}:\d{2} (am|pm)/ })
    .first()
    .waitFor();
  const headers = (await table.locator("thead th").allInnerTexts()).map((t) =>
    t.trim(),
  );
  assert.deepEqual(headers, [
    "Date and time",
    "Action",
    "Area",
    "By",
    "Details",
  ]);
  const all = await table.locator("tbody").innerText();
  assert.doesNotMatch(all, /#[0-9a-f]{8}/, "no raw ids");
  assert.doesNotMatch(all, /\b(CREATE|UPDATE|STATUS_CHANGE|VENDOR_SUPPORT)\b/);
  assert.doesNotMatch(all, /Record Record/);
  assert.match(all, /\d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} (am|pm)/);
  const filterTo = async (area) => {
    const loaded = page.waitForResponse((r) =>
      new RegExp("audit-logs\\?.*area=" + area).test(r.url()),
    );
    await page.locator("#audit-area").selectOption(area);
    await loaded;
  };
  await filterTo("staff");
  await filterTo("sign_in");
  // Wait until the table shows the sign-in page, then every row must be Sign-in.
  await page.waitForFunction(() => {
    const cells = Array.from(
      document.querySelectorAll(
        'table[aria-label="Audit log"] tbody tr td:nth-child(3)',
      ),
    );
    return (
      cells.length > 0 &&
      cells.every((c) => c.textContent?.trim() === "Sign-in")
    );
  });
  const signIns = await api("GET", "/audit-logs?area=sign_in&limit=100");
  assert(signIns.every((e) => e.module === "auth"));
  await page.locator("#audit-area").selectOption("");
  console.log(
    "PASS audit log: Date and time / Action / Area / By / Details, Area filter returns only that area, no raw ids or codes",
  );

  // Clinic settings: Hb guides off by default, save with a reason.
  await navTo(page, "Clinic settings");
  await page.getByRole("heading", { name: "Clinic settings" }).waitFor();
  assert.equal(
    await page.locator("#hb-ref-on").getAttribute("aria-checked"),
    "false",
  );
  assert.equal(
    await page.locator("#hb-check-on").getAttribute("aria-checked"),
    "false",
  );
  await page.getByRole("button", { name: "Edit name and logo" }).click();
  const branding = page.getByRole("dialog", { name: "Centre name and logo" });
  await branding
    .getByLabel("Organisation name")
    .fill("Synthetic Community Centre");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    canvas.getContext("2d").fillRect(0, 0, 16, 16);
    return canvas.toDataURL().split(",")[1];
  });
  await branding.locator("input[type=file]").setInputFiles({
    name: "centre.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await branding
    .getByLabel("Reason for change")
    .fill("Synthetic branding check");
  await branding.getByRole("button", { name: "Save branding" }).click();
  await branding.waitFor({ state: "detached" });
  await page.locator('[title="Synthetic Community Centre"]').first().waitFor();
  await page.reload();
  await page.locator('[title="Synthetic Community Centre"]').first().waitFor();
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('img[alt="Organization logo"]')).some(
      (img) => img.naturalWidth === 16,
    ),
  );
  await navTo(page, "Clinic settings");
  console.log("PASS centre name and PNG logo persist after reload");
  await page.locator("#weekly-off").selectOption("friday");
  await page.locator("#slip-reminder").fill("Bring this slip to every visit.");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.getByText("Write why these settings are changing.").waitFor();
  await page.locator("#settings-reason").fill("Synthetic clinic schedule");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Clinic settings saved" })
    .waitFor();
  const settings = await api("GET", "/clinic-settings");
  assert.equal(settings.weekly_off, "friday");
  assert.equal(settings.slip_reminder, "Bring this slip to every visit.");
  assert.equal(settings.hb_reference_g_dl, null);
  await page.reload();
  // Home is the landing screen since 0.1.10.
  await waitHome(page);
  await navTo(page, "Clinic settings");
  await page.getByRole("heading", { name: "Clinic settings" }).waitFor();
  assert.equal(await page.locator("#weekly-off").inputValue(), "friday");
  await api("PUT", "/clinic-settings", {
    settings: { weekly_off: "sunday", slip_reminder: "" },
    reason: "Back to the synthetic default",
  });
  console.log(
    "PASS clinic settings: weekly off and slip reminder saved with a reason, Hb guides off by default",
  );

  // Lab tests: an in-use category explains why it stays; an empty one retires.
  await navTo(page, "Lab tests");
  await page.getByRole("heading", { name: "Lab tests", exact: true }).waitFor();
  // Each category is one row; its readings open on click, and Retire is hidden
  // while it has readings.
  await page.getByRole("button", { name: "Rename CBC", exact: true }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Retire CBC", exact: true }).count(),
    0,
    "CBC with readings shows no Retire",
  );
  assert.equal(
    await page.getByRole("button", { name: "Add reading to CBC" }).count(),
    0,
    "readings start collapsed",
  );
  const cbcRow = page.getByRole("button", { name: /^CBC \d+ readings?$/ });
  assert.equal(await cbcRow.getAttribute("aria-expanded"), "false");
  await cbcRow.click();
  assert.equal(await cbcRow.getAttribute("aria-expanded"), "true");
  await page.getByRole("button", { name: "Add reading to CBC" }).waitFor();
  await page
    .getByText(/Retire its readings first|cannot be retired/)
    .first()
    .waitFor();
  await page.getByRole("button", { name: "Add category" }).first().click();
  d = page.getByRole("dialog", { name: "Add lab category" });
  await d.locator("[name=name]").fill("Synthetic empty panel");
  await d.getByRole("button", { name: "Add category" }).click();
  await d.waitFor({ state: "hidden" });
  const retire = page.getByRole("button", {
    name: "Retire Synthetic empty panel",
  });
  await retire.waitFor();
  assert(await retire.isEnabled());
  await retire.click();
  d = page.getByRole("dialog", { name: "Retire Synthetic empty panel?" });
  await d.locator("[name=reason]").fill("Created by mistake");
  await d.getByRole("button", { name: "Retire category" }).click();
  await d.waitFor({ state: "hidden" });
  await retire.waitFor({ state: "detached" });
  assert(
    !(await api("GET", "/lab-test-types?limit=100")).some(
      (t) => t.name === "Synthetic empty panel",
    ),
  );
  // Adding the same name again brings the retired category back and says so.
  await page.getByRole("button", { name: "Add category" }).first().click();
  d = page.getByRole("dialog", { name: "Add lab category" });
  await d.locator("[name=name]").fill("Synthetic empty panel");
  await d.getByRole("button", { name: "Add category" }).click();
  await d.waitFor({ state: "hidden" });
  await page
    .getByText("Brought back the retired Synthetic empty panel.")
    .first()
    .waitFor();
  await retire.waitFor();
  console.log(
    "PASS lab tests: in-use category shows why Retire is off, empty category retired with a reason, adding it again brings it back with a note",
  );

  if (process.env.M6_SHOTS) await reviewShots(page, self);
}

/** Review screenshots of every Settings screen and key states, 1366x768, both themes. */
async function reviewShots(page, self) {
  const root = process.env.M6_SHOTS;
  let mode = "light";
  const shot = async (name) => {
    await page
      .locator("[data-sonner-toast]")
      .first()
      .waitFor({ state: "detached", timeout: 8000 })
      .catch(() => {});
    await page.waitForTimeout(450);
    await mkdir(join(root, mode), { recursive: true });
    await page.screenshot({ path: join(root, mode, name + ".png") });
  };
  const settle = async (heading) => {
    await page
      .getByRole("heading", { name: heading, exact: true })
      .first()
      .waitFor();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => window.scrollTo(0, 0));
  };
  for (mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await page.setViewportSize({ width: 1366, height: 768 });
    await navTo(page, "Users and permissions");
    await settle("Users and permissions");
    await shot("users");
    await page
      .getByRole("button", { name: "More for m6-clerk", exact: true })
      .click();
    await shot("users-row-menu");
    await page.keyboard.press("Escape");
    await userAction(page, self, "Change role");
    let d = page.getByRole("dialog", { name: "Change role for " + self });
    await d.getByRole("button", { name: "Change role" }).click();
    await d.getByText("This is the last active Super Admin").waitFor();
    await shot("users-last-admin-refusal");
    await d.getByRole("button", { name: "Cancel" }).click();
    await d.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Add user", exact: true }).click();
    await shot("users-add-dialog");
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(200);
    await shot("users-role-summary");
    await page.evaluate(() => window.scrollTo(0, 0));
    await navTo(page, "Backups and licence");
    await settle("Backups and licence");
    await page
      .locator("main tbody tr")
      .filter({ hasNotText: "Loading" })
      .first()
      .waitFor();
    await shot("backups");
    await page.getByRole("button", { name: /^Backup destinations/ }).click();
    await page.getByRole("button", { name: /^Support diagnostics/ }).click();
    await page
      .getByRole("button", { name: /^Backup destinations/ })
      .scrollIntoViewIfNeeded();
    await shot("backups-destinations-open");
    await page
      .getByRole("button", { name: /^Support diagnostics/ })
      .scrollIntoViewIfNeeded();
    await shot("backups-diagnostics-open");
    await page.getByRole("button", { name: /^Backup destinations/ }).click();
    await page.getByRole("button", { name: /^Support diagnostics/ }).click();
    await navTo(page, "Audit log");
    await settle("Audit log");
    await page
      .getByRole("table", { name: "Audit log" })
      .locator("tbody tr")
      .first()
      .waitFor();
    await shot("audit-log");
    await page.locator("#audit-area").selectOption("staff");
    await page.waitForLoadState("networkidle");
    await shot("audit-log-area-staff");
    await page.locator("#audit-area").selectOption("");
    await navTo(page, "Deleted records");
    await settle("Deleted records");
    await shot("deleted-records");
    await navTo(page, "Clinic settings");
    await settle("Clinic settings");
    await shot("clinic-settings");
    await page.locator("#hb-ref-on").click();
    await page.locator("#hb-check-on").click();
    await page.locator("#settings-reason").fill("x");
    await page.locator("#hb-ref").fill("40");
    await page.getByRole("button", { name: "Save settings" }).click();
    await page.getByText(/Enter the Hb reference line/).waitFor();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await shot("clinic-settings-hb-on-error");
    await page.reload();
    await navTo(page, "Lab tests");
    await settle("Lab tests");
    await shot("lab-tests");
    await page.getByRole("button", { name: /^CBC \d+ readings?$/ }).click();
    await shot("lab-tests-open");
    await page.getByRole("button", { name: "Add reading to CBC" }).click();
    await shot("lab-tests-add-reading");
    await page.keyboard.press("Escape");
    await navTo(page, "Data import and export");
    await settle("Data import and export");
    await shot("data-import-export");
    await page.getByRole("button", { name: /^Account menu/ }).click();
    await page
      .getByRole("menuitem", { name: "Change password", exact: true })
      .click();
    await page.getByRole("dialog", { name: "Change password" }).waitFor();
    await shot("change-password");
    await page.keyboard.press("Escape");
  }
  // Smallest supported desktop: every Settings screen fits 1280x720 without
  // sideways scrolling.
  mode = "fit-1280";
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const [screen, name] of [
    ["Users and permissions", "users"],
    ["Backups and licence", "backups"],
    ["Audit log", "audit-log"],
    ["Deleted records", "deleted-records"],
    ["Clinic settings", "clinic-settings"],
    ["Lab tests", "lab-tests"],
    ["Data import and export", "data-import-export"],
  ]) {
    await navTo(page, screen);
    await settle(screen);
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert.equal(wide, false, screen + " scrolls sideways at 1280x720");
    await shot(name);
  }
  await page.setViewportSize({ width: 1366, height: 768 });
}
