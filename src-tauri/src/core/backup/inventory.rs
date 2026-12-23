//! Inventory of recovery evidence and leftovers in the data folder. The
//! inventory reports counts, sizes, age bands and verification state only and
//! never deletes, repairs or follows a link outside the folder it was given.
//! [`leftovers`] lists the copies a Super Admin may remove and [`remove`]
//! deletes one of them, never following a link.
use super::super::{db, storage::LocalFsStorage, storage::StorageService};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    path::{Component, Path},
    time::{Duration, SystemTime},
};
use ts_rs::TS;

#[derive(Serialize, TS, Default, Debug, Clone, PartialEq)]
pub struct Ages {
    #[ts(type = "number")]
    pub under_7_days: usize,
    #[ts(type = "number")]
    pub under_30_days: usize,
    #[ts(type = "number")]
    pub under_180_days: usize,
    #[ts(type = "number")]
    pub older: usize,
}
#[derive(Serialize, TS, Default, Debug, Clone, PartialEq)]
pub struct Group {
    #[ts(type = "number")]
    pub count: usize,
    #[ts(type = "number")]
    pub bytes: u64,
    pub ages: Ages,
    /// Entries whose database opens with this clinic's key and passes integrity checks.
    #[ts(type = "number")]
    pub verified: usize,
    #[ts(type = "number")]
    pub unreadable: usize,
}
#[derive(Serialize, TS, Default, Debug, Clone, PartialEq)]
pub struct LiveMedia {
    #[ts(type = "number")]
    pub referenced: usize,
    #[ts(type = "number")]
    pub verified: usize,
    #[ts(type = "number")]
    pub missing: usize,
    #[ts(type = "number")]
    pub damaged: usize,
    /// Verified files still stored in the original unencrypted form.
    #[ts(type = "number")]
    pub legacy_plaintext: usize,
}
#[derive(Serialize, TS, Default, Debug, Clone, PartialEq)]
pub struct Inventory {
    /// before-restore-* and rejected-* folders kept by restore recovery.
    pub restore_evidence: Group,
    /// pending-restore or restore-journal still present outside startup.
    pub interrupted_restore: Group,
    /// Temporary files and folders left by an interrupted backup, restore or conversion.
    pub staging_leftovers: Group,
    pub pre_migration_copies: Group,
    /// Files under media with no media record.
    pub orphan_media: Group,
    /// Files for media records that are not linked to any record owner.
    pub unlinked_media: Group,
    pub live_media: LiveMedia,
    /// Browser engine profile folders in the data folder.
    pub webview_profiles: Group,
    /// Links and junctions that were counted but not followed.
    #[ts(type = "number")]
    pub links_skipped: usize,
}

/// A leftover copy kept by an upgrade or a restore.
#[derive(Serialize, TS, Debug, Clone, PartialEq)]
pub struct Leftover {
    /// Folder or file name inside the data folder.
    pub name: String,
    /// pre_migration, before_restore or rejected.
    pub kind: String,
    #[ts(type = "number")]
    pub bytes: u64,
    /// Last change, RFC 3339 UTC.
    pub modified_at: Option<String>,
    /// The newest pre-migration copy, which cleanup always keeps.
    pub keep: bool,
}
/// Leftover copies in `root`, newest first. Links and junctions are never listed.
pub fn leftovers(root: &Path) -> Vec<Leftover> {
    let mut out = vec![];
    let mut links = 0;
    let Ok(entries) = fs::read_dir(root) else {
        return out;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(meta) = fs::symlink_metadata(entry.path()) else {
            continue;
        };
        if is_link(&meta) {
            continue;
        }
        let kind = if name.starts_with("pre-migration-") && name.ends_with(".db") && meta.is_file()
        {
            "pre_migration"
        } else if name.starts_with("before-restore-") && meta.is_dir() {
            "before_restore"
        } else if name.starts_with("rejected-") && meta.is_dir() {
            "rejected"
        } else {
            continue;
        };
        out.push(Leftover {
            bytes: size(&entry.path(), &mut links),
            modified_at: meta.modified().ok().map(|m| {
                chrono::DateTime::<chrono::Utc>::from(m)
                    .to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
            }),
            kind: kind.into(),
            name,
            keep: false,
        });
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at).then(b.name.cmp(&a.name)));
    // Pre-migration names carry their UTC time, so the greatest name is the newest copy.
    if let Some(newest) = out
        .iter_mut()
        .filter(|l| l.kind == "pre_migration")
        .max_by(|a, b| a.name.cmp(&b.name))
    {
        newest.keep = true;
    }
    out
}
/// Deletes one leftover copy at `path`: a file, or a folder and everything in it. A link is
/// refused, and links inside a folder are removed as links, never followed.
pub fn remove(path: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if is_link(&meta) {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    if meta.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}
fn age(now: SystemTime, modified: Option<SystemTime>, ages: &mut Ages) {
    let days = modified
        .and_then(|m| now.duration_since(m).ok())
        .unwrap_or(Duration::ZERO)
        .as_secs()
        / 86_400;
    match days {
        0..7 => ages.under_7_days += 1,
        7..30 => ages.under_30_days += 1,
        30..180 => ages.under_180_days += 1,
        _ => ages.older += 1,
    }
}
/// True for symbolic links, junctions and other reparse points, which are never followed.
fn is_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}
/// Total size below `path` without following links. Links are counted in `links`.
fn size(path: &Path, links: &mut usize) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    if is_link(&meta) {
        *links += 1;
        return 0;
    }
    if !meta.is_dir() {
        return meta.len();
    }
    fs::read_dir(path)
        .map(|d| d.flatten().map(|e| size(&e.path(), links)).sum())
        .unwrap_or(0)
}
fn add(group: &mut Group, now: SystemTime, path: &Path, links: &mut usize) {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return;
    };
    group.count += 1;
    age(now, meta.modified().ok(), &mut group.ages);
    group.bytes += size(path, links);
}
async fn readable(path: &Path, key: &str, archive: bool) -> bool {
    if fs::symlink_metadata(path).map_or(true, |m| is_link(&m) || !m.is_file()) {
        return false;
    }
    if archive {
        db::inspect_archive(path, key).await.is_ok()
    } else {
        db::inspect(path, key).await.is_ok()
    }
}
fn temporary(name: &str) -> bool {
    name.starts_with(".tmp")
}

/// Inventories `root`, the clinic data folder, and the backup `folder`. The
/// live database is only read through `pool`.
pub async fn inventory(
    root: &Path,
    folder: &Path,
    key: &str,
    pool: &sqlx::SqlitePool,
    now: SystemTime,
) -> Result<Inventory, Box<dyn std::error::Error + Send + Sync>> {
    let mut inv = Inventory::default();
    let mut links = 0;
    for entry in fs::read_dir(root)?.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let meta = fs::symlink_metadata(&path)?;
        if is_link(&meta) {
            links += 1;
            continue;
        }
        if name.starts_with("before-restore-") || name.starts_with("rejected-") {
            add(&mut inv.restore_evidence, now, &path, &mut links);
            let mut ok = false;
            for candidate in ["clinic.db", "staged/clinic.db", "journal/clinic.db"] {
                ok |= readable(&path.join(candidate), key, false).await;
            }
            if ok {
                inv.restore_evidence.verified += 1
            } else {
                inv.restore_evidence.unreadable += 1
            }
        } else if name == "pending-restore" || name == "restore-journal" {
            add(&mut inv.interrupted_restore, now, &path, &mut links);
        } else if name.starts_with("pre-migration-") && name.ends_with(".db") {
            add(&mut inv.pre_migration_copies, now, &path, &mut links);
            if readable(&path, key, true).await {
                inv.pre_migration_copies.verified += 1
            } else {
                inv.pre_migration_copies.unreadable += 1
            }
        } else if temporary(&name) {
            add(&mut inv.staging_leftovers, now, &path, &mut links);
        } else if name.eq_ignore_ascii_case("EBWebView") {
            add(&mut inv.webview_profiles, now, &path, &mut links);
        }
    }
    if folder != root && fs::symlink_metadata(folder).is_ok_and(|m| m.is_dir() && !is_link(&m)) {
        for dir in [folder.to_owned(), folder.join("objects")] {
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if temporary(&name) {
                    add(&mut inv.staging_leftovers, now, &entry.path(), &mut links);
                }
            }
        }
    }
    // Media records: linked ones are the live manifest; the rest are unlinked uploads.
    let rows: Vec<(String, String, String, String, i64, bool)> = sqlx::query_as(
        "SELECT id,created_by,relative_key,sha256,bytes,(patient_id IS NOT NULL OR report_id IS NOT NULL OR consultation_id IS NOT NULL OR transfusion_id IS NOT NULL OR aid_id IS NOT NULL OR voucher_id IS NOT NULL OR staff_id IS NOT NULL) FROM media",
    )
    .fetch_all(pool)
    .await?;
    let media = root.join("media");
    let store = LocalFsStorage::new(media.clone(), key)?;
    let mut known = HashSet::new();
    for (id, created_by, relative_key, sha256, bytes, linked) in rows {
        // Only an owner folder and a file name are ever resolved below media.
        let key_path = Path::new(&relative_key);
        if key_path.components().count() != 2
            || !key_path
                .components()
                .all(|c| matches!(c, Component::Normal(_)))
        {
            if linked {
                inv.live_media.referenced += 1;
                inv.live_media.damaged += 1;
            } else {
                inv.unlinked_media.count += 1;
                inv.unlinked_media.unreadable += 1;
            }
            continue;
        }
        let file = media.join(&relative_key);
        known.insert(file.clone());
        if !linked {
            if fs::symlink_metadata(&file).is_ok() {
                add(&mut inv.unlinked_media, now, &file, &mut links);
            }
            continue;
        }
        inv.live_media.referenced += 1;
        let stored = crate::core::storage::Stored {
            id,
            created_by,
            relative_key,
            sha256,
            mime: String::new(),
            bytes,
        };
        let Ok(obj) = stored.object() else {
            inv.live_media.damaged += 1;
            continue;
        };
        match fs::symlink_metadata(&file) {
            Err(_) => inv.live_media.missing += 1,
            Ok(m) if is_link(&m) => {
                links += 1;
                inv.live_media.damaged += 1
            }
            Ok(m) => match store.open(obj.owner, &obj) {
                Ok(_) => {
                    inv.live_media.verified += 1;
                    if m.len() == obj.bytes as u64 && !store.encrypted(&file) {
                        inv.live_media.legacy_plaintext += 1
                    }
                }
                Err(_) => inv.live_media.damaged += 1,
            },
        }
    }
    if let Ok(owners) = fs::read_dir(&media) {
        for owner in owners.flatten() {
            let path = owner.path();
            let meta = fs::symlink_metadata(&path)?;
            if is_link(&meta) {
                links += 1;
                continue;
            }
            if !meta.is_dir() {
                add(&mut inv.orphan_media, now, &path, &mut links);
                continue;
            }
            for file in fs::read_dir(&path)?.flatten() {
                let file = file.path();
                if fs::symlink_metadata(&file).is_ok_and(|m| is_link(&m)) {
                    links += 1;
                } else if !known.contains(&file) {
                    add(&mut inv.orphan_media, now, &file, &mut links);
                }
            }
        }
    }
    inv.links_skipped = links;
    Ok(inv)
}
