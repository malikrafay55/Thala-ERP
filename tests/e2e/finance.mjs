import { DIALOG } from "./nav.mjs";
import assert from "node:assert/strict";

export async function finance({
  page,
  click,
  fill,
  saveRecord,
  uploadClinical,
}) {
  const choose = (k, v) =>
    page.locator(DIALOG + " [name=" + k + "]").selectOption(v);
  async function pdf(label, name, title) {
    await click(label);
    await page.locator(".paper").filter({ hasText: title }).waitFor();
    await page.pdf({
      path: ".tools/m6-" + name + ".pdf",
      preferCSSPageSize: true,
    });
    await click("Close preview");
  }
  await click("Payment setup");
  await click("Add account");
  await fill("account_name", "ZZ Synthetic bank");
  await choose("kind", "bank");
  await saveRecord();
  await click("Add category");
  await fill("category_name", "Synthetic office");
  await saveRecord();
  const row = page.locator(".event").filter({ hasText: "Synthetic office" });
  await row.getByRole("button", { name: "Edit" }).click();
  await fill("category_name", "Synthetic revised");
  await fill("reason", "Correction");
  await saveRecord();
  await page
    .locator(".event")
    .filter({ hasText: "Synthetic revised" })
    .getByRole("button", { name: "Retire" })
    .click();
  await fill("reason", "Unused");
  await saveRecord();
  await page.getByText(/Synthetic revised/).waitFor({ state: "hidden" });
  console.log("PASS category create, edit and retirement");
  await click("Donors");
  await click("Add donor");
  await fill("name", "Synthetic donor");
  await choose("kind", "monthly");
  await fill("pledge", "500");
  await fill("pledge_start", "2024-01-01");
  await saveRecord();
  await page.getByText(/shortfall PKR/).waitFor();
  await click("Record donation");
  await fill("amount", "7700.55");
  // The receiving account has no silent default; pick the first one.
  const [source] = await choose("account_id", { index: 1 });
  await saveRecord();
  await pdf("A4 receipt", "receipt", "7,700.55");
  await pdf("Annual statement", "statement", "Annual donations");
  await click("Cash book");
  await page
    .locator("td.income")
    .filter({ hasText: /PKR 7,700\.55/ })
    .waitFor();
  await click("Transfer between accounts");
  await choose("from_account_id", source);
  await choose("to_account_id", { label: "ZZ Synthetic bank" });
  await choose("fund_type", "general");
  await fill("amount", "23.45");
  await saveRecord();
  await page.locator("td.transfer_in").filter({ hasText: "23.45" }).waitFor();
  await page.locator("td.transfer_out").filter({ hasText: "23.45" }).waitFor();
  await page
    .locator("tr")
    .filter({ has: page.locator("td.transfer_out") })
    .getByRole("button", { name: "Void" })
    .click();
  await fill("reason", "Synthetic reversal");
  await saveRecord();
  await page
    .locator("tr.voided")
    .filter({ hasText: "Synthetic reversal" })
    .nth(1)
    .waitFor();
  console.log("PASS paired same-fund transfer and reversal");
  await click("Add expense");
  await fill("payee", "Test office");
  await fill("amount", "100000.01");
  await choose("category_id", { label: "Rent (No Zakat)" });
  await choose("fund", "zakat");
  await uploadClinical();
  await click("Save record");
  await page.locator(DIALOG + " [role=alert]").waitFor();
  await choose("fund", "general");
  await saveRecord();
  await page.getByText(/Negative balances to review/).waitFor();
  await click("Bill 1");
  await page.locator('iframe[title="Attached bill"]').waitFor();
  await page
    .locator(".scroll-table tbody tr")
    .filter({ hasText: "Test office" })
    .getByRole("button", { name: "Void" })
    .click();
  await fill("reason", "Demo duplicate");
  await saveRecord();
  await page.getByText(/Voided: Demo duplicate/).waitFor();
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
  await page.getByAltText("Staff photo").waitFor();
  await click("Attendance");
  await page
    .locator("select[aria-label^='Synthetic staff']")
    .first()
    .selectOption("half_day");
  await click("Save attendance");
  await page.getByText("Attendance saved").waitFor();
  await click("Salaries");
  await click("Create draft");
  await saveRecord();
  await page.getByText(/Check pay for 1 half day/).waitFor();
  await click("Adjust salary");
  await fill("allowance", "500");
  await fill("advance", "300");
  await saveRecord();
  await page
    .getByText(/Net PKR 5,200.00/)
    .first()
    .waitFor();
  await click("Approve and post payroll");
  await page.locator(DIALOG + " input[type=checkbox]").check();
  await click("Approve & Post Payroll");
  await page.getByText(/\(approved\), Net/).waitFor();
  await pdf("Salary slip", "salary", "5,200.00");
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
    .locator("td.expense")
    .filter({ hasText: /PKR 5,200\.00/ })
    .waitFor();
  await page.screenshot({ path: ".tools/m6-ledger.png", fullPage: true });
  await click("Dashboard");
  await page.locator("[name=report]").selectOption("income-expense");
  await page
    .getByText(/2,500.55/)
    .first()
    .waitFor();
  await pdf("A4 report", "summary", "2,500.55");
  // Undo the approval (Super Admin, reason required): attendance opens again.
  await click("Salaries");
  await click("Undo approval");
  await fill("reason", "Wrong half day");
  await page
    .locator(DIALOG)
    .getByRole("button", { name: "Undo approval" })
    .click();
  await page.locator(DIALOG).waitFor({ state: "hidden" });
  await click("Attendance");
  await page
    .locator("select[aria-label^='Synthetic staff']")
    .first()
    .selectOption("present");
  await click("Save attendance");
  await page.getByText("Attendance saved").waitFor();
  console.log(
    "PASS M6 pledge arrears, donation, receipt, statement, restricted expense, bill, void, staff photo, attendance, salary adjustment, approval, slip, ledger, financial dashboard and salary undo",
  );
}
