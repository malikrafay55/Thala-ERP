# M8 Windows candidate • 16 December 2026

[Changes](M8/files.txt) · [Automated results and hashes](M8/verification.txt) · [Recovery and configuration](M7_OPERATIONS.md)

Only synthetic testing is authorized. Release acceptance is pending. These x64 packages are unsigned, unprovisioned candidates. No release license verification key, update signing key or live endpoints were supplied. The production build defaults to emergency access without a valid license. Never install this build over a working clinic. The M7 and M8 debug previews share a separate synthetic-preview database. Earlier previews remain available and should stay away from upgraded data.

## Isolated demo

From the project root, run `node scripts/seed-demo.mjs --demo` with the custom-protocol debug preview in target/preview/Thalas-M8.exe. Use demo-owner or demo-manager with the disposable sample password `demo-session-only`. Closing the window ends the session. The launcher creates a fresh UUID-named temporary directory and generates keys for that run. It accepts no external database, URL or path. A force-quit can leave temporary files. The release build excludes the demo harness.

The `--check` mode verifies 24 children and 240 linked events, siblings, donor eligibility around 90 days, stock around the 60-day threshold, cash giving and payroll. Each workload uses four transfusions, four completed consultations, one planned transfusion and one lab order per child. Run `--4gb` and `--8gb` separately for full measurements. These use authenticated loopback REST calls and real SQLCipher files. Each performs one populated process restart and an additional intake after counting the workload.

## Performance

Both samples passed the agreed limits for 1,000 children and 10,000 events.

| Measurement | Limit | 4 GiB job | 8 GiB job |
|---|---:|---:|---:|
| Launch (ms) | 10,000 | 943 | 2,811 |
| Search (ms) | 500 | 30 | 31 |
| Dashboard (ms) | 2,000 | 267 | 625 |
| Intake during running backup (ms) | 2,000 | 27 | 49 |
| Peak job bytes | 1,000,000,000 | 206,467,072 | 208,416,768 |

The Windows 11 host has 16 GB RAM. Job Objects limit the process tree to 4 or 8 GiB. Peak committed job bytes include tracked descendants. The timer measures process launch to hidden WebView2 sign-in with a possibly warm OS cache. Other timers measure REST completion, excluding screen rendering. Backup status was checked immediately before intake and verification was required afterwards. These single samples from the debug preview are proxies. Repeat on dedicated 4 GB and 8 GB Windows systems with the provisioned release. The measured binary hash is recorded separately from the final preview because its debug feature guard was subsequently rewritten to pass Clippy.

## Automated checks

36 application tests passed (7 unit, 24 contract, 5 migration), plus the separate signer test. No ignored or failed tests. Strict Clippy passed for both crates after replacing the constant assertion in the demo harness. TypeScript, binding drift, Vite (1,746 modules), Chrome across roles and emergency mode, forged update rejection, hidden WebView2 startup and demo isolation passed. After sandbox DNS blocked bundling, the release build and installer steps ran separately. No installer was launched. From the project root run `./docs/M8/verify-packages.ps1` with 7-Zip installed to repeat the static checks after packaging. This extracts payloads under .tools for inspection.

## Recovery and packaging

An interrupted migration was simulated by marking the latest migration incomplete in a disposable encrypted database. Opening it failed closed. A separate copy of the verified snapshot reopened with the marker intact. Upgrade tests also exercise missing media, verified media and failed snapshot validation. M7 covers archive tampering, restore, safety snapshots and restart recovery. No new M8 migration.

Build using `. ./scripts/dev-env.ps1`, then `node_modules/.bin/tauri.cmd build --ci --bundles nsis,msi`. Packaging may need network access to fetch build tools and WebView2. The runtime is embedded for offline setup. The binding generator now runs as a Cargo example and stays out of both packages. Use `node scripts/check-bindings.mjs --write` when regenerating.

## Five deferred acceptance checks

1. On clean disconnected Windows 10 and 11 test machines without WebView2, exercise each installer and confirm startup, runtime installation and no network requirement.
2. Open a seeded child and compare household links, documents and histories. Repeat the agreed performance workload on both physical or VM memory profiles.
3. Compare administrator, manager and custom grants including a denied write.
4. Simulate license expiry on a disposable installation, check emergency access and recover with a signed license.
5. Upgrade an older populated synthetic install. Verify records, attachments, audit history and rollback after interruption. Restore a backup with its adjacent objects and inspect the safety copy.

No disposable Windows guest was available. Host installation, disconnected setup, actual installer upgrade, physical USB and live provider tests remain outstanding. Live media files are unencrypted. See the M7 checkpoint for further limits. Design and formatting review remains deferred. No deployment or real-data approval is implied.

