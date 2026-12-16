# M5 coordination and reports • 15 December 2026

[Windows preview](../target/preview/Thalas-M5.exe) · [Changed source files](M5/files.txt) · [Verification](M5/verification.txt) · [Arrangement view](M5/m5-board.png) · [Weekly sheet](M5/m5-weekly.pdf)

Close older previews before opening. Normal launches share the installation's encrypted database, credential and separate media. Use synthetic data only. No new migration. Prior binaries and the Stage 0 schema draft are unchanged.

## Blood Bank & Alerts

- Blood donors stores the directory and dated history. Enter a previous donation through Log donation. The latest recorded date controls the 90-day calendar rule. Deferrals need manual clearance. Readiness is a coordination filter only. No medical suitability is determined.
- Blood demand includes active children, their latest effective support and open schedules. The 7, 14 and 30-day presets include overdue visits, today and the endpoint. Custom dates are inclusive. Missing and ml-only histories count as one estimated bag. Unit quantities round up. District and tehsil narrow the child cohort. Matching donors across areas remain available, with nearby donors first.
- Gross demand includes arranged visits. Remaining demand excludes them. Ready donors count unassigned donors and eligible commitments inside the selection once. A reserved donor is unavailable to another child. Deferrals and cooldown release tentative commitments. A lifecycle exit or group correction clears outstanding arrangements.
- Alerts covers active patient appointments, unresolved missed visits, open lab orders and inventory-wide stock warnings. A replacement checkup keeps its predecessor and contact history. Copy actions prepare text locally without sending.
- Dashboard shows authorized counts and demand, clinical and support reports, A4 preview and UTF-8 CSV. Stock and population are current snapshots. Completed services and assistance use the selected month. Finance integrations follow in M6.

## Deferred owner checks

1. Log a donation, defer a donor and verify the finder after manual clearance.
2. Filter a group by area and compare all active children with transfusion support.
3. Assign a donor, mark blood arranged and compare gross and remaining demand.
4. Record parent contact, reschedule and inspect the new date and contact history.
5. Reconcile the weekly sheet with the seven-day board and inspect the dashboard report exports.

The owner approved M4, deferred manual checks and explicitly authorized proceeding directly to M6 after verification. No deployment, licensing, backup or design work.

All 26 Rust tests passed with zero failed or ignored. Strict Clippy, TypeScript with binding drift check, Vite, synthetic Chrome flows and a hidden WebView2 first-run smoke check passed. The embedded preview matched the build by SHA-256. Native testing used a disposable database. Manual checks remain deferred.
