# M4 medicines and financial assistance • 15 December 2026

[Windows preview](../target/preview/Thalas-M4.exe) · [40 source and test files](M4/files.txt) · [Verification output](M4/verification.txt)

Close older previews first. The unsigned development preview shares the installation's normal M3 database, credentials and media directory. M1–M3 binaries were preserved. No migration was added. Existing migrations 001 and 002 already cover batches, issues, assistance, accounts, categories and immutable vouchers. No deployment or M5 work.

## Workflows and decisions

- **Patient Care → Medicine stock** supports medicines and consumables, whole dispensing units, purchase and in-kind intake, threshold edits and retirement when no balance remains. Once a batch exists, item name, strength and unit stay fixed for historical accuracy. Use N/A for a consumable without strength or size.
- The counter excludes expired units. Expiry is inclusive in Karachi time. A batch expiring today is usable today. Backdating cannot bypass current expiry or precede receipt. Low stock includes equality with the threshold. The 60-day warning includes today through day 60 for positive balances.
- **+ Medicine** records the signed-in issuer, date, batch, dosage, quantity, duration and funding. Donated stock uses in-kind funding. Purchased stock uses General or Zakat. Repeat uses the month before the target month and opens a review before saving. Staff can remove lines or change batches for the same medicine. Any rejected line rolls back the whole set.
- **NGO Finance & HR → Payment setup** provides cash and bank accounts, a category list and the Patient Support Zakat switch for authorized accounting editors. Bank transfer, JazzCash and EasyPaisa use bank-type accounts. Add a named wallet account here if needed. Master maintenance beyond these controls is available via the API.
- **+ Financial Aid** stores PKR as integer paisa. Auto-post starts on and creates a single immutable expense under Patient Support. A denied or failed post rolls back aid, receipt links and audit changes together. No manual posting authority is granted. Voucher numbers are visible only with accounting read access. Turning the toggle off records assistance without a voucher. No beneficiary eligibility rule was inferred from family tier or support badges.
- Profile activity, gallery and date-filtered print honor module grants. The complete file includes both histories. The registration slip and transfusion log omit them. Drawer retries reuse a submission key while the same form stays open. After a restart or closing the drawer, check history before entering a payment again.

## Evidence and limits

23 Rust tests passed, zero failed or ignored. Four unit tests, fifteen integration tests and four migration/recovery tests include seven new M4 tests. Concurrent final-unit requests returned one success and one conflict in memory and in file-backed SQLCipher. Other checks include month boundaries, rollback, duplicate submissions, filter-bound pagination, denied permissions, receipt ownership, four payment methods, Zakat restrictions and immutable vouchers. Clippy, typecheck including generated bindings, and Vite build passed.

Chrome used synthetic fixtures with the isolated Axum QA server. It exercised the previous milestones, M4 workflows, a lost payment response and retry, restricted manager, mobile keyboard navigation, receipt gallery and print output. [Stock](M4/m4-stock.png) · [Aid](M4/m4-aid.png) · [Phone](M4/m4-phone.png) · [Complete file](M4/Complete%20file.pdf)

Use synthetic data only. Media files, including signed receipts, remain separate from SQLCipher and unencrypted. Canceled or failed submissions can leave staged files. Backup and licensing controls remain scheduled for M7. Full accounting, ledger and void screens belong to M6. Normal workstation credentials, physical printers and live operational use were not tested.

## Five owner checks

1. Create a synthetic item and receive one purchased and one donated batch.
2. Issue the last unit of a batch and verify it cannot be issued again.
3. Record a previous-calendar-month issue, review Repeat Last Month's Medicines and verify the resulting deductions.
4. Compare day 60 and day 61, an expired batch and a balance equal to the low threshold.
5. Save synthetic assistance with a receipt and auto-post on, then off. Verify only the first has a voucher. With Patient Support Zakat disabled, verify a Zakat auto-post fails without saving aid.

Await M4 approval before M5.

The embedded Windows build passed hidden WebView2 startup through first-run setup using a disposable encrypted database. The copied preview matched the built executable by SHA-256.
