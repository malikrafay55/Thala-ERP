# M6 NGO Finance & HR • 16 December 2026

[Windows preview](../target/preview/Thalas-M6.exe) · [42 source and test files](M6/files.txt) · [Verification log](M6/verification.txt) · [Ledger screenshot](M6/m6-ledger.png)

## Scope and behavior

- Financial donors have a separate directory, pledge period and donation history. Arrears count completed calendar months, including the starting month once it closes. The current pledge terms apply to the entire selected period. Gifts outside those dates, voids and in-kind values do not pay down arrears.
- A receipt number is assigned in the same transaction as the donation and voucher. In-kind gifts have a declared value and no cash impact. [Receipt](M6/m6-receipt.pdf) and [statement](M6/m6-statement.pdf) use the print dialog for PDF. WhatsApp text is copy-only.
- The cash book tracks cash and bank accounts by General, Sadaqah and Zakat. Account and category changes require reasons. The service rejects administrative Zakat expenses. Only full_void can append a reasoned void. Voids exclude the original entry from totals, including historical views, and preserve the voucher and source record.
- Dashboard finance cards require both donations and accounting access. Ledger, income and expense, expense by category and Zakat utilization reports use the same filters for A4 and CSV. [Monthly example](M6/m6-summary.pdf)
- Staff records include photos and monthly attendance. Payroll snapshots active staff who joined by the selected month. Attendance has no automatic salary effect. Enter adjustments before approval. Approval freezes the run and posts the net amount to General on the approval date. Voiding the posting leaves the salary sheet frozen. [Salary slip](M6/m6-salary.pdf)

## Verification

30 Rust tests passed including 4 unit, 22 contract and 4 migration tests. Zero failed or ignored. A concurrent retry test initially compared the entire HTTP envelope. It now checks identical receipt data with distinct request IDs and one voucher. The full suite passed after that correction. Clippy with warnings denied, TypeScript, generated binding drift, Vite (1,744 modules), synthetic Chrome workflows and embedded WebView2 first-run startup passed. Chrome produced four single-page A4 samples. The preview matched the native build by SHA-256.

No migration was added. Migrations 001 and 002 are unchanged. The earlier Windows previews are preserved. Close earlier versions before opening this preview. Normal launches share the installation database. The native smoke test used a temporary database and key. Use synthetic data only. Media files remain unencrypted outside the encrypted database and cancelled uploads may remain. Backup and licensing work awaits M7. No deployment or redesign.

## Deferred owner checks

1. Record cash and in-kind gifts, then compare the receipt, annual statement and account balances.
2. Review a monthly pledge across a month boundary and check arrears.
3. Try rent against Zakat and verify the rejection. Save a General expense with its bill.
4. Void the expense with a reason and reconcile the cash book, report and CSV.
5. Record attendance, adjust net pay, approve payroll and inspect the frozen sheet, General posting and slip.

M5 was verified before proceeding under the owner's authorization. Stop here for approval before M7.
