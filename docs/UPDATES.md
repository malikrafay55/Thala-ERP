# In-app updates

From version 0.1.3, Thalas installs new versions from inside the app. Each release is built and signed by GitHub Actions and published on the repository's Releases page. The installed app checks `https://github.com/malikrafay55/Thala-ERP/releases/latest/download/latest.json`, verifies the signature against the public key compiled into the app, and installs only after a super administrator reviews the release and confirms.

## Moving from 0.1.2

Versions 0.1.2 and earlier have no updater key, so they cannot verify a release. Install 0.1.3 manually once on every computer, over the existing installation. Records, media, backups and credentials stay where they are. Every later version arrives through the app.

## How the update works in the app

- **Who sees it.** Only a super administrator. Other roles never see update notices or controls.
- **Checking.** About five seconds after a super administrator signs in, and every six hours after that, Thalas checks the release feed. It checks only while Windows reports a network connection and checks again when the connection returns. A quiet check never shows errors. If a newer version exists, a single line appears at the top of the workspace with **Review update** and **Not now**. Administrators can turn the background check off under Administration, Backups & license, Software updates. The **Check for updates** button there runs a check on request and reports being offline or a failed check in plain words.
- **Reviewing.** The review window shows the installed version, the new version, its publish date and its release notes. Nothing is downloaded until the administrator chooses **Install and restart**. **Later** closes the window. Thalas never installs by itself.
- **Unsaved work.** If any form on screen holds entered values that are not yet saved, including a registration draft restored after a reload, Thalas refuses to install and asks the administrator to save or cancel the form first. Search boxes are ignored.
- **Installing.** After confirmation, the desktop shell runs these steps in order. If any step before the installer fails, Thalas keeps running the current version and shows what went wrong.
  1. Confirms the request carries an active super administrator session, the same bearer token the loopback API accepts.
  2. Downloads the installer for exactly the version that was reviewed and verifies its signature. The signature must also carry that version, so an older signed installer cannot be passed off as a newer one.
  3. Stops the loopback API. Requests already in progress finish; new ones receive `RESTARTING`.
  4. Writes a verified local safety backup and records the approval in the audit log. The safety backup appears in the backup list with the operation `safety` and is kept outside the daily rotation.
  5. Starts the installer in passive mode, which shows a progress bar, replaces the program files and reopens Thalas. The database, media and backups are in the user's app data folder and are not touched.
- **Offline computers.** A computer that never connects keeps working normally. It can still be updated by installing the new setup file from the Releases page by hand.
- **Editions.** Thalas Review uses its own isolated signing key and `latest-review.json` feed (never crossing over with the licensed standard edition). Development, preview, and `--smoke-test` runs never check for or install updates.

## Cutting a release

1. Update the version to the same value in three places:
   - `src-tauri/tauri.conf.json` (`version`)
   - `src-tauri/Cargo.toml` (`version`)
   - `package.json` (`version`)

   Update only the thalas package version in `Cargo.lock` and the top-level and root package versions in `package-lock.json`. Keep dependency versions fixed. Verify with `cargo check --locked`.
2. Write the release notes in `docs/releases/v<version>.md`, for example `docs/releases/v0.1.4.md`. Administrators read these in the review window before installing, so describe what changes for them in plain language. Mention anything they must do afterwards.
3. Run `node scripts/release-assets.mjs candidate` before tagging. This checks both lockfiles, version fields, notes, edition identities, keys and feeds without signing or publishing anything. Run `node tests/release.mjs` for synthetic positive and negative release cases. Open a pull request, require the Windows verification gate and check the merged commit's main CI run before tagging.
4. Tag the merged commit and push the tag:

   ```powershell
   git checkout main
   git pull
   $tag = "v" + (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
   git tag $tag
   if ($LASTEXITCODE) { throw "Tag creation failed" }
   git push origin "refs/tags/$tag"
   ```

### v0.1.6 and v0.1.7 testing scope

Both editions are for synthetic testing only. Updater signatures authenticate the installer files. Windows Authenticode publisher signing is separate and is absent for this test release. Ordinary restore rejects backups stamped for the other edition. Older archives without an edition marker produce a warning. Never use production records or distribute the recovery key with the backup.

### Import Review test records into Standard (0.1.11)

Sign in to an activated Standard installation as Super Admin. Keep the Review archive with its objects folder. Enter the Review recovery key under Backups and licence and choose **Check a Thalas Review backup for import**. Confirm only if you can sign in with the Review administrator account and intend to replace all destination records, files and accounts. This is a replacement, not a merge. Standard makes a safety copy first. Keep its recovery sheet. The destination licence and recovery key remain in use after restart. Review cannot import a stamped Standard backup.

The first start of 0.1.7 on a 0.1.6 clinic makes a checked pre-migration copy of the database and applies migrations 010 to 016, which can take several seconds on a large clinic (about 11 seconds on the synthetic large-clinic test). Later starts apply nothing. The release notes ask administrators to back up first and not to close the window during that start.

### Maintenance workflow after v0.1.5

The historical M8 preflight script and seed-demo harness require the original extracted kit and its synthetic preview. They do not verify current installers.

Before cutting a tag, confirm the current main commit has a successful push run of CI. For this synthetic release only, restrict creation, updates and deletion of v* tags to repository administrators. Both environments accept only v* tags and require the sole owner to approve each deployment manually. The owner can approve their own run, so this provides no independent review. The four updater secrets remain repository-wide to preserve installed update keys. Other eligible workflows could use them outside these gates. Review workflow changes and protect write access. Before production, require independent review and move keys into the signing environment with a tested recovery plan.

The release workflow separates build, signing and publication into three jobs.

1. **Build** has no secrets and a read-only token. It requires the tag to be the current main commit with a successful push run of CI, runs `node scripts/release-assets.mjs source` (tag, the three versions and the release notes agree, and the tagged commit is an ancestor of `origin/main`), runs the type check, Rust tests and Clippy, and builds the standard NSIS and MSI installers and the Review NSIS installer with the unsigned overlay. The overlay only skips the detached updater signatures; the embedded public keys and feeds are the same.
2. **Sign** runs in the `signing` environment. It compiles nothing and installs the locked Tauri CLI with package scripts disabled. It repeats the source check, signs each installer with `tauri signer sign --app-version`, one edition's key per step, and then runs `release-assets.mjs standard`, `review` and `seal`. These stage only installers whose signature verifies against that edition's own key, names that file and carries the tagged version, write both feeds, and write `SHA256SUMS` once the set is exactly the eight expected assets.
3. **Publish** runs in the `publication` environment with the only write token and no signing key. It runs `release-assets.mjs verify`, which re-checks every signature, both feeds and the checksums, and then publishes the nine files.

The eight signed assets are the standard NSIS installer and MSI, the Review NSIS installer, their detached signatures, `latest.json` and `latest-review.json`. Both feeds include the generic Windows fallback and an NSIS entry; the standard feed also carries an MSI entry, so an MSI installation updates through the MSI. Keep the matching installer scope when testing upgrades. `node tests/release.mjs` exercises these checks offline with synthetic installers and throwaway keys.

The checks in the workflow come from the tagged commit itself, so they prevent mistakes, not a deliberate tag on altered source. That protection comes from the repository settings above: who may create `v*` tags, and required reviewers on both environments.

Compare the result of Get-FileHash -Algorithm SHA256 on each downloaded installer with its line in `SHA256SUMS`. This checks file integrity. Windows publisher identity still requires Authenticode. Validate both feeds, installation scopes and the backup before approving distribution. Record the installed version before and after each disposable Windows test and verify reopening the synthetic database.

Do not delete or replace the assets of a published release. If a release is broken, publish a fixed higher version.

## Repository configuration

Set these once under the repository's Settings, Secrets and variables, Actions.

| Name | Kind | Required | Purpose |
| --- | --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Secret | Yes | Contents of the updater private key file |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Secret | Yes | Password for that key |
| `REVIEW_SIGNING_PRIVATE_KEY` | Secret | Yes | Contents of the isolated Thalas Review updater private key file |
| `REVIEW_SIGNING_PRIVATE_KEY_PASSWORD` | Secret | Yes | Password for the Review updater key |
| `THALAS_LICENSE_PUBLIC` | Variable | Yes | License verification public key, 32 bytes in hex. Without it a build opens in read-only emergency mode, so the release workflow refuses to run. Use the same value as every earlier licensed build. |
| `THALAS_STATUS_PUBLIC` | Variable | No | License status public key, 32 bytes in hex |
| `THALAS_HEARTBEAT` | Variable | No | HTTPS Worker endpoint ending in `/heartbeat` |

The license variables are public keys and endpoints. They are compiled into the app as described in the [operations guide](M7_OPERATIONS.md).

## Signing key custody

The updater public key is in `src-tauri/tauri.conf.json` under `plugins.updater.pubkey`. The private key and its password are never committed. Keep two offline copies, for example a password manager entry and an encrypted USB drive stored separately. The repository's `.gitignore` excludes `*.key`.

- **If the private key or its password is lost**, no new release can be signed for the installed copies. Generate a new key pair, put the new public key in `tauri.conf.json`, update both secrets and publish a release. Every computer must then install that release manually once, exactly as with the move from 0.1.2.
- **If the private key leaks**, treat every unreviewed release as suspect. Generate a new key pair, publish one release signed with the old key that contains the new public key, then sign everything after it with the new key and destroy the old one. Replace both repository secrets.
- **Generating a key pair** uses the Tauri CLI: `npx tauri signer generate -w <path outside the repository>`. It asks for a password. Store the key file and the password as described above.

The updater key is separate from the license signer in `tools/license-gen/`. Never use one for the other.

## Local builds

The standard configuration produces signed updater artifacts, so a local `tauri build` needs the signing key in `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. To build unsigned installers for testing, add the unsigned overlay:

```powershell
npm run tauri -- build --ci --bundles nsis,msi --config src-tauri/tauri.unsigned.conf.json
```

Review release builds sign against `src-tauri/tauri.review.conf.json` (using the separate Review updater key) and publish `latest-review.json`.

## Checking an update on Windows

Before relying on a new release, test on a spare computer:

1. Install the previous release and create synthetic records.
2. Publish the new release and open Thalas as a super administrator while online. The notice appears within a few seconds.
3. Type in any form without saving and choose **Install and restart**. Thalas refuses and asks you to save or cancel.
4. Cancel the form and install. Confirm that Thalas reopens on the new version, the synthetic records are intact, and a new `safety` backup is listed under Backups & license.
5. Disconnect the network and choose **Check for updates**. Thalas reports being offline and keeps working.
