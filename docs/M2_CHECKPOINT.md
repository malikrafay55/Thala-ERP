# M2 handoff • 15 December 2026

[Windows preview](../target/preview/Thalas-M2.exe) · [Source inventory](M2/files.txt) · [Test evidence](M2/verification.txt)

## Before opening

Use synthetic data only. Close M1 first. This unsigned development build shares M1's app-local clinic.db, media folder and Windows credential. Opening an existing M1 installation runs a verified pre-migration snapshot and applies [migration 002](../src-tauri/migrations/002_media_checksum.sql). It replaces the incorrectly typed checksum column, enforces checksum format and protects stored file identities. 001 is unchanged. The old binary cannot read the new migration history. Do not downgrade or remove the Windows credential. Automatic recovery and independent backup rotation are scheduled for M7.

## What changed

The Rust registration and profile slices provide atomic child, family and support intake, registration numbers, normalized duplicate checks, linked households, profile search, audited edits, lifecycle and effective support history. Axum handles multipart uploads, authorization, one-time linking and verified retrieval through StorageService. The encrypted snapshot uses its linked media rows as a manifest and verifies the referenced files in place. It is not a standalone media archive.

React now offers four intake sections, cascading areas, webcam or file photos, B-Form, ID and referral attachments, direct sibling navigation, current status, warnings, profile tabs, activity and support history. Print templates show current details plus a date-filtered history and a document index. Uploaded scans remain in the gallery. Clinical Hb and next-visit values await M3. Preview branding stays fixed until signed licensing in M7.

## Validation

- cargo test passed 12 tests across 4 unit, 4 HTTP/storage integration and 4 file-backed migration checks. Zero failed or ignored. Coverage includes concurrent requests through the single-connection memory fixture, rollback, sibling propagation, permissions, invalid and future dates, document authorization, failed media verification, upgrade preservation and checksum immutability.
- cargo clippy --all-targets -- -D warnings, npm run typecheck including ts-rs drift detection, and npm run build all exited 0.
- Headless Chrome with a synthetic camera exercised capture, a synthetic upload, registration, sibling navigation, search, corrections, shared family edits, lifecycle, support changes, print previews, responsive layout and manager restrictions. The synthetic upload tests transport and linking, not full PDF parsing. PDFs were rendered and checked at A4 size. [Slip](M2/Registration%20slip.pdf) · [Complete file](M2/Complete%20file.pdf) · [Desktop](M2/m2-profile.png) · [Mobile](M2/m2-phone.png)
- Native startup testing uses a disposable encrypted database. Real camera permissions, real printer output and normal workstation credentials still need owner testing. Storage checks file signatures and hashes. Media files are separate from SQLCipher and are not individually encrypted. Unlinked staged uploads may remain on disk after cancellation. No live records, deployments or M3 implementation.

## Five owner checks

1. Close M1, start M2 offline, sign in and create a synthetic district, tehsil and village if needed.
2. Register a synthetic child with a test image or webcam and a sample B-Form. Restart and open the record via registration number, name, father and phone.
3. Check the duplicate warning. Add a sibling, edit the shared household and confirm both profiles reflect the change.
4. Record a support change and lifecycle update. Verify history, warnings and manager permissions.
5. Inspect the document gallery and print a slip and date-filtered file. Check A4 pagination and exclusion of household finances from the slip.

Await M2 approval before M3.
