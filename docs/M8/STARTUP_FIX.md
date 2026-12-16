# Windows startup fix for Thalas 0.1.1

The 0.1.0 release installer opened a desktop window with a blank client area. Retire the 0.1.0 installers and the installer copies in the original offline kit. Keep prior build evidence for comparison.

## Cause

The Tauri CLI enabled the custom protocol on Tauri itself. The desktop checked the feature on the application crate, which was off in the optimized release. The old build selected http://localhost:5173 for navigation and API requests. This rejected the packaged interface at http://tauri.localhost. The separately built preview had the application feature enabled. Its passing startup check missed the release mismatch. The preflight script only inspects test conditions.

## Change and verification

The desktop and debug demo guard now use tauri::is_dev(). Navigation and API access still accept only the matching origin. The hidden startup check runs with a fresh temporary database and WebView2 directory, with the installed licensing policy in release builds. It fails if the process closes before the setup form has an enabled Create account button. It does not exercise an existing user profile, an installer wizard or a desktop shortcut.

Changed Cargo.lock, src-tauri/Cargo.toml, src-tauri/tauri.conf.json, src-tauri/src/main.rs, src-tauri/src/core/config/mod.rs and docs/M8/verify-packages.ps1. No database migration. After building both packages, run ./docs/M8/verify-packages.ps1 from the project root to check the extracted binaries. Keep the original 0.1.0 evidence separate.

## Retest with synthetic data

1. Use a disposable Windows test system with WebView2 already installed. Close Thalas. Keep existing data and credentials intact.
2. Run the 0.1.1 x64 setup EXE using the same Windows account. Use only the EXE for this run. If Windows blocks it, record the message and stop.
3. Open Thalas from the desktop shortcut. Expect Create account on first use or Sign in for an existing account.
4. Close and reopen from the shortcut. Record any blank view or error and the installed version. Do not send credentials or recovery keys.
5. Verify the MSI separately on a clean snapshot. Repeat offline installation without WebView2 separately for the offline acceptance test.

These are unsigned test builds without a production license. Restricted access after sign-in is expected. Full workflow review uses the separate synthetic preview.
