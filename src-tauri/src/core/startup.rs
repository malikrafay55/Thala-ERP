//! Desktop startup checks that run before the clinic database opens.
//!
//! The desktop shell reads the database key, the recovery key and the backup
//! settings from the operating system credential store, then opens the clinic
//! folder. Every decision about those steps lives here so it can be tested
//! with a fake credential store and temporary folders. Two rules hold:
//!
//! - Keys are created only for a brand new profile. When any clinic data is
//!   already present, a missing or unreadable key stops startup instead of
//!   creating a new key, because a new key would make the existing database
//!   and backups unreadable.
//! - A database that cannot be opened is never replaced or initialised. The
//!   shell shows a short message, writes a redacted report next to the data
//!   and leaves every file as it was.
use super::{backup, db};
use std::{
    fmt,
    io::Write,
    path::{Path, PathBuf},
};

/// Credential store entry holding the database key.
pub const DB_KEY: &str = "clinic-key";
/// Credential store entry holding the backup recovery key.
pub const RECOVERY: &str = "recovery";
/// Credential store entry holding the saved backup settings.
pub const BACKUP_SETTINGS: &str = "backup-settings";
/// Report written next to the clinic data when startup stops.
pub const REPORT: &str = "startup-error.txt";

/// Why the credential store could not answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultError {
    /// The store refused access for this Windows user.
    Denied,
    /// The store did not answer.
    Unavailable,
    /// The saved value is not readable text.
    Malformed,
}

/// The few credential store operations startup needs.
pub trait Vault {
    /// Returns the saved value, or `None` when the entry does not exist.
    fn get(&self, name: &str) -> Result<Option<String>, VaultError>;
    fn set(&self, name: &str, value: &str) -> Result<(), VaultError>;
}

/// The operating system credential store, one service name per edition.
pub struct KeyringVault {
    service: String,
}
impl KeyringVault {
    pub fn new(service: &str) -> Self {
        Self {
            service: service.into(),
        }
    }
}
fn classify(e: keyring::Error) -> VaultError {
    match e {
        keyring::Error::NoStorageAccess(_) => VaultError::Denied,
        keyring::Error::BadEncoding(_) => VaultError::Malformed,
        _ => VaultError::Unavailable,
    }
}
impl Vault for KeyringVault {
    fn get(&self, name: &str) -> Result<Option<String>, VaultError> {
        let entry = keyring::Entry::new(&self.service, name).map_err(classify)?;
        match entry.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(classify(e)),
        }
    }
    fn set(&self, name: &str, value: &str) -> Result<(), VaultError> {
        keyring::Entry::new(&self.service, name)
            .and_then(|e| e.set_password(value))
            .map_err(classify)
    }
}

/// A startup failure the clinic can act on. Messages never contain keys,
/// paths, user names or record contents.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartupError {
    /// The data folder cannot be created, read or written.
    StorageUnavailable,
    /// Another copy of Thalas already has the data folder open.
    AlreadyRunning,
    /// The credential store refused access or did not answer.
    VaultUnavailable,
    /// Clinic data exists but the database key is missing.
    MissingCredential,
    /// Clinic data exists but the recovery key is missing.
    MissingRecovery,
    /// A saved key is not in the expected format.
    MalformedCredential,
    /// Other clinic data exists but the database file is missing.
    DatabaseMissing,
    /// The saved key does not open the existing database.
    WrongCredential,
    /// The saved backup settings cannot be read.
    SettingsUnreadable,
    /// An interrupted restore could not be finished or rolled back.
    RestoreIncomplete,
    /// The database opened but could not be checked or upgraded.
    DatabaseUpgrade,
    /// The license state or this computer's identity could not be read.
    LicenseState,
    /// The build and its application identifier belong to different editions.
    EditionMismatch,
}
impl StartupError {
    pub fn code(self) -> &'static str {
        match self {
            Self::StorageUnavailable => "STORAGE_UNAVAILABLE",
            Self::AlreadyRunning => "ALREADY_RUNNING",
            Self::VaultUnavailable => "VAULT_UNAVAILABLE",
            Self::MissingCredential => "MISSING_CREDENTIAL",
            Self::MissingRecovery => "MISSING_RECOVERY_KEY",
            Self::MalformedCredential => "MALFORMED_CREDENTIAL",
            Self::DatabaseMissing => "DATABASE_MISSING",
            Self::WrongCredential => "WRONG_CREDENTIAL",
            Self::SettingsUnreadable => "SETTINGS_UNREADABLE",
            Self::RestoreIncomplete => "RESTORE_INCOMPLETE",
            Self::DatabaseUpgrade => "DATABASE_UPGRADE",
            Self::LicenseState => "LICENSE_STATE",
            Self::EditionMismatch => "EDITION_MISMATCH",
        }
    }
    /// What happened and what to do next, in plain words.
    pub fn message(self) -> &'static str {
        match self {
            Self::StorageUnavailable => "Thalas cannot read or write its data folder. Check that the disk is connected, has free space and that this Windows user can open the folder, then start Thalas again.",
            Self::AlreadyRunning => "Thalas is already open on this computer. Switch to the open window, or close it and start Thalas again.",
            Self::VaultUnavailable => "Thalas cannot read its keys from Windows Credential Manager. Sign in to Windows as the user who set up Thalas and start it again. No clinic data was changed.",
            Self::MissingCredential => "The database key for the existing clinic is missing from Windows Credential Manager. Thalas did not create a new key or a new clinic. Restore the key for this Windows user, or contact support with the printed recovery sheet.",
            Self::MissingRecovery => "The backup recovery key for the existing clinic is missing from Windows Credential Manager. Thalas did not create a new key, so existing backups stay readable. Contact support with the printed recovery sheet.",
            Self::MalformedCredential => "A key saved in Windows Credential Manager is damaged. Thalas did not replace it. Contact support with the printed recovery sheet.",
            Self::DatabaseMissing => "The clinic database is missing from the data folder while other clinic data is still there. Thalas did not create a new clinic. Put the database back, or move the whole data folder aside, start Thalas, and restore the latest backup with the recovery key.",
            Self::WrongCredential => "The key saved for this Windows user does not open the clinic database. It may belong to another clinic, or the database may be damaged. Nothing was changed. Contact support with the printed recovery sheet.",
            Self::SettingsUnreadable => "The saved backup settings could not be read. Thalas did not reset them. Contact support before changing the backup folder.",
            Self::RestoreIncomplete => "An interrupted restore could not be finished or rolled back. The clinic folder was left as it is, including both copies. Start Thalas again; if this message returns, contact support.",
            Self::DatabaseUpgrade => "The clinic database could not be checked or upgraded. Nothing was replaced and the copy taken before any upgrade was kept. Contact support.",
            Self::LicenseState => "Thalas could not read its license state or identify this computer. No clinic data was changed. Start Thalas again; if this message returns, contact support.",
            Self::EditionMismatch => "This copy of Thalas was built for a different edition than its installer. Reinstall Thalas from the official setup file.",
        }
    }
}
impl fmt::Display for StartupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.message())
    }
}
impl std::error::Error for StartupError {}

/// Keys for one clinic folder.
pub struct Credentials {
    pub db_key: String,
    pub recovery: [u8; 32],
    /// True when this start created the keys for a brand new profile.
    pub created: bool,
}

fn vault_error(e: VaultError) -> StartupError {
    match e {
        VaultError::Malformed => StartupError::MalformedCredential,
        VaultError::Denied | VaultError::Unavailable => StartupError::VaultUnavailable,
    }
}

/// Clinic data that proves this folder already holds a clinic. Files Thalas
/// creates before the database (the instance lock, the web view profile and
/// a previous startup report) do not count.
pub fn existing_data(dir: &Path) -> std::io::Result<Vec<String>> {
    let mut found = Vec::new();
    // prepare_folder already created the root. A missing or unreadable
    // directory cannot prove the profile is new (Windows may report NotFound
    // when an ancestor is a regular file).
    let entries = std::fs::read_dir(dir)?;
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let evidence = match name.as_str() {
            "clinic.db" | "clinic.db-wal" | "clinic.db-shm" | "validation.bin"
            | "pending-restore" | "restore-journal" => true,
            "media" | "backups" => std::fs::read_dir(entry.path())?.next().is_some(),
            _ => {
                name.starts_with("before-restore-")
                    || name.starts_with("rejected-")
                    || name.starts_with("pre-migration-")
            }
        };
        if evidence {
            found.push(name);
        }
    }
    found.sort();
    Ok(found)
}

/// Creates the data folder if needed and checks that it can be written.
pub fn prepare_folder(dir: &Path) -> Result<(), StartupError> {
    std::fs::create_dir_all(dir).map_err(|_| StartupError::StorageUnavailable)?;
    tempfile::tempfile_in(dir).map_err(|_| StartupError::StorageUnavailable)?;
    Ok(())
}

fn valid_db_key(k: &str) -> bool {
    k.len() == 64 && k.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Reads the keys for `dir`, creating them only for a brand new profile.
///
/// Any clinic data in the folder, or any key already saved for this edition,
/// means the profile is not new. Then a missing key stops startup and nothing
/// is written to the credential store.
pub fn credentials(vault: &dyn Vault, dir: &Path) -> Result<Credentials, StartupError> {
    let evidence = existing_data(dir).map_err(|_| StartupError::StorageUnavailable)?;
    let saved_key = vault.get(DB_KEY).map_err(vault_error)?;
    let saved_recovery = vault.get(RECOVERY).map_err(vault_error)?;
    let saved_settings = vault.get(BACKUP_SETTINGS).map_err(vault_error)?;
    if let Some(k) = &saved_key {
        if !valid_db_key(k) {
            return Err(StartupError::MalformedCredential);
        }
    }
    let recovery = match &saved_recovery {
        Some(v) => Some(
            hex::decode(v)
                .ok()
                .and_then(|b| <[u8; 32]>::try_from(b).ok())
                .ok_or(StartupError::MalformedCredential)?,
        ),
        None => None,
    };
    // A saved recovery key or saved settings without a database key, or any
    // data on disk, means an earlier clinic existed for this profile.
    let fresh = evidence.is_empty();
    let created = saved_key.is_none() || recovery.is_none();
    let db_key = match saved_key {
        Some(k) => k,
        None if fresh && saved_recovery.is_none() && saved_settings.is_none() => {
            let k = hex::encode(rand::random::<[u8; 32]>());
            vault.set(DB_KEY, &k).map_err(vault_error)?;
            k
        }
        None => return Err(StartupError::MissingCredential),
    };
    let recovery = match recovery {
        Some(r) => r,
        // The database key can already exist when the first start stopped
        // between saving the two keys. No data was written then.
        None if fresh => {
            let r = rand::random::<[u8; 32]>();
            vault.set(RECOVERY, &hex::encode(r)).map_err(vault_error)?;
            r
        }
        None => return Err(StartupError::MissingRecovery),
    };
    Ok(Credentials {
        db_key,
        recovery,
        created,
    })
}

/// Reads the saved backup settings. A saved entry that cannot be read stops
/// startup instead of silently returning to the default folder.
pub fn settings(vault: &dyn Vault) -> Result<backup::Settings, StartupError> {
    let raw = vault.get(BACKUP_SETTINGS).map_err(|e| match e {
        VaultError::Malformed => StartupError::SettingsUnreadable,
        other => vault_error(other),
    })?;
    backup::Settings::from_saved(raw.as_deref()).map_err(|_| StartupError::SettingsUnreadable)
}

/// Checks, after any interrupted restore has been settled, that the database
/// file is present whenever the folder already holds clinic data.
pub fn check_database(dir: &Path) -> Result<(), StartupError> {
    if dir.join("clinic.db").exists() {
        return Ok(());
    }
    let evidence = existing_data(dir).map_err(|_| StartupError::StorageUnavailable)?;
    if evidence.is_empty() {
        Ok(())
    } else {
        Err(StartupError::DatabaseMissing)
    }
}

/// Opens the clinic database. An existing file is first read with the saved
/// key without changing it, so a wrong key is reported instead of starting a
/// migration or creating a new database.
pub async fn open_database(path: &Path, key: &str) -> Result<sqlx::SqlitePool, StartupError> {
    open_database_with_status(path, key).await.map(|(p, _)| p)
}

/// Same as [`open_database`], also returning whether an existing database was upgraded.
pub async fn open_database_with_status(
    path: &Path,
    key: &str,
) -> Result<(sqlx::SqlitePool, bool), StartupError> {
    if !valid_db_key(key) {
        return Err(StartupError::MalformedCredential);
    }
    if path.exists() {
        db::probe(path, key)
            .await
            .map_err(|_| StartupError::WrongCredential)?;
    }
    db::open_upgraded(path, key)
        .await
        .map_err(|_| StartupError::DatabaseUpgrade)
}

/// Writes a short report next to the clinic data. It names the failure and
/// the version, never keys, paths, user names or records.
pub fn report(dir: &Path, error: StartupError) -> std::io::Result<PathBuf> {
    let text = format!(
        "Thalas could not start\r\nCode: {}\r\nVersion: {}\r\nTime (UTC): {}\r\n\r\n{}\r\n",
        error.code(),
        env!("CARGO_PKG_VERSION"),
        chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        error.message()
    );
    let target = dir.join(REPORT);
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(text.as_bytes())?;
    temp.as_file().sync_all()?;
    temp.persist(&target).map_err(|e| e.error)?;
    Ok(target)
}

/// Removes the report after a successful start.
pub fn clear_report(dir: &Path) {
    let _ = std::fs::remove_file(dir.join(REPORT));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, collections::BTreeMap, fs};

    /// In-memory credential store with switchable failures.
    #[derive(Default)]
    struct FakeVault {
        entries: RefCell<BTreeMap<String, String>>,
        fail: Option<VaultError>,
        writes: RefCell<usize>,
    }
    impl FakeVault {
        fn with(entries: &[(&str, &str)]) -> Self {
            Self {
                entries: RefCell::new(
                    entries
                        .iter()
                        .map(|(k, v)| (k.to_string(), v.to_string()))
                        .collect(),
                ),
                ..Default::default()
            }
        }
        fn snapshot(&self) -> BTreeMap<String, String> {
            self.entries.borrow().clone()
        }
    }
    impl Vault for FakeVault {
        fn get(&self, name: &str) -> Result<Option<String>, VaultError> {
            match self.fail {
                Some(e) => Err(e),
                None => Ok(self.entries.borrow().get(name).cloned()),
            }
        }
        fn set(&self, name: &str, value: &str) -> Result<(), VaultError> {
            if let Some(e) = self.fail {
                return Err(e);
            }
            *self.writes.borrow_mut() += 1;
            self.entries.borrow_mut().insert(name.into(), value.into());
            Ok(())
        }
    }
    fn listing(dir: &Path) -> Vec<(String, Vec<u8>)> {
        let mut out = Vec::new();
        for e in walk(dir) {
            let bytes = if e.is_file() {
                fs::read(&e).unwrap()
            } else {
                vec![]
            };
            out.push((e.strip_prefix(dir).unwrap().display().to_string(), bytes));
        }
        out.sort();
        out
    }
    fn walk(dir: &Path) -> Vec<PathBuf> {
        let mut all = Vec::new();
        if let Ok(rd) = fs::read_dir(dir) {
            for e in rd.flatten() {
                let p = e.path();
                all.push(p.clone());
                if p.is_dir() {
                    all.extend(walk(&p));
                }
            }
        }
        all
    }
    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    #[test]
    fn new_profile_creates_both_keys_once_and_reuses_them() {
        let dir = tempfile::tempdir().unwrap();
        let vault = FakeVault::default();
        let first = credentials(&vault, dir.path()).unwrap();
        assert!(first.created);
        assert!(valid_db_key(&first.db_key));
        assert_eq!(*vault.writes.borrow(), 2);
        let again = credentials(&vault, dir.path()).unwrap();
        assert!(!again.created);
        assert_eq!(again.db_key, first.db_key);
        assert_eq!(again.recovery, first.recovery);
        assert_eq!(*vault.writes.borrow(), 2);
        // Only the folder layout Thalas makes before the database is ignored.
        fs::write(dir.path().join("instance.lock"), b"").unwrap();
        fs::create_dir(dir.path().join("EBWebView")).unwrap();
        fs::create_dir(dir.path().join("media")).unwrap();
        fs::create_dir(dir.path().join("backups")).unwrap();
        assert!(existing_data(dir.path()).unwrap().is_empty());
    }

    #[test]
    fn existing_data_without_a_key_never_creates_one() {
        let cases: &[&[&str]] = &[
            &["clinic.db"],
            &["clinic.db-wal"],
            &["backups/daily-2026-01-01.thalas"],
            &["media/user/file.media"],
            &["pending-restore/clinic.db"],
            &["restore-journal/clinic.db"],
            &["before-restore-1/clinic.db"],
            &["validation.bin"],
            &["pre-migration-20260101T000000Z-1.db"],
        ];
        for files in cases {
            let dir = tempfile::tempdir().unwrap();
            for f in *files {
                let p = dir.path().join(f);
                fs::create_dir_all(p.parent().unwrap()).unwrap();
                fs::write(p, b"synthetic").unwrap();
            }
            let before = listing(dir.path());
            for saved in [
                vec![],
                vec![(RECOVERY, "00".repeat(32))],
                vec![(DB_KEY, KEY.to_string())],
            ] {
                let entries: Vec<(&str, &str)> =
                    saved.iter().map(|(k, v)| (*k, v.as_str())).collect();
                let vault = FakeVault::with(&entries);
                let expected = if saved.iter().any(|(k, _)| *k == DB_KEY) {
                    StartupError::MissingRecovery
                } else {
                    StartupError::MissingCredential
                };
                assert_eq!(
                    credentials(&vault, dir.path()).err(),
                    Some(expected),
                    "{files:?}"
                );
                assert_eq!(*vault.writes.borrow(), 0, "{files:?}");
                assert_eq!(vault.snapshot().len(), saved.len());
            }
            assert_eq!(listing(dir.path()), before, "{files:?}");
        }
        // An earlier clinic's saved recovery key or settings also count.
        let empty = tempfile::tempdir().unwrap();
        for leftover in [RECOVERY, BACKUP_SETTINGS] {
            let value = if leftover == RECOVERY {
                "11".repeat(32)
            } else {
                "{}".into()
            };
            let vault = FakeVault::with(&[(leftover, value.as_str())]);
            assert_eq!(
                credentials(&vault, empty.path()).err(),
                Some(StartupError::MissingCredential)
            );
            assert_eq!(*vault.writes.borrow(), 0);
        }
    }

    #[test]
    fn interrupted_first_start_finishes_only_while_the_folder_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        // The first start saved the database key and stopped.
        let vault = FakeVault::with(&[(DB_KEY, KEY)]);
        let keys = credentials(&vault, dir.path()).unwrap();
        assert_eq!(keys.db_key, KEY);
        assert!(keys.created);
        assert!(vault.snapshot().contains_key(RECOVERY));
        // Once data exists the same gap is a refusal, never a new key.
        fs::write(dir.path().join("clinic.db"), b"synthetic").unwrap();
        let vault = FakeVault::with(&[(DB_KEY, KEY)]);
        assert_eq!(
            credentials(&vault, dir.path()).err(),
            Some(StartupError::MissingRecovery)
        );
    }

    #[test]
    fn denied_unavailable_or_damaged_vault_stops_without_writing() {
        let dir = tempfile::tempdir().unwrap();
        for fail in [
            VaultError::Denied,
            VaultError::Unavailable,
            VaultError::Malformed,
        ] {
            for data in [false, true] {
                if data {
                    fs::write(dir.path().join("clinic.db"), b"synthetic").unwrap();
                }
                let vault = FakeVault {
                    fail: Some(fail),
                    ..Default::default()
                };
                let expected = if fail == VaultError::Malformed {
                    StartupError::MalformedCredential
                } else {
                    StartupError::VaultUnavailable
                };
                assert_eq!(credentials(&vault, dir.path()).err(), Some(expected));
                assert_eq!(*vault.writes.borrow(), 0);
            }
        }
        for (name, value) in [
            (DB_KEY, "short"),
            (DB_KEY, &"zz".repeat(32)[..]),
            (RECOVERY, "not-hex"),
            (RECOVERY, &"ab".repeat(31)[..]),
        ] {
            let mut entries = vec![(name, value)];
            if name == RECOVERY {
                entries.push((DB_KEY, KEY));
            }
            let vault = FakeVault::with(&entries);
            let before = vault.snapshot();
            assert_eq!(
                credentials(&vault, dir.path()).err(),
                Some(StartupError::MalformedCredential)
            );
            assert_eq!(vault.snapshot(), before);
        }
    }

    #[test]
    fn unreadable_settings_and_unavailable_storage_are_reported() {
        let vault = FakeVault::with(&[(BACKUP_SETTINGS, "{not json")]);
        assert_eq!(
            settings(&vault).err(),
            Some(StartupError::SettingsUnreadable)
        );
        let vault = FakeVault::with(&[(BACKUP_SETTINGS, r#"{"local":7}"#)]);
        assert_eq!(
            settings(&vault).err(),
            Some(StartupError::SettingsUnreadable)
        );
        let vault = FakeVault {
            fail: Some(VaultError::Malformed),
            ..Default::default()
        };
        assert_eq!(
            settings(&vault).err(),
            Some(StartupError::SettingsUnreadable)
        );
        let vault = FakeVault {
            fail: Some(VaultError::Denied),
            ..Default::default()
        };
        assert_eq!(settings(&vault).err(), Some(StartupError::VaultUnavailable));
        assert!(settings(&FakeVault::default()).unwrap().local.is_none());

        // A data folder path that runs through a regular file.
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("not-a-folder");
        fs::write(&file, b"x").unwrap();
        let blocked = file.join("Thalas");
        assert_eq!(
            prepare_folder(&blocked).err(),
            Some(StartupError::StorageUnavailable)
        );
        let vault = FakeVault::default();
        for missing in [blocked, dir.path().join("disappeared")] {
            assert_eq!(
                credentials(&vault, &missing).err(),
                Some(StartupError::StorageUnavailable)
            );
            assert_eq!(*vault.writes.borrow(), 0);
        }
        assert!(prepare_folder(&dir.path().join("new/Thalas")).is_ok());
    }

    #[test]
    fn missing_database_beside_other_clinic_data_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        assert!(check_database(dir.path()).is_ok());
        fs::create_dir(dir.path().join("backups")).unwrap();
        assert!(check_database(dir.path()).is_ok());
        fs::write(dir.path().join("backups/daily-1.thalas"), b"synthetic").unwrap();
        assert_eq!(
            check_database(dir.path()).err(),
            Some(StartupError::DatabaseMissing)
        );
        fs::write(dir.path().join("clinic.db"), b"synthetic").unwrap();
        assert!(check_database(dir.path()).is_ok());
    }

    #[test]
    fn startup_report_names_the_failure_without_secrets_or_paths() {
        let dir = tempfile::tempdir().unwrap();
        let errors = [
            StartupError::StorageUnavailable,
            StartupError::AlreadyRunning,
            StartupError::VaultUnavailable,
            StartupError::MissingCredential,
            StartupError::MissingRecovery,
            StartupError::MalformedCredential,
            StartupError::DatabaseMissing,
            StartupError::WrongCredential,
            StartupError::SettingsUnreadable,
            StartupError::RestoreIncomplete,
            StartupError::DatabaseUpgrade,
            StartupError::LicenseState,
            StartupError::EditionMismatch,
        ];
        let mut codes = std::collections::HashSet::new();
        for e in errors {
            assert!(codes.insert(e.code()));
            let path = report(dir.path(), e).unwrap();
            let text = fs::read_to_string(&path).unwrap();
            assert!(text.contains(e.code()) && text.contains(e.message()));
            let home = dir.path().display().to_string();
            assert!(!text.contains(&home));
            assert!(!text.contains(KEY));
            assert!(!text.contains('\u{b7}'));
            // No hex run long enough to be a key or a machine identifier.
            let longest = text
                .split(|c: char| !c.is_ascii_hexdigit())
                .map(str::len)
                .max()
                .unwrap();
            assert!(longest < 16, "{text}");
            assert_eq!(e.to_string(), e.message());
        }
        assert_eq!(
            fs::read_dir(dir.path()).unwrap().count(),
            1,
            "only the report remains"
        );
        clear_report(dir.path());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[tokio::test]
    async fn wrong_key_for_an_existing_database_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clinic.db");
        let pool = open_database(&path, KEY).await.unwrap();
        db::close(pool).await;
        // Fold the write-ahead log into the main file so the bytes are stable.
        let pool = db::open(&path, KEY).await.unwrap();
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
            .execute(&pool)
            .await
            .unwrap();
        db::close(pool).await;
        let before = listing(dir.path());
        let wrong = "f".repeat(64);
        assert_eq!(
            open_database(&path, &wrong).await.err(),
            Some(StartupError::WrongCredential)
        );
        assert_eq!(
            open_database(&path, "bad").await.err(),
            Some(StartupError::MalformedCredential)
        );
        let after: Vec<_> = listing(dir.path())
            .into_iter()
            .filter(|(n, b)| !(n.ends_with("-shm") || n.ends_with("-wal") && b.is_empty()))
            .collect();
        let before: Vec<_> = before
            .into_iter()
            .filter(|(n, b)| !(n.ends_with("-shm") || n.ends_with("-wal") && b.is_empty()))
            .collect();
        assert_eq!(after, before);
        // A damaged file is reported the same way and never replaced.
        fs::write(&path, b"damaged synthetic database").unwrap();
        assert_eq!(
            open_database(&path, KEY).await.err(),
            Some(StartupError::WrongCredential)
        );
        assert_eq!(fs::read(&path).unwrap(), b"damaged synthetic database");
        // The right key still opens the clinic afterwards.
        let fresh = dir.path().join("other.db");
        let pool = open_database(&fresh, KEY).await.unwrap();
        db::close(pool).await;
        let pool = open_database(&fresh, KEY).await.unwrap();
        db::close(pool).await;
    }
}
