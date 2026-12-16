# Delivery and approval plan

Stage 0 stops at design review. Each numbered step below is a separate implementation task within the approved milestone. Build only that milestone and its required dependencies. Do not start the next until approved.

## Gate after every milestone

Run from repository root and record output, counts and exit codes. Require zero errors and no skipped required tests.

```sh
cargo test
cargo clippy --all-targets -- -D warnings
npm run typecheck
npm run build
```

Typecheck includes regenerated ts-rs drift detection and strict tsc --noEmit. Test each service rule with isolated in-memory SQLite fixtures and deterministic clock. Include direct denied HTTP requests, transaction rollback and audit evidence. Use temporary file databases for durability and recovery. Check desktop and narrow viewport, keyboard navigation, accessible labels and print preview where relevant. Report changed files, migration numbers or none, exact results, limitations and the five hands-on checks in each section. Failed or unavailable checks leave the gate open.

## M1 • Foundation

1. Initialize Cargo workspace, Tauri v2, portable Axum and strict Vite React, Tailwind and shadcn/ui. Implement config, errors, tracing, bindings and HTTP client.
2. Review draft and freeze initial schema as migration 001 only after approval. Seed lookup defaults and system identity transactionally. Install SQLCipher-capable pool, verified startup snapshot and LocalFsStorage.
3. Implement bootstrap, Argon2id, JWT revocation, matrix editor and atomic audit. Build four workspace shell, pinned search and backup state with explicit unavailable state until connected.
4. Deliver location cascade and permission-filtered counts. Wire empty search results until M2.

Accept when offline launch works, each pooled connection verifies required settings, failed snapshot blocks upgrade, permission changes take effect immediately and storage rejects invalid ownership. Test bootstrap race, bad credentials, failed writes and missing grants.

Manual QA • 1 launch offline • 2 sign in both roles • 3 restrict a workspace • 4 add a location hierarchy • 5 resize and inspect pinned controls.

## M2 • Child file

1. Build collapsible identity, contact, shared household and support/medical sections. Normalize search and duplicate checks. Stage webcam/photo and B-Form assets.
2. Implement atomic intake, sibling linking, family edits, lifecycle and effective support history.
3. Compose pinned profile, warnings, live age, sibling timeline and Overview, Medical, Family and Documents tabs. Enable global search and branded A4 slip and date-filtered file.

Accept when all four search keys open the intended file, concurrent registrations have distinct codes, matching CNIC and name requires acknowledgment, failed intake leaves no partial family and future entitlements do not apply early. Verify scoped outputs and support counts.

Manual QA • 1 capture a photo • 2 trigger duplicate warning • 3 add sibling and edit family • 4 change support and lifecycle • 5 print both formats.

## M3 • External care

1. Add transfusion drawer, pending schedule, completion, external center, reaction, slip, mismatch acknowledgment, interval suggestion, Hb chart and log.
2. Deliver lab catalog, orders, multi-file reports, full-screen zoom, deferred metrics and comparisons with sourced ranges.
3. Add doctor scheduling, missed/rescheduled and completed transitions, growth, prescriptions and next visits. Extend profile banner, gallery, timeline and print.

Accept when only one open transfusion exists, manual dates survive, unavailable intervals stay blank, mismatches require acknowledgment, upload alone succeeds, comparison accepts 2–5 dates and rejects mixed patients or incompatible series. Verify follow-up resolution and growth chronology.

Manual QA • 1 record mismatch • 2 edit next due • 3 zoom scan • 4 compare dated metrics • 5 reschedule then complete visit.

## M4 • Stock and assistance

1. Create medicine and consumable catalog, purchased/in-kind batches, expiry and stock views.
2. Add issue drawer, transactional conditional deduction and prior-calendar-month repeat preview.
3. Implement minimum account/category setup and posting interface. Add aid drawer, receipt scan, all methods and default-on linked expense.

Accept when concurrent final-unit requests yield one success, expired stock is blocked, day 60 warns and day 61 does not, threshold equality warns, repeated sets roll back together, and failed auto-post rolls back aid. Verify disabled toggle and Zakat denial.

Manual QA • 1 receive both sources • 2 issue final unit • 3 repeat last month • 4 inspect expiry • 5 compare aid with toggle on/off.

## M5 • Coordination and insights

1. Deliver blood donor directory, donation history, deferrals, eligible finder and location counts.
2. Build active-only eight-group grid and split view with support, date and area filters, nearest donor sorting, assignment and weekly outputs.
3. Implement four queues, contact history, rescheduling, WhatsApp copy, dashboard widget, KPIs and clinical/aid reports with A4 and CSV.

Accept when day 89 fails and day 90 passes absent deferral, backdated donations preserve latest date, concurrent assignments cannot double-book, inactive states disappear from patient queues and demand, and arranged amounts reduce remaining totals once. Test window boundaries, ml fallback and permission-filtered reports.

Manual QA • 1 defer a donor • 2 filter by tehsil • 3 advance arrangement • 4 contact and reschedule • 5 reconcile weekly sheet to dashboard.

## M6 • Finance and HR

1. Add separate financial donor directory, monthly pledges, numbered receipts, in-kind tracking and yearly statements.
2. Extend posting service to donations and payroll. Build cash/bank ledger, three funds, categories, bill attachments, append-only voids and financial dashboard/reports.
3. Build staff photos and directory, attendance grid, draft monthly salary calculations, approval and A4 slips.

Accept when duplicate submissions post once, in-kind never increases cash, restricted Zakat categories fail even through indirect actions, only authorized reasoned voids succeed once, and totals reconcile per account and fund. Verify unique attendance, net pay, frozen approval and General-only payroll.

Manual QA • 1 print receipt • 2 review pledge arrears • 3 attempt restricted expense • 4 void and reconcile • 5 approve payroll and print slip.

## M7 • Recovery and licensing

1. Complete encrypted VACUUM INTO archives, recovery print, rotation, local open/close scheduling, USB, background incremental R2 retries and optional sync folder. Live indicator amber at three days and red at seven.
2. Build Super Admin restore with tamper, wrong-key, missing-media, interruption and rollback drills.
3. Implement separate license-gen signer, activation, signed branding, trusted time, Worker/D1 heartbeat and status controls, emergency policy and signed updater. Prepare consent-gated diagnostics and vendor support audit. Keep live provisioning separate.

Accept when verified restore reproduces media and data, corrupt archives cannot replace live state, retention preserves dependencies and offline jobs never stall intake. Test wrong machine, forged license/update, rollback, grace boundary and suspension. Preserve authorized patient reads while denying writes and outputs. Check all PDF headers and heartbeat data minimization.

Manual QA • 1 print recovery key using demo data • 2 disconnect and resume cloud • 3 restore USB snapshot • 4 inspect signed branding • 5 exercise suspension and recovery.

## M8 • Release candidate

1. Seed synthetic linked households, histories, near-boundary donors, stock, finance and staff in isolated demo mode. Reject production targets.
2. Run end-to-end matrix for both roles, custom grants and emergency mode. Measure cold launch, memory, search, dashboard and backup responsiveness on 4 and 8 GB profiles. Agree workload and thresholds before testing.
3. Package NSIS and MSI for Windows 10/11 with complete offline WebView2 installer. Test disconnected clean install, upgrade, interrupted migration, restore and data preservation.

Accept when gates pass on release candidate, installer works without downloads, performance results meet agreed limits and recovery drills and known issues are documented. Require separate owner acceptance before real records or rollout.

Manual QA • 1 install offline • 2 open seeded child • 3 compare role visibility • 4 simulate license expiry • 5 upgrade and restore.
