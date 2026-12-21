# CSV import and export

Open **CSV import and export** above the current screen. Select a dataset and download its template. CSV files contain readable, unencrypted information. Save them in an approved private location. Open the file as UTF-8 text with comma delimiters and keep identifiers, phone numbers, CNICs and references as text in your spreadsheet.

## Import a file

1. Keep the headers in the same order. Replace the entire example row, including EXAMPLE-REMOVE. The panel lists required columns.
2. Choose a distinct source_ref for each new record, unique within the dataset. Use the same reference when retrying. A saved- reference identifies an exported record. Import creates entries. Corrections require the original module.
3. Use YYYY-MM-DD for dates, YYYY-MM for payroll, true or false for flags and integer paisa for columns ending in _paisa. The amount_pkr column accepts decimal PKR. A field containing commas, quotes or a newline needs double quotes. Double each embedded quote.
4. Upload the UTF-8 CSV, up to 1,000 rows and 2,000,000 bytes. In Excel use Save As, **CSV UTF-8 (Comma delimited)**. A file in another encoding, such as Excel's plain "CSV (Comma delimited)" or "Unicode Text", is refused before preview because Urdu and accented letters could change. Review the displayed records, references and errors before pressing **Confirm import**. Each row shows the spreadsheet line it starts on. Resolve all preview errors first.
   - Phone numbers must keep their leading 0. A ten-digit number starting with 1-9, which is what a spreadsheet leaves after dropping the 0, is refused (financial donors outside Pakistan are exempt when their country is given).
   - CNIC and B-Form need 13 digits, with or without dashes. Scientific notation such as 1.23451E+12 is refused.
   - In a file without a UTF-8 byte order mark, text containing ?? or a lone ? is refused as possibly lost letters.
   - Extra empty columns at the end of rows, a leading apostrophe on an identifier and quotes inside an unquoted cell are accepted.
5. Final permissions, date rules, availability, accounting and clinical checks run in the same services as manual entry. A failed write stops the file. Earlier successes remain saved. Correct the file and upload it again: rows saved earlier show **Already imported** and are skipped. Attendance uses a single monthly transaction. Reopen the module to refresh its list.
6. For multi-row imports outside attendance, choose **Stop after current record** to finish the current write. Choose **Confirm import** again to save the remaining valid rows. Closing the panel clears the preview. Use **Export unsaved rows** first when you need a retry file. Keep source references intact and reattach any files. If the column count is wrong, correct the original file.
7. Check Zakat eligibility warnings and the no-voucher warning before confirming. A warning alone does not prevent saving. A payment without a voucher does not update the cash book. Review negative balances in Cash Book by account and fund.

## Import order and references

| Dataset | What to enter |
| --- | --- |
| districts, tehsils, villages | Create parents first. Name paths use District / Tehsil / Village / Sub-area. Omit the final part when empty. |
| patients | New child, household and initial support in one row. Use the current registration number for later clinical imports. Use Add sibling to link an existing household. |
| transfusions, consultations | Use the child's registration number. For early transfusions include the exact existing due_on to reconcile that booking. A matching next_due_on preserves an existing booking. Conflicting dates require review. Check-ups supersede schedules through completion only for matching doctor, facility and purpose. Update an existing appointment through the clinical screen. |
| lab-test-types, lab-metrics, lab-orders, lab-reports | Create the category and metrics first. Select matching original PDFs or images before the CSV. Use a vertical bar between filenames. The optional readings field contains a JSON list, for example [{"metric":"Hb (g/dL)","value":9}]. The template shows CSV quoting. Use only ranges confirmed on the external report. |
| medicines, stock-batches, issues | Use Name / Strength / Unit and append / Batch number for issues. Use in_kind for donated batches. |
| aid | Enter the registration number, account name and explicit auto_post choice. A true value can create a posted voucher. |
| blood-donors, blood-donations | Use Name / Phone for donation history. Manage assignments and linked donations on the demand screen. Until a matching donation is linked, an actual donor has a provisional 90-day availability hold from the transfusion date. This does not record an inferred collection. |
| financial-donors, donations | Use Name / Phone, or the unique donor name if there is no phone. Donations can create accounting entries. |
| accounts, expense-categories, transfers, vouchers | Create accounts and categories first. Use exact names. Transfers require two accounts and sufficient balance. Vouchers are manual expenses. |
| staff, attendance, payroll-runs | Use staff codes such as STF-0001 for attendance. Choose the matching attendance month. Payroll uploads create drafts only. |

Missing or ambiguous references block the affected row. The user needs access to the referenced directories. The desktop app saves CSV with a UTF-8 BOM and quotes cells. Formula-like text receives a protective apostrophe.

## Boundaries

Entry exports omit voided transactions, generated postings, completed payroll approvals, linked blood donations and missed or rescheduled visit history. Patient rows contain the current household and support details. Clinical media files stay in storage. Older attachments may lack original filenames; their export names read unnamed- followed by the first eight characters of the file ID. Reattach originals when importing lab reports. If one record cannot be exported, nothing is written and the message names its position and saved- reference only. Historical records that refer to retired choices may require manual review.

Use the source screen for updates, linked actions, contact history, reminders, assignments, reversals, payroll adjustments, permissions, credentials, backups and licensing. Use Dashboard for the 12 read-only management reports. Use an encrypted backup for full database recovery.

## Review checklist

1. Create two appointments for different children. Record a same-day completion and verify the other child and future appointments remain unchanged.
2. Change a used metric and compare earlier readings. Check that the historical unit remains visible.
3. Import a small CSV, export it and retry the same source references. Check the audit entries and saved filename.
4. Check staff code, CNIC formatting, working-day fill, payroll lock and aid void warning with synthetic records.
5. Print the registration slip, complete patient file, transfusion log and salary slip on the target A4 printer. Verify margins and signatures. Printer and driver header settings can vary.
