# Mini Thalas ERP

Offline Windows desktop software for an NGO coordinating thalassemia support. The sidebar covers Today, Patients, Blood bank, Stock, Money and staff, and Settings. Clinical records describe care provided externally.

**Version 0.1.7. Use synthetic data only until acceptance testing is complete.** For editable testing install **Thalas Review**. The separate standard Thalas application requires a valid license for data entry. The installers carry updater signatures, which the app checks before it installs an update, but no Windows Authenticode code-signing certificate, so Windows SmartScreen may warn when it is first installed. Acceptance testing on Windows 10 and 11 is pending. The SQLCipher database and encrypted archives have separate storage from live media. This maintenance source encrypts new media and converts verified legacy objects after backup. Existing v0.1.5 installers still store live media unencrypted.

## Editable testing

Build the Review installer from the project root after preparing the Windows dependencies below.

```powershell
npm run tauri -- build --config src-tauri/tauri.review.conf.json --features review --ci --bundles nsis
./docs/M8/verify-review.ps1
```

The Review installation has a separate shortcut, database, media directory and credential namespace. Create a fresh test administrator. Existing Thalas credentials and records stay in the standard installation. Use synthetic records and test backup files only. See the [tester checklist](docs/M8/REVIEW.md).

## Start a review

- Read the [product brief](project_technical_product_brief.md), [architecture](ARCHITECTURE.md), [engineering rules](AGENTS.md) and [API contract](docs/API_CONTRACT.md).
- Follow the [folder map](docs/FOLDER_STRUCTURE.md) from React in `src/` to the loopback Axum API in `src-tauri/src/`. Active migrations live in `src-tauri/migrations/`. The SQL draft in `docs/` is historical.
- Review the [0.1.1 startup fix](docs/M8/STARTUP_FIX.md) and [verification results](docs/M8/verification-0.1.1.txt). The 0.1.0 installers referenced in earlier checkpoints have a known blank-window defect.
- See [backup and vendor operations](docs/M7_OPERATIONS.md), the separate signer in `tools/license-gen/` and the Worker and dashboard in `vendor/`. Keep all key material and live service configuration outside the repository.

When reporting an issue, include the version, Windows build, role, reproducible steps using synthetic inputs, expected result and observed result. Distinguish a development run, preview, and installed build. Omit private records, tokens and recovery information.

## Build and check

Use PowerShell at the repository root with Node.js and npm, stable Rust for Windows x64 MSVC, Visual Studio C++ Build Tools, Windows SDK, Perl for vendored OpenSSL, WebView2 and Chrome. The original workstation uses a local SDK and Perl under `.tools/` via `scripts/dev-env.ps1`. On another machine, use a configured x64 developer shell with those dependencies on PATH.

```powershell
npm ci
cargo test --locked
cargo test --locked -p license-gen
cargo clippy --locked --all-targets -- -D warnings
npm run typecheck
npm run build
cargo build --example qa
$env:TEST_INTAKE='1'
node tests/e2e/foundation.mjs
```

Type checking includes a Rust-to-TypeScript binding comparison. Run `node scripts/check-bindings.mjs --write` after intentional wire type changes. The browser workflow launches a synthetic local backend. For a desktop development session run `npm run tauri -- dev`.

## Updates

From 0.1.3, a super administrator can install new versions from inside the app after reviewing the release notes. Thalas saves a verified backup first and checks only when online. Installations of 0.1.2 or earlier need one manual install of 0.1.3. Releases are built, signed and published by GitHub Actions when a version tag is pushed. See [in-app updates and releases](docs/UPDATES.md).

## Standard Windows packages

```powershell
npm run tauri -- build --ci --bundles nsis,msi --config src-tauri/tauri.unsigned.conf.json
./docs/M8/verify-packages.ps1
```

Omit the unsigned overlay when the updater signing key is set in the environment. Published releases come only from the release workflow.

Packaging can download build tools and the offline WebView2 runtime. The verification script uses 7-Zip and starts extracted executables with disposable storage. Actual installation and upgrade checks require separate test machines. See the [M8 checkpoint](docs/M8_CHECKPOINT.md) for test scope and limitations.

This repository contains source, lockfiles, tests, documentation and text verification evidence. Installer binaries, local SDKs, generated screenshots and print samples referenced by historical checkpoints remain outside Git.
