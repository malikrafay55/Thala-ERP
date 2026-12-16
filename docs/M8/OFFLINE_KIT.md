# M8 offline test kit

Unsigned, unprovisioned test candidates. Use only disposable Windows guests and synthetic records. Never install over an operating clinic. No live vendor access is needed for the installer check.

1. Verify the ZIP hash against the separately supplied digest before extraction. Extract the whole kit. In a clean Windows 10 or 11 x64 VM without WebView2, disconnect the virtual network adapter and take a snapshot.
2. Run ./preflight.ps1 in 64-bit PowerShell from the extracted directory. It reads hashes, system information, network state and WebView2 registrations. A HOLD means the clean offline test conditions are unconfirmed. A pass cannot prove isolation or machine cleanliness.
3. Test one installer per clean snapshot. Confirm startup and WebView2 availability while disconnected. Record the OS build, RAM, installer hash and outcome. Revert the VM before testing the other installer. The release candidate has no production license and should limit access.
4. After the installer test, use a separate synthetic session with Node.js available (tested with 26.14.0). Run node scripts/seed-demo.mjs --check or use --demo for an interactive session. Sign in as demo-owner or demo-manager with demo-session-only. The preview uses disposable data separate from the installed candidate.
5. Run node scripts/seed-demo.mjs --4gb or --8gb on the corresponding test profile. Record the console output. The preview measures a process restart and API times. Keep these separate from installed release results. Upgrade tests require a previous compatible installed build and a separate populated synthetic snapshot. The kit contains no prior installation or signing material.

The script does not install or launch any package. Do not include credentials, patient information or recovery keys in test reports.
