import { DIALOG } from "./nav.mjs";
import assert from "node:assert/strict";

export async function finance({
  page,
  click,
  fill,
  saveRecord,
  uploadClinical,
}) {
  const dialog = () => page.locator(DIALOG).first();
  const choose = (k, v) =>
    page.locator(DIALOG + " [name=" + k + "]").selectOption(v);
  // Submit the open form by its button and wait for it to close.
  const submit = async (label) => {
    await dialog().getByRole("button", { name: label, exact: true }).click();
    await page.locator(DIALOG).waitFor({ state: "hidden" });
  };
  const row = (text) => page.locator("main tbody tr").filter({ hasText: text });
  // Open a row's More menu and pick an item.
  // Record toasts stay 6 s and pause while the pointer is over them, so move the
  // pointer away and let them close before reaching a row they may cover.
  const menu = async (rowLocator, item) => {
    await page.mouse.move(0, 0);
    await page.waitForFunction(
      () => !document.querySelector("[data-sonner-toast]"),
    );
    await rowLocator.getByRole("button", { name: /^More for / }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  async function pdf(open, name, title) {
    await open();
    await page.locator(".paper").filter({ hasText: title }).waitFor();
    await page.pdf({
      path: ".tools/m6-" + name + ".pdf",
      preferCSSPageSize: true,
    });
    await click("Back");
    await page.locator(".paper").waitFor({ state: "hidden" });
  }

  // Payment setup: add an account and a category, edit it, retire it.
  await click("Payment setup");
  await click("Add account");
  await fill("account_name", "ZZ Synthetic bank");
  await choose("kind", "bank");
  await saveRecord();
  await click("Add category");
  await fill("category_name", "Synthetic office");
  await saveRecord();
  await click("Edit Synthetic office");
  await fill("category_name", "Synthetic revised");
  await fill("reason", "Correction");
  await saveRecord();
  await click("Retire Synthetic revised");
  await fill("reason", "Unused");
  await submit("Retire");
  await page.getByText(/Synthetic revised/).waitFor({ state: "hidden" });
  // System categories show a lock instead of Edit and Retire.
  await row("Salaries")
    .getByRole("img", { name: /system category/ })
    .waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Edit Salaries" }).count(),
    0,
  );
  console.log(
    "PASS category create, edit and retirement, system categories locked",
  );

  // Donors: a monthly pledge behind, a donation, its receipt and the statement.
  await click("Donors");
  await click("Add donor");
  await fill("name", "Synthetic donor");
  await choose("kind", "monthly");
  await fill("pledge", "500");
  await fill("pledge_start", "2024-01-01");
  await saveRecord();
  await page.getByRole("heading", { name: "Synthetic donor" }).waitFor();
  await page.getByText(/Pledge behind by PKR/).waitFor();
  await click("Record donation");
  await fill("amount", "7700.55");
  // The receiving account has no silent default; pick the first one.
  const [source] = await choose("account_id", { index: 1 });
  await submit("Save donation");
  await pdf(
    () => menu(row("7,700.55"), "Print receipt"),
    "receipt",
    "7,700.55",
  );
  await pdf(
    () => click("Annual statement"),
    "statement",
    "Annual donation statement",
  );
  await click("Back to all donors");
  await page.getByRole("heading", { name: "Donors", exact: true }).waitFor();
  // The pledge behind is in the summary with a shortcut, and on the donor's list row.
  await page
    .locator("[data-donor-pledges]")
    .getByText("Synthetic donor", { exact: true })
    .waitFor();
  await page
    .locator("[data-donor-pledges]")
    .getByRole("button", { name: "Receive from Synthetic donor" })
    .waitFor();
  await page
    .getByRole("row", { name: "Open Synthetic donor" })
    .getByText(/^PKR [\d,.]+ behind$/)
    .waitFor();

  // Cash book: the donation is money in; a move between accounts and its cancellation.
  await click("Cash book");
  await page
    .locator("[data-money=in]")
    .filter({ hasText: /^7,700\.55$/ })
    .waitFor();
  await click("Move money between accounts");
  await choose("from_account_id", source);
  await choose("to_account_id", { label: "ZZ Synthetic bank" });
  await choose("fund_type", "general");
  await fill("amount", "23.45");
  await submit("Move money");
  await page
    .locator("[data-money=in]")
    .filter({ hasText: /^23\.45$/ })
    .waitFor();
  const out = page
    .locator("main tbody tr")
    .filter({ has: page.locator("[data-money=out]", { hasText: /^23\.45$/ }) });
  await menu(out, "Cancel entry");
  await fill("reason", "Synthetic reversal");
  await submit("Cancel entry");
  await expectCount(page.getByText(/Synthetic reversal/), 2);
  console.log("PASS paired same-fund transfer and its cancellation");

  // Money spent from Zakat on rent is refused; from General it goes below zero.
  await click("Add money spent");
  await fill("payee", "Test office");
  await fill("amount", "100000.01");
  await choose("account_id", { index: 1 });
  await dialog()
    .getByRole("button", { name: "Add category", exact: true })
    .click();
  const category = page.getByRole("dialog", {
    name: "Add category",
    exact: true,
  });
  await category
    .locator('[name="category_name"]')
    .fill("Community scholarships");
  assert(await category.locator('[name="allowed"]').isDisabled());
  await category.getByRole("button", { name: "Save category" }).click();
  await category.waitFor({ state: "detached" });
  assert.equal(
    await dialog().locator('[name="payee"]').inputValue(),
    "Test office",
  );
  assert.equal(
    await dialog().locator('[name="amount"]').inputValue(),
    "100000.01",
  );
  assert.match(
    await dialog().locator('[name="category_id"] option:checked').innerText(),
    /Community scholarships.*not from Zakat/,
  );
  await choose("category_id", { label: "Rent (not from Zakat)" });
  await choose("fund", "zakat");
  await uploadClinical();
  await dialog().getByRole("button", { name: "Save entry" }).click();
  await page.locator(DIALOG + " [role=alert]").waitFor();
  await choose("fund", "general");
  await submit("Save entry");
  await page.getByText(/Balance below zero/).waitFor();
  await row("Test office")
    .getByRole("button", { name: /^Open bill for receipt / })
    .click();
  await page.getByRole("dialog", { name: /^Bill for / }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await menu(row("Test office"), "Cancel entry");
  // A reason is required.
  await submitWithoutReason();
  await fill("reason", "Demo duplicate");
  await submit("Cancel entry");
  await page.getByText(/Cancelled on .*: Demo duplicate/).waitFor();

  // Staff with a photo, attendance, salaries.
  await click("Staff");
  await click("Add staff");
  for (const [k, v] of Object.entries({
    name: "Synthetic staff",
    phone: "00000000000",
    cnic: "0000000000000",
    address: "Demo",
    designation: "Test role",
    base: "5000",
    joined_on: "2024-02-01",
  }))
    await fill(k, v);
  await uploadClinical();
  await saveRecord();
  await row("Synthetic staff").locator("img").waitFor();
  // The saved toast offers Change, which opens the record again.
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Synthetic staff added" })
    .getByRole("button", { name: "Change" })
    .click();
  await page.getByRole("dialog", { name: "Edit Synthetic staff" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await click("Attendance");
  const day = page
    .locator('button[aria-label^="Synthetic staff, "]:enabled')
    .first();
  // Not marked, then P, A, PL, H.
  for (const word of ["Present", "Absent", "Paid leave", "Half day"]) {
    await day.click();
    assert.match(await day.getAttribute("aria-label"), new RegExp(word + "$"));
  }
  await click("Save attendance");
  await page.getByText("Attendance saved").waitFor();
  await click("Salaries");
  await click("Create draft");
  await submit("Create draft");
  await page.getByText(/Check pay for 1 half day/).waitFor();
  await menu(row("Synthetic staff"), "Adjust salary");
  await fill("allowance", "500");
  await fill("advance", "300");
  await saveRecord();
  await row("Synthetic staff").filter({ hasText: "5,200" }).waitFor();
  await click("Approve salaries");
  await page.locator(DIALOG + " input[type=checkbox]").check();
  await submit("Approve and post");
  await page
    .locator("[data-run-status]")
    .filter({ hasText: "approved" })
    .waitFor();
  await pdf(
    () => menu(row("Synthetic staff"), "Salary slip"),
    "salary",
    "5,200.00",
  );
  await click("Attendance");
  await page
    .getByText(
      /Salary for \w+ \d{4} is approved\. Undo it to change attendance\./,
    )
    .waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Save attendance" }).count(),
    0,
  );
  await click("Cash book");
  await page
    .locator("[data-money=out]")
    .filter({ hasText: /^5,200$/ })
    .waitFor();
  await page.screenshot({ path: ".tools/m6-ledger.png", fullPage: true });
  await click("Reports");
  await page.locator("[name=report]").selectOption("income-expense");
  await page
    .getByText(/2,500.55/)
    .first()
    .waitFor();
  await pdf(() => click("A4 report"), "summary", "2,500.55");
  // Undo the approval (Super Admin, reason required): attendance opens again.
  await click("Salaries");
  await click("Undo approval");
  await fill("reason", "Wrong half day");
  await submit("Undo approval");
  await click("Attendance");
  await day.click();
  await click("Save attendance");
  await page.getByText("Attendance saved").waitFor();
  console.log(
    "PASS M6 pledge arrears, donation, receipt, statement, restricted expense, bill, cancel entry, staff photo, attendance, salary adjustment, approval, slip, ledger, financial dashboard and salary undo",
  );

  async function submitWithoutReason() {
    await dialog().getByRole("button", { name: "Cancel entry" }).click();
    await dialog().getByText("Write why it is being cancelled.").waitFor();
  }
}

async function expectCount(locator, n) {
  for (let i = 0; i < 50; i++) {
    if ((await locator.count()) === n) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(await locator.count(), n);
}
