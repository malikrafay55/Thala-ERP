# M1 handoff • 15 December 2026

[Source and configuration inventory](files.txt) lists 66 added files. The Stage 0 originals are unchanged. The only active migration is [001_initial_schema.sql](../../src-tauri/migrations/001_initial_schema.sql), with 39 application tables. Never edit it. Add migration 002 for the next schema change. No M2 implementation has started.

## Launch

Open [Thalas-M1.exe](../../target/preview/Thalas-M1.exe) on this PC. This unsigned x64 debug preview embeds the frontend and requires the installed WebView2 runtime. A console may appear. Use synthetic data only. Create the first Super Admin with a 3–64 character username using letters, digits, dot, dash or underscore and a 12–128 byte password. There are no default credentials. Losing this password can lock you out. The database lives in the app-local org.thalas.desktop directory with its key in Windows Credential Manager. Do not remove the key. Recovery wrapping and backups are pending M7. Preview SHA-256 is 6CC560EAEDC0F2CC2F4847C67A4A2673780D53D3837E15C69A8EE77B406CDA1D.

## Verification

[Captured output](verification.txt) covers all four mandatory gates, Chrome workflow and native startup. All returned exit 0. Eight Rust tests passed, zero failed or ignored. Clippy passed with warnings denied. Strict TypeScript plus generated binding comparison passed. Vite built 1,699 modules. SQLCipher, WAL, timeout, foreign keys, contention, checksum rejection, pre-migration copy verification, blocked migration on a broken reference, setup denial, authorization, rollback, sessions and storage ownership were exercised.

Chrome used an isolated in-memory Axum server with test accounts. Screenshots show [setup](setup.png), [desktop](locations.png) and [mobile](mobile.png). The hidden WebView2 check proved the embedded frontend reached first-run setup using a disposable encrypted file. It did not provision the normal Windows credential or test a normal user restart. Clean-machine deployment and low-memory profiling remain M8.

## Five owner checks

1. Launch offline, create a test Super Admin, close, reopen and sign in.
2. Create a Manager in Administration. Verify the Manager cannot open user administration.
3. Add a district, tehsil and village. Check that retiring a linked district is blocked.
4. Change the Manager's locations grant to view. Sign in again and verify edit controls disappear. Check the audit log as Super Admin.
5. Narrow the window. Check workspace navigation, pinned search and both backup labels.

## Implementation notes

- GET /api/v1/setup returns a boolean. POST requires a one-time shell bootstrap secret in X-Setup and an Idempotency-Key UUID. Server accepts the first administrator only. Bearer sessions expire after 30 minutes. Initial lookup rows are audited under the bootstrap administrator.
- GET /users/{id} returns user plus effective permissions. Edits send the returned updated_at in If-Match. M1 uses numeric offset cursors. Opaque filter-bound cursors, universal ETag emission and full replay semantics from the target contract remain to be implemented. Location retirement preserves old references and reserves names.
- Search returns no records until M2. Backup indicators report unconfigured until M7. LocalFsStorage supports staging, checking, committing and reopening objects. Media metadata linking, upload routes, photo processing and snapshot manifests must accompany the first attachment workflow in M2. No patient intake or live vendor integration is enabled.
- The debug shell uses a loopback listener and Windows-specific native entry point. A future Linux host needs Tauri and Windows-only build dependencies isolated behind a desktop feature before cross-platform compilation can be claimed.

## Reproduce on this workstation

The ignored .tools directory holds project-local Strawberry Perl 5.42.3.1 and Microsoft Windows SDK files. scripts/dev-env.ps1 sets process-local paths for these, the installed VS 2022 compiler and Rust stable. A fresh checkout needs equivalent tools. Run in PowerShell from the repository root.

```powershell
. ./scripts/dev-env.ps1
cargo test
cargo clippy --all-targets -- -D warnings
npm.cmd run typecheck
npm.cmd run build
node tests/e2e/foundation.mjs
cargo build --features custom-protocol --bin thalas
```

Use npm.cmd ci on a fresh checkout. For development use npm.cmd run tauri dev. To update DTOs after intentional Rust wire changes run node scripts/check-bindings.mjs --write and review the diff. Rebuild embedded assets after frontend changes.
