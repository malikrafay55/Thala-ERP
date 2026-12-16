# M3 external care • 15 December 2026

[Windows preview](../target/preview/Thalas-M3.exe) · [Changed source files](M3/files.txt) · [Command output](M3/verification.txt)

Close earlier previews first. Use synthetic records only. The unsigned development preview shares the normal M2 app-local database, credentials and media. The smoke run uses a disposable encrypted database. M1 and M2 binaries were left untouched. No migration added. Existing 001 and 002 already cover these records. The Stage 0 draft remains separate.

## Patient file

- Transfusions supports a planned visit and completion with external facility, actual date, group difference acknowledgment, quantity, reactions, slips and an optional existing donor ID. Planned and actual donors stay separate. Assignment and donor registration belong to M5. The interval uses the entered date and latest strictly earlier completion. Blank leaves the child unscheduled. Revising the open date preserves the next date originally reported at completion.
- Lab reports supports orders, categories, multiple scans, optional readings at entry or later, and comparison of 2–5 distinct dates in one category. Use Add metric first to define a measurement and its exact unit from the external report. No preset ranges. Only enter limits with a source when confirmed applicable to this child. Staff determine applicability. The system does not infer it. Missing readings stay blank.
- Checkups supports scheduled, missed, rescheduled and completed visits, growth observations, provider notes and prescriptions. A follow-up creates a linked appointment. Rescheduling preserves the earlier entry.
- The profile includes a permission-filtered gallery, activity, summary and A4 history. Date filters apply to clinical event dates, including linked document index entries. Identity documents use upload dates. The banner uses the latest recorded pre-transfusion Hb. Clinical information records external care only.

## Verification and limits

16 Rust tests passed, zero failed or ignored. The four unit, eight HTTP/storage and four file-backed tests include rollback, stale revision, mismatch acknowledgment, interval boundaries, order linking, comparison limits and units, read restrictions, growth chronology, corrections and catalog retirement. Clippy with warnings denied, strict TypeScript and generated binding drift detection, Vite build, Chrome workflow, native build and hidden WebView2 startup passed.

The hidden launch checks first-run setup. It does not test normal credentials, WebView2 PDF rendering, real printers or a deployed installation. Chrome exercises the viewer and zoom controls. PDF rendering depends on the host viewer. Files are checked for signatures and hashes, not fully parsed for safety. Media bytes are outside SQLCipher and remain unencrypted. Canceled staging may leave files. License enforcement and independent backup/recovery remain M7 work.

The clinical lists retain numeric offset cursors. Matching create retries reuse the same record and return its current state after later changes. The existing profile-based print payload is retained. Corrections beyond the dedicated UI actions and catalog retirement are API-only. No live data, medical guidance, deployments, redesign or later milestones.

## Owner checks

1. Enter a synthetic transfusion with a different group. Confirm a reason is required and the saved log shows the acknowledgment.
2. Complete a second dated transfusion, override the suggested interval and revise the pending date. Check the banner and date-filtered A4 log.
3. Save a lab report with only an image and PDF. Open each from the gallery, zoom and close using Escape.
4. Define a metric and unit, enter readings for two dates and compare them. Verify blank readings and flags only for supplied applicable ranges.
5. Mark a checkup missed, reschedule and complete it with weight, height, prescription and follow-up. Verify growth, activity, next visit and the complete file.

Await M3 owner approval before M4.
