# Historical tester instructions for Thalas Review 0.1.2

For current distribution and update checks see [UPDATES.md](../UPDATES.md).

Close Thalas before installation. Use the installer named **Thalas Review** on a test computer. Keep the default installation folder. Open **Thalas Review** from its own shortcut and create a test Super Admin with a password of at least 12 characters. Confirm the synthetic data banner. No activation, PowerShell or Node.js setup is needed for the tester.

The existing Thalas shortcut opens the standard application. Its license rules continue to apply even for a Super Admin. Changing a user role cannot activate an unlicensed installation.

## Five checks

1. In Blood Bank & Alerts, open AJK Area Map. Districts and tehsils are already filled in. Select Kotli, then a tehsil, and use Add village to add a test village.
2. In Patient Care, select Register Child. Save a fictional child using the test village and reopen the child from search.
3. In Blood Bank & Alerts, select Blood Donors, then Add blood donor. Save a fictional donor.
4. In NGO Finance & HR, open Financial Donors, select Add donor and save a fictional financial donor. Select the donor and use Record donation.
5. In NGO Finance & HR, check Payment Setup and Add account, Cash Book and Add expense, then Staff Directory and Add staff. Reopen Thalas Review and verify saved data remains.

Use only fictional entries. Do not import clinic backups or configure live services. Report the app name, version, steps and result without account details, activation codes or private records.

## Build separation

The Review feature must be paired with the Review application identifier. A mismatch stops startup before accessing credentials or databases. The server uses the existing demo policy only in the separate Review build or isolated development contexts. Account permissions still apply. There is no runtime switch to enable Review in the standard installation.

The packaged Review smoke test creates a temporary workspace, creates an administrator, saves a sample district and checks the enabled controls. The browser suite exercises full record creation and checks that emergency mode still blocks writes. The installer wizard and shortcut require a separate Windows user test.
