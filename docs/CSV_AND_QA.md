# CSV import and export

Open **CSV import and export** above the current screen. Select a dataset and download its template. CSV files contain readable, unencrypted information. Save them in an approved private location. Open the file as UTF-8 text with comma delimiters and keep identifiers, phone numbers, CNICs and references as text in your spreadsheet.

## Import a file

1. Keep the headers in the same order. Replace the entire example row, including EXAMPLE-REMOVE. The panel lists required columns.
2. Choose a distinct source_ref for each new record, unique within the dataset. Use the same reference when retrying. A saved- reference identifies an exported record. Import creates entries. Corrections require the original module.
3. Use YYYY-MM-DD for dates, YYYY-MM for payroll, true or false for flags and integer paisa for columns ending in _paisa. The amount_pkr column accepts decimal PKR. A field containing commas, quotes or a newline needs double quotes. Double each embedded quote.
4. Upload the UTF-8 CSV, up to 1,000 rows and 2,000,000 bytes. Review the displayed records, references and errors before pressing **Confirm import**. Resolve all preview errors first.
5. Final permissions, date rules, availability, accounting and clinical checks run in the same services as manual entry. A failed write stops the file. Earlier successes remain saved. Correct and retry only unsaved rows. Attendance uses a single monthly transaction. Reopen the module to refresh its list.

## Import order and references

| Dataset | What to enter |
| --- | --- |
| districts, tehsils, villages | Create parents first. Name paths use District / Tehsil / Village / Sub-area. Omit the final part when empty. |
| patients | New child, household and initial support in one row. Use the current registration number for later clinical imports. Use Add sibling to link an existing household. |
| transfusions, consultations | Use the child's registration number. Recording completion supersedes earlier open schedules through that date. Update an existing appointment through the clinical screen. |
| lab-test-types, lab-metrics, lab-orders, lab-reports | Create the category and metrics first. Select matching original PDFs or images before the CSV. Use a vertical bar between filenames. The optional readings field contains a JSON list, for example [{"metric":"Hb (g/dL)","value":9}]. The template shows CSV quoting. Use only ranges confirmed on the external report. |
| medicines, stock-batches, issues | Use Name / Strength / Unit and append / Batch number for issues. Use in_kind for donated batches. |
| aid | Enter the registration number, account name and explicit auto_post choice. A true value can create a posted voucher. |
| blood-donors, blood-donations | Use Name / Phone for donation history. Manage assignments and linked donations on the demand screen. |
| financial-donors, donations | Use Name / Phone, or the unique donor name if there is no phone. Donations can create accounting entries. |
| accounts, expense-categories, transfers, vouchers | Create accounts and categories first. Use exact names. Transfers require two accounts and sufficient balance. Vouchers are manual expenses. |
| staff, attendance, payroll-runs | Use staff codes such as STF-0001 for attendance. Choose the matching attendance month. Payroll uploads create drafts only. |

Missing or ambiguous references block the affected row. The user needs access to the referenced directories. The desktop app saves CSV with a UTF-8 BOM and quotes cells. Formula-like text receives a protective apostrophe.

## Boundaries

Entry exports omit voided transactions, generated postings, completed payroll approvals, linked blood donations and missed or rescheduled visit history. Patient rows contain the current household and support details. Clinical media files stay in storage. Older attachments may lack original filenames. Reattach originals when importing lab reports. Historical records that refer to retired choices may require manual review.

Use the source screen for updates, linked actions, contact history, reminders, assignments, reversals, payroll adjustments, permissions, credentials, backups and licensing. Use Dashboard for the 12 read-only management reports. Use an encrypted backup for full database recovery.

## Review checklist

1. Create two appointments for different children. Record a same-day completion and verify the other child and future appointments remain unchanged.
2. Change a used metric and compare earlier readings. Check that the historical unit remains visible.
3. Import a small CSV, export it and retry the same source references. Check the audit entries and saved filename.
4. Check staff code, CNIC formatting, working-day fill, payroll lock and aid void warning with synthetic records.
5. Print the registration slip, complete patient file, transfusion log and salary slip on the target A4 printer. Verify margins and signatures. Printer and driver header settings can vary.
