# M7 recovery and licensing • 16 December 2026

[Windows preview](../target/preview/Thalas-M7.exe) · [Source inventory](M7/files.txt) · [Results](M7/verification.txt) · [Operations and configuration](M7_OPERATIONS.md)

Verified 35 application tests and one separate signer test with no failures or ignored tests. The full run exposed a Windows sharing violation after SQLite close. The restore journal now retries only sharing and lock errors for up to three seconds. The rerun passed. Strict Clippy, binding drift, typecheck, Vite (1,746 modules), synthetic Chrome, Worker tests with Node SQLite, forged update rejection and hidden WebView2 startup passed. SHA-256 matched the native build.

No desktop migration. The independent vendor D1 schema is vendor/worker/migrations/0001_control.sql. No deployment, provisioning or real records. The debug preview uses isolated synthetic data. It is not a licensed distribution. The setup notice points to a password-protected recovery sheet. Never share its contents. A staff member with administration edit can export an encrypted USB backup. Only a Super Admin can restore. Diagnostic consent permits local display of operational information only.

R2, a real USB device, vendor endpoints, actual hardware reactivation and a signed release installation remain untested against live infrastructure. The local transfer drill used an unavailable and then restored sync destination. Cloud credentials, signing material and live endpoints are absent. Live media is separate and unencrypted. Keep incremental objects beside the archive. Large archives may increase memory during remote transfer. No prior preview was replaced.

## Deferred owner checks

1. On a synthetic setup, inspect the recovery print and store it separately.
2. Disconnect and resume the configured cloud destination and inspect the indicator.
3. Restore from a test USB folder and check records, media and safety copy.
4. Check the signed organization and logo on login, patient prints and receipts.
5. Exercise suspension, emergency history reads, and signed reactivation.

The owner authorized M8 after M7 verification. Real-data use and rollout still require separate acceptance.
