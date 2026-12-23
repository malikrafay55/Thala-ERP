# v0.1.5 maintenance plan

Baseline c057cc3. Track implementation and verification separately. The identifiers refer to the review sections, including older issues repeated under new numbers. Use disposable synthetic clinics. Never edit released SQL, silently rewrite history, publish a release or change production settings during local verification.

## 1. Clinical correctness (domain H1–2, M3–6, L1, L4–6, L8–9 and frontend H2, L4)

- Distinguish missing allergy information from explicit negatives. Preserve entered warnings, avoid invented clinical answers and check file, intake, export and print.
- Match early completions by due date. Keep unrelated future bookings and reservations. Exercise POST, completion, CSV, replay, historical corrections and conflicting dates. Limit consultation reconciliation by provider, facility and purpose. Require matching appointment identity for independent visits.
- Use actual donor evidence for conservative availability until a dated donation is linked. Never fabricate a collection date. Test day 89/90, earlier collection, donor correction, denied access, rollback, assignment and demand totals.
- Exclude archived children from operational reports while preserving ledger history. Verify each report, CSV and KPI before and after archive. Label registered and active populations distinctly.
- Preserve previous family and lifecycle values with reasons in transactional audit. Keep incompatible units separate, support retired metric reuse and clean up duplicate seed choices without deleting historical references. Test reactivation and mixed units.

## 2. Privacy and sessions (core H5, N8, N11, historical M7, L1–3 and frontend H1, M1)

- Remove persistent browser credentials and sensitive plaintext drafts. Preserve work through a user-bound protected draft mechanism, explicit logout cleanup and idle reauthentication. Check multiple users, expiry, refresh and revoked sessions.
- Move live media encryption behind StorageService, including legacy reads, resumable conversion and restore staging. Verify pre-conversion backup, interrupted writes, wrong key, corrupted objects and byte-identical recovery before retiring plaintext. Audit retained restore copies.
- Require recovery readiness, bound sessions, review login throttling and password hashing lock duration. Verify concurrent access and denied operations.

## 3. Recovery and licensing (core N1, N3–7, N9–10, N12 and historical H1–3, M1, M3–4, M8–9, L4–6, L8–11)

- Separate daily success from safety snapshots and pending transfers. Preserve pending objects during retention. Test calendar boundaries, long outages, malformed headers, missing media, retries and bounded shutdown with large fixtures.
- Validate every known historical archive prefix against released checksums, upgrade isolated copies, and verify before swap. Exercise interruption at each rename, recovery key loss and redacted startup messages.
- Review emergency permissions and evaluation distribution with the owner. Preserve signed status and rollback history across restarts, support trusted clock recovery and audit automatic transitions. Check offline renewal, revoked status, hardware changes, key permissions and release configuration. Preserve old backup compatibility during key separation.

## 4. Finance, administration and scale (domain M1–2, M7, L2–3, L7 and historical L7, L12–15)

- Reuse ledger limits, keep integer money through aggregation, separate numeric CSV output from formula protection. Test maximum, overflow, negative presentation and reversals.
- Obtain explicit eligibility, overdraft, payroll and historical-entry rules before changing entitlements. Test posted and optional posting paths, backdating, voids, immutable approval snapshots and legacy staff codes.
- Add replay-safe intake, validated bounds and pagination with stable cursors. Measure 10,000-row fixtures, writer contention and report totals against reference queries.

## 5. Interface and import reliability (frontend M2–7, L1–12 and remaining historical UI entries)

- Protect spreadsheet text, reject lossy identifiers, preserve Urdu, explain household matching, export failed rows and retry only unsuccessful records. Bound refreshes and export calls. Verify 25 datasets, partial retries, cancellation, malformed inputs and navigation.
- Add render recovery, guard stale requests and dirty forms, label permissions and totals, improve keyboard focus, attachments, branding, search and bidirectional text. Check narrow screens, A4 output, empty responses, error messages and polling. Preserve the four workspaces and pinned controls.
- Reconcile generated contracts, accessible dialogs, admin controls and stale documentation. Keep style decisions separate from functional fixes.

## 6. Distribution and quality (build H1, M1–10, L1–10 and F1–6)

- Exercise CSV and vendor checks in CI. Pin released migrations, toolchains and action revisions. Check dependency reachability and plan database upgrades against encrypted fixtures. Record map input provenance and third-party notices. Preserve historical verification evidence.
- Separate verification, signing and publishing privileges. Require approved main ancestry, complete assets, independent installer feeds, checksums and Windows upgrade evidence. Keep offline installation available. Test clean, upgrade, rejected signature, failed backup and rollback in disposable Windows guests.
- Owner operations include repository protection, signing identity, licensing terms, repository ownership, release approval and any branch removal. Do not assume authority to perform these.

## Acceptance

Run cargo test, cargo clippy --all-targets -- -D warnings, npm run typecheck and npm run build. Record exact outcomes plus targeted HTTP, browser, migration and recovery evidence. Keep unverified paths open. Manual checks cover early completion, donor eligibility, patient chart and print, backup restore, and installed upgrade.

## Local checkpoint after the maintenance pass

No migrations added or changed. Application SQL changed. Base c057cc3. No installed application, production data, GitHub settings or release changed. No release approval implied.

### Earlier local evidence before the integration pass

- cargo test exited 0 with 62 passed and zero failures or ignored tests. The library, shell, AJK, HTTP, migration and update targets contributed 12, 1, 5, 30, 10 and 4.
- cargo clippy --all-targets -- -D warnings, npm run typecheck, npm run build and cargo fmt --all --check exited 0. Main bundle 461.71 kB. Map chunk 41.87 kB.
- cargo test -p license-gen passed one test. Signer Clippy passed. Local vendor worker tests and strict TypeScript check passed.
- Headless browser runs exited 0. Baseline produced 2 PASS lines, TEST_INTAKE 18, TEST_CSV 3 and TEST_ALL_CSV 25. These are synthetic browser checks. Installed WebView2 still needs verification.
- Confirmed day 89 hold and release on day 90 after linking a dated donation, unauthorized and conflicting submissions, distinct appointments, intake retry, lab version reactivation, missing and invalid license state simulation, offline rotation and committed restore recovery. Synthetic schema 002 archive restored under a fresh key. SQL hashes locked through 009.
- Browser state uses a launch-specific key. Explicit logout clears the session cache. The local idle limit is 15 minutes and session renewal stops after 24 hours. Legacy linked media conversion requires a successful verified backup. Retention marks expired queued jobs as superseded when a newer transfer exists and keeps the latest outstanding copy.

A repeat of the restore test hit Windows sharing violation 32 on a journal rename. The retry loop now uses asynchronous file moves and a yielding timer within the same three-second budget. The cross-key recovery, tamper, journal and revocation test passed five consecutive standalone runs after this change. The original file holder was not identified. Keep a Windows sharing violation in the installed recovery checklist.

### Follow-up implementation and checks

- Owner decisions keep Review unchanged, allow optional posting and allow negative balances under existing rules. Existing category and transfer constraints still apply. Aid and medicine entry flag unconfirmed Zakat eligibility. CSV preview flags Zakat use and unposted aid. The cash book lists negative balances by account and fund. A browser expense test checks that a negative balance is visible and reversible.
- New clinics use the lab defaults from 008 plus Other. The combined LFT/RFT category is no longer created during setup. The setup transaction audits all 8 panels and 22 metrics. Existing clinics retain their original categories and history.
- The archive regression in src-tauri/tests/contracts.rs reproduced a family remaining visible after its only child was archived. The report now requires at least one unarchived child. The test confirms seven operational reports clear for that child while stock and all four finance reports stay unchanged. Inactive and archived remain distinct.
- Clinical event lists use SQL date, patient and status filters with bounded pages. Clinical events, aid and vouchers now use seek cursors bound to the filter and signed-in user. Attachment and reading queries fetch batches. Before the cursor update, one synthetic in-memory run with 10,000 records per table took 24.26 ms for the first two 100-row transfusion pages and 39.78 ms for the corresponding voucher pages. These timings exclude desktop rendering and are not production latency estimates.
- Integer paisa formatting and parsing cover signed amounts, the safe integer boundary and invalid notation. Assistance and household report amounts use integer division and remainders. CI includes npm run format:check and tests/money.mjs. Generated bindings and map data remain outside Prettier.
- CSV lookups use indexed references. Stop and resume finish the current record, preserve source references and skip saved rows. Attendance stays atomic. The browser test pauses the first write, confirms one write before stopping, resumes, checks the two submitted names and checks both records on reimport. The 25-dataset run tests the no-voucher warning before save and a clean saved status afterward. Export failures identify the source row and leave the original data intact.
- Native modal semantics cover password and update dialogs. The mobile workflow checks named drawers, Escape and focus return. Attachment removal buttons identify the file.
- All snapshots verify live media. Repeated archive objects and transfer dependencies are deduplicated. Idle retention scans run hourly after a successful scan, with startup, daily and transfer checks and retries after lock contention. Cloud reads compare chunks and reuse a strong ETag only after a complete match on that target and ciphertext. The in-memory cache is bounded and discarded on restart. Synthetic response tests cover missing, denied, short, long and changed objects. No external provider was contacted.

- Startup key, settings and database checks live in core/startup with a fake credential store in tests. Existing data never leads to new keys or a new database; failures show a coded message and write a redacted startup-error.txt. The idle lock now hides the screen behind it, stays locked after a reload and retires the replaced session on unlock. A restored registration draft counts as unsaved work for updates. Automatic license mode changes are audited once without identifiers. The signer refuses a private key readable by other users. A browser mode (TEST_SESSION) inspects local, session, IndexedDB, cache and cookie storage after each session step and runs the built app under the packaged CSP.
- A completed check-up entered early now closes the booking it names (same doctor, facility, purpose and booked date) as well as earlier ones; later similar bookings and other doctors' bookings stay open. Transfusions already matched an early completion by due date. Contract tests cover replay, correction, a refused new next date, reservations on other bookings, donor holds on days 89 and 90, linked donations, donor correction, rollback and denied linking. Allergy tests check blank, explicit none and recorded values with confirmed warnings on the profile and both A4 outputs; the intake browser run checks the "not recorded" label.
- Dashboard KPIs and report totals are integer paisa on the wire (finance_paisa, totals_paisa) and clients format them without floating point; sums refuse to wrap or to exceed the exact JSON number range (422 AMOUNT_RANGE). A contract test compares the dashboard, income-expense, categories, utilization, ledger, balances, A4 and CSV with an independent integer sum, including -0.01, fractions, the largest accepted entry and the range boundary. Household income is parsed and shown with the paisa helpers.
- Further contract tests cover a two-child household through archive and restore, a transferred child in reports, payroll month boundaries, duplicate retries, denied access and reprint after staff edits, and Zakat for eligible, partial, self-sustaining and hidden households with unposted aid, overdraft and reversal.

- The release workflow is split into a build job without secrets, a signing job in the signing environment that compiles nothing and signs with the locked Tauri CLI, and a publication job holding the only write token. scripts/release-assets.mjs binds the tag to all three versions and the release notes, requires the tagged commit to be an ancestor of origin/main, accepts only installers signed by their own edition's key for that file and version, requires signed versions and no downgrades in both editions, seals exactly eight assets with SHA256SUMS and verifies them again before publication. tests/release.mjs covers this offline with synthetic installers, throwaway keys and a temporary repository. CI runs it and now stops on the first failing command in its multi-command step. The map generator records and can require the SHA-256 of its input archive.

### Windows integration

- The locked Rust suite passed 118 tests with no failures or ignored tests. The library, shell, AJK, contracts, migrations, recovery, startup and update targets contributed 45, 1, 5, 41, 10, 7, 3 and 6.
- A missing or inaccessible clinic root now stops credential initialization before vault access. The regression checks for zero writes. Synthetic inventory tests set directory timestamps using Windows attribute access.
- An archived object with one changed byte, identical size and the original modification time escaped the previous metadata check. Snapshots now hash encrypted bytes and only reuse verification of an identical object. The regression confirms both old and new snapshots restore, unchanged objects stay intact and damaged live files still block backup. Earlier backup performance measurements do not apply to this check.
- Headless browser checks passed for baseline, intake, CSV, all 25 datasets, sessions and UI. The UI suite covered 18 screens at both 390 and 1280 pixels, keyboard use and five synthetic A4 outputs. These checks use a browser and disposable QA backend. Packaged Windows testing remains separate.
- Preserve the existing payment and Review rules. The dashboard and report DTOs now use integer paisa. Deploy matching frontend and backend builds together. Restart any in-progress paginated reads after updating.

### Booking change for v0.1.7

The owner approved linking Record visit to the open booking by default, including early visits. Choose Change, then Not a booked visit to save a separate event and preserve the booking. Standalone API submissions without a due date still leave bookings open.

### Decisions for v0.1.6

The [API contract](API_CONTRACT.md#v016-synthetic-release-rules) records the booking, donor, reporting and payroll rules. Each open booking requires an explicit match. Donor history is preserved and discrepancies are flagged. Historical activity remains available while current assistance lists require an active child. Payroll posts on approval, locks attendance and leaves pay adjustments manual. Reprints use current staff details.

Both editions remain for synthetic testing only. See [release controls](UPDATES.md#maintenance-workflow-after-v015) for manual approvals, tag protection, repository secrets and unsigned Windows installers. Backup compatibility is unchanged for this test release.

### Remaining work and decisions before production

- Confirm payroll rules, clinical limits, inactive-child treatment and provisional donor holds with the responsible staff. Historical corrections do not replay supersession. Past cancellations, earlier supersessions and renumbered staff codes on printed slips require individual review against each clinic's records; no blanket rewrite was made.
- Startup and licensing decisions: archives carry no edition marker, so a Review backup restores into the standard edition and a standard backup restores into Review when the recovery key is entered, and Review then runs without license enforcement; decide whether restore should refuse other editions before changing anything. A forward clock jump raises the trusted high-water mark and spends grace time until a fresh grant or a signed heartbeat arrives; decide whether a bounded forward tolerance is wanted. The machine fingerprint still hashes empty output when the hardware query fails, so a transient failure looks like another computer; decide whether to retry or tolerate it. A missing clinic.db beside existing backups or media now stops startup instead of opening an empty clinic.
- Recovery decisions: each snapshot checks the encrypted content of every distinct archived object. A same-length edit with a preserved timestamp must be detected. The recovery inventory and its acknowledgement exist in the backend only; exposing them through /api/v1 and the interface, and any cleanup of old restore folders, orphan media, pre-migration copies or WebView profiles, need separate approval. The closing backup still holds the window for the whole closing snapshot (about one second per 280 MiB in a release build on test hardware).
- Validate the real Credential Manager, native startup errors, cross-edition restore, idle lock and WebView storage on disk, the packaged CSP with the PDF viewer, signing key file permissions, the journal sharing violation on Windows, native assistive technology, WebView2 printing and an Excel round trip in an isolated Windows environment.
- Users, audit logs, families and location lists still page by numeric offset (audit logs gain rows on every write, so Load more there can repeat a row). Medicine, account, donor, staff, payroll and blood donation cursors are not signed or bound to the user; every page still rechecks access. The CSV phone check is a heuristic for Pakistani numbers and may need relaxing for other datasets.
- Independent reviewers and environment-only secrets, Authenticode, the SQLCipher upgrade through sqlx 0.9 (blocked until compatible sqlx, sqlx-sqlite and libsqlite3-sys sources are available and tested against existing databases), the input archive and date behind the committed map data and its credit wording, third-party notices, licensing terms, Worker deployment tool pinning, repository ownership and installed upgrades remain open. The checks inside the workflow come from the tagged commit, so they stop mistakes but not a deliberate tag on altered source; repository settings must do that. The pinned actions matched checkout and setup-node v4.4.0, upload-artifact v4.6.2 and download-artifact v4.3.0 in the upstream repositories. The split release workflow needs a dry run on a disposable fork. No external storage or signing provider was exercised.
- Earlier verification logs under docs/M1 to docs/M8 keep the original workstation paths in captured tool output; decide whether to redact them or keep them verbatim as historical evidence.
- Mixed-unit comparisons remain blocked. No change to Review distribution or payment enforcement is requested.

### Five manual acceptance checks

1. Complete a future booking early, correct it, and check independent visits.
2. Link a synthetic collection date and check day 89 and day 90 on the donor and demand screens.
3. Check blank and confirmed allergies, encrypted draft reload, sign-out, idle lock and branded A4 output.
4. In an isolated clinic verify backup and restore across keys, sustained outage, restart and byte-identical media.
5. On disposable Windows guests verify standard MSI and NSIS upgrades and Review NSIS upgrades, signed feed selection, recovery and a single working shortcut.

### Changed files

Cumulative source inventory against c057cc3, including formatting and new files.

- .github/CODEOWNERS
- .github/dependabot.yml
- .github/workflows/ci.yml
- .github/workflows/release.yml
- .prettierignore
- Cargo.lock
- README.md
- SECURITY.md
- docs/API_CONTRACT.md
- docs/CSV_AND_QA.md
- docs/M7_OPERATIONS.md
- docs/M8/REVIEW.md
- docs/REMEDIATION.md
- docs/UPDATES.md
- package.json
- project_technical_product_brief.md
- scripts/generate-ajk-map.py
- scripts/release-assets.mjs
- src-tauri/examples/backup_timing.rs
- src-tauri/examples/bindings.rs
- src-tauri/examples/qa.rs
- src-tauri/src/core/backup/archive.rs
- src-tauri/src/core/backup/inventory.rs
- src-tauri/src/core/backup/mod.rs
- src-tauri/src/core/db/mod.rs
- src-tauri/src/core/http/mod.rs
- src-tauri/src/core/licensing/mod.rs
- src-tauri/src/core/mod.rs
- src-tauri/src/core/startup.rs
- src-tauri/src/core/storage/mod.rs
- src-tauri/src/core/storage/r2.rs
- src-tauri/src/lib.rs
- src-tauri/src/main.rs
- src-tauri/src/modules/accounting/repo.rs
- src-tauri/src/modules/accounting/service.rs
- src-tauri/src/modules/administration/repo.rs
- src-tauri/src/modules/administration/service.rs
- src-tauri/src/modules/aid/repo.rs
- src-tauri/src/modules/aid/routes.rs
- src-tauri/src/modules/aid/service.rs
- src-tauri/src/modules/alerts/repo.rs
- src-tauri/src/modules/blood_donors/repo.rs
- src-tauri/src/modules/blood_donors/routes.rs
- src-tauri/src/modules/blood_donors/service.rs
- src-tauri/src/modules/consultations/repo.rs
- src-tauri/src/modules/consultations/routes.rs
- src-tauri/src/modules/consultations/service.rs
- src-tauri/src/modules/dashboard/models.rs
- src-tauri/src/modules/dashboard/repo.rs
- src-tauri/src/modules/dashboard/service.rs
- src-tauri/src/modules/donations/repo.rs
- src-tauri/src/modules/donations/routes.rs
- src-tauri/src/modules/labs/repo.rs
- src-tauri/src/modules/labs/routes.rs
- src-tauri/src/modules/labs/service.rs
- src-tauri/src/modules/locations/repo.rs
- src-tauri/src/modules/locations/service.rs
- src-tauri/src/modules/profile/routes.rs
- src-tauri/src/modules/profile/service.rs
- src-tauri/src/modules/registration/models.rs
- src-tauri/src/modules/registration/repo.rs
- src-tauri/src/modules/registration/routes.rs
- src-tauri/src/modules/registration/service.rs
- src-tauri/src/modules/transfusions/repo.rs
- src-tauri/src/modules/transfusions/routes.rs
- src-tauri/src/modules/transfusions/service.rs
- src-tauri/tests/ajk.rs
- src-tauri/tests/contracts.rs
- src-tauri/tests/migrations.rs
- src-tauri/tests/recovery.rs
- src-tauri/tests/startup.rs
- src-tauri/tests/updates.rs
- src/App.tsx
- src/features/accounting/components/Ledger.tsx
- src/features/accounting/components/PaymentSetup.tsx
- src/features/administration/api.ts
- src/features/administration/components/Recovery.tsx
- src/features/administration/components/Updates.tsx
- src/features/administration/pages/Admin.tsx
- src/features/administration/pages/DeletedRecords.tsx
- src/features/administration/pages/Login.tsx
- src/features/administration/updates.ts
- src/features/aid/components/Assistance.tsx
- src/features/alerts/components/Queues.tsx
- src/features/blood_donors/components/Donors.tsx
- src/features/dashboard/components/Dashboard.tsx
- src/features/demand/components/Board.tsx
- src/features/donations/components/Giving.tsx
- src/features/locations/components/VillageDialogs.tsx
- src/features/locations/pages/AreaMap.tsx
- src/features/medicines/components/Medicines.tsx
- src/features/profile/api.ts
- src/features/profile/components/Details.tsx
- src/features/profile/components/Editor.tsx
- src/features/profile/components/File.tsx
- src/features/profile/pages/PatientCare.tsx
- src/features/profile/print/Print.tsx
- src/features/registration/components/fields.ts
- src/features/registration/pages/Registration.tsx
- src/features/transfusions/components/Blood.tsx
- src/index.css
- src/main.tsx
- src/shared/api/client.ts
- src/shared/api/csv.ts
- src/shared/api/generated/index.ts
- src/shared/api/money.ts
- src/shared/api/privateSession.ts
- src/shared/components/ArchiveDialog.tsx
- src/shared/components/LocationCascader.tsx
- src/shared/layout/Search.tsx
- src/shared/layout/Shell.tsx
- src/shared/layout/navigation.ts
- src/shared/ui/Attachments.tsx
- src/shared/ui/Badges.tsx
- src/shared/ui/Care.tsx
- src/shared/ui/CsvDesk.tsx
- src/shared/ui/Fields.tsx
- src/shared/ui/Finance.tsx
- src/shared/ui/FundWarning.tsx
- src/shared/ui/Gallery.tsx
- src/shared/ui/License.tsx
- src/shared/ui/Operations.tsx
- src/shared/ui/ScreenBoundary.tsx
- src/shared/ui/button.tsx
- src/shared/ui/vocab.ts
- tests/csv.mjs
- tests/e2e/controls.mjs
- tests/e2e/csv.mjs
- tests/e2e/finance.mjs
- tests/e2e/foundation.mjs
- tests/e2e/session.mjs
- tests/e2e/ui.mjs
- tests/money.mjs
- tests/paging.mjs
- tests/release.mjs
- tools/license-gen/Cargo.toml
- tools/license-gen/src/main.rs

## v0.1.7 owner decisions (defaults built until confirmed)

Recorded 22 Dec 2026. Each default lives in one named constant or clinic setting with the code comment "Owner decision Dn: default until confirmed".

| # | Question | Default built |
| --- | --- | --- |
| D1 | End date for temporary deferrals | No date stored. The donor shows "Temporarily deferred" with the reason; staff clear the deferral by hand |
| D2 | Deferred donor recorded as the actual donor of a transfusion | Warn, allow the save, write an audit note |
| D3 | Cancel booking reasons | "Transfused at another centre, no record here", "Booked by mistake", "Child moved, stopped or died", "Other (write the reason)"; a note is required for Other |
| D4 | Who may undo an approved salary month | Super Admin only, reason required, no time limit |
| D5 | Weekly off day and holiday codes | Sunday is the weekly off day; PH and OFF are not absences; salary amounts stay manual |
| D6 | What the donor copy hides | CNIC, B-Form, phone, street address, father CNIC, secondary phone, household income, verification notes, and identity documents. Owner confirmed that hepatitis B, hepatitis C and HIV results stay visible |
| D7 | Amount in words on receipts | Pakistani usage: "Rupees one lakh twenty thousand only" |
| D8 | Registration slip reminder line | Empty clinic setting; nothing printed until set |
| D9 | Separate Download PDF button | One "Print or save as PDF" button through the Windows print dialog with the suggested file name |
| D10 | Payroll print label for current staff details | Footnote: "Names and staff codes are as they are in staff records today." |
| D11 | Who may use Change donor | blood_donors full_void, which Super Admin holds |
| D12 | Hb reference line and typing range check | Empty clinic settings: no chart line and no range check until a clinician sets them |

## v0.1.7 navigation change approved by the owner

On 22 Dec 2026 the owner approved the redesigned shell from the reviewed prototype. The sidebar now has six destinations instead of the four workspaces: Today (Alerts and reminders, Dashboard), Patients (Patient list, Register child), Blood bank (Blood demand, Blood donors, Area map), Stock, Money and staff (Cash book, Attendance, Salaries, Donors, Staff, Payment setup) and Settings (Users and permissions, Backups and licence, Audit log, Deleted records, Data import and export). Every 0.1.6 screen keeps its permission rule and stays reachable. The CSV desk moved from the top of every screen to Settings, Data import and export. AGENTS.md and the UI end-to-end checks were updated in the same change.

## v0.1.7 release checkpoint

Recorded 23 Dec 2026 on branch upgrade/0.1.7 (base 90e2d31, tag v0.1.6). Release notes: [v0.1.7](releases/v0.1.7.md).

- Version 0.1.7 in package.json, package-lock.json (top level and root package), src-tauri/Cargo.toml, the thalas entry in Cargo.lock and src-tauri/tauri.conf.json. The Review configuration carries no version and is unchanged.
- Migrations 010 to 016 are released and their SHA-384 checksums are locked in `released_sql_is_immutable` with 001 to 009. Later schema changes go in 017 and up.
- 010 lab reading order and the empty LFT/RFT retirement, 011 booking cancellation, 012 attendance codes (table rebuild), 013 payroll undo (table rebuild of a referenced table), 014 change donor, 015 clinic settings, 016 audit log indexes. Each has a file-backed upgrade test on an encrypted database with rows in every touched table, ending with empty integrity and foreign key checks.
- Large synthetic clinic upgrade (3,000 children, 216,239 audit entries, 8,524 vouchers, 31,612 attendance days and more, entered through the 0.1.6 API): every table kept every row, ids and 0.1.6 column contents identical apart from the intended changes, balances identical to the paisa, one verified pre-migration copy that opens in 0.1.6 with the same data, restart applies nothing, every list shows its first page in under 2 seconds. First 0.1.7 start about 11 seconds on that clinic, later starts under 1 second (debug builds on Linux).
- Local gate on Linux: format, text guard, money, date and file name helpers, paging, CSV, release candidate and release checks, worker, Rust tests, Clippy with no warnings, type check with no binding drift, production build and the six browser end-to-end modes. CI runs the file name helper check (tests/filenames.mjs) next to the date helper check.
- Owner decisions D1 to D12 stay as recorded above. D5, D8 and D12 are clinic settings a Super Admin changes in Settings; the rest change in code once confirmed.

### Still open after v0.1.7

- Not tested on Windows: the real Tauri build and installer, `cfg(windows)` code (including opening archived objects without following reparse points), native save and open dialogs, WebView2 printing and Save as PDF, release build timings and the in-app update from 0.1.6.
- Medicines, stock batches, issues, accounts, spending kinds, blood donors, blood donations, financial donors, staff and payroll runs still page in memory after reading the full list. The alerts list is not paged on the server. The dashboard reads every area for its summary.
- The vite 8 configuration change was not included; vite stays on 7.
