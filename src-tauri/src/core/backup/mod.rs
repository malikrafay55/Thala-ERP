pub mod archive;
pub mod inventory;
use crate::{
    core::{
        audit, db,
        error::*,
        id, now, only,
        storage::{r2, verify_manifest},
    },
    App,
};
use archive::Fallible;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use ts_rs::TS;
/// Edition this build writes into archives and accepts on restore.
pub const EDITION: &str = if cfg!(feature = "review") {
    "review"
} else {
    "standard"
};
#[derive(Clone)]
pub struct Config {
    pub root: PathBuf,
    pub db_key: String,
    pub recovery: [u8; 32],
}
#[derive(Default, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub local: Option<PathBuf>,
    pub sync: Option<PathBuf>,
    pub remote: Option<r2::Remote>,
}
impl Settings {
    /// Reads the saved settings. No saved entry means defaults. A saved entry
    /// that cannot be read is an error, never a silent reset to defaults.
    pub fn from_saved(raw: Option<&str>) -> std::result::Result<Self, serde_json::Error> {
        raw.map_or(Ok(Self::default()), serde_json::from_str)
    }
}
#[derive(Default)]
pub struct Runtime {
    pub vault: String,
    pub config: Option<Config>,
    pub settings: Mutex<Settings>,
    pub serial: tokio::sync::Mutex<()>,
    verified: r2::Verified,
    /// Transport for cloud copies, replaced by a local fake in tests.
    pub cloud: r2::Link,
    sealed: Arc<archive::Sealed>,
    retention_checked: Mutex<Option<Instant>>,
    /// How many cloud backups held up the last cloud attachment cleanup, so the audit log
    /// says so once per change instead of at every check.
    cloud_prune_skipped: Mutex<usize>,
    pub network: tokio::sync::Mutex<()>,
    picks: Mutex<HashMap<String, (String, String, PathBuf, Instant)>>,
    stages: Mutex<HashMap<String, Stage>>,
    pub stopping: AtomicBool,
    pub gate: tokio::sync::RwLock<()>,
    pub restart: Option<Arc<dyn Fn() + Send + Sync>>,
    pub consent: Mutex<HashMap<String, (String, i64)>>,
    /// When this process configured backups. Only jobs created before it are left over from a
    /// previous run; [`resume`] never touches a job this run started.
    started: String,
}
impl Runtime {
    pub fn configured(
        config: Config,
        settings: Settings,
        restart: Option<Arc<dyn Fn() + Send + Sync>>,
    ) -> Self {
        Self {
            config: Some(config),
            settings: Mutex::new(settings),
            restart,
            started: now(),
            ..Self::default()
        }
    }
    pub fn config(&self) -> Result<&Config> {
        self.config.as_ref().ok_or(Error(503, "NOT_CONFIGURED"))
    }
    pub fn pick(&self, user: &str, kind: &str, path: PathBuf) -> String {
        let token = id();
        let mut picks = self.picks.lock().unwrap();
        picks.retain(|_, v| v.3.elapsed().as_secs() < 600);
        picks.insert(
            token.clone(),
            (user.into(), kind.into(), path, Instant::now()),
        );
        token
    }
    pub fn consume(&self, user: &str, kind: &str, token: &str) -> Result<PathBuf> {
        let (a, k, p, t) = self.picks.lock().unwrap().remove(token).ok_or(INVALID)?;
        if a != user || k != kind || t.elapsed().as_secs() > 600 {
            return Err(DENIED);
        }
        Ok(p)
    }
    pub fn folder(&self) -> Result<PathBuf> {
        Ok(self
            .settings
            .lock()
            .unwrap()
            .local
            .clone()
            .unwrap_or(self.config()?.root.join("backups")))
    }
    pub fn save(&self, settings: Settings) -> Result<()> {
        self.config()?;
        if self.vault.is_empty() {
            return Err(DENIED);
        }
        keyring::Entry::new(&self.vault, "backup-settings")
            .and_then(|e| e.set_password(&serde_json::to_string(&settings).unwrap()))
            .map_err(|_| INTERNAL)?;
        *self.settings.lock().unwrap() = settings;
        Ok(())
    }
}
#[derive(Serialize, TS, sqlx::FromRow, Clone)]
pub struct Job {
    pub id: String,
    pub target: String,
    pub operation: String,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub finished_at: Option<String>,
    pub error_code: Option<String>,
    pub retries: i32,
}
#[derive(Serialize, TS)]
pub struct BackupStatus {
    pub local_at: Option<String>,
    pub cloud_at: Option<String>,
    pub pending: i32,
    pub local_color: String,
    pub cloud_color: String,
    pub cloud_configured: bool,
    pub sync_configured: bool,
    pub secondary: bool,
    /// Attachments found missing or damaged by the check before the last upgrade (0 when that
    /// check found none or no upgrade has run since 0.1.8).
    pub media_problems: i32,
    /// When that check ran.
    pub media_checked_at: Option<String>,
}
fn color(value: Option<&str>) -> String {
    let Some(time) = value.and_then(|x| chrono::DateTime::parse_from_rfc3339(x).ok()) else {
        return "unavailable".into();
    };
    match (chrono::Utc::now() - time.to_utc()).num_days() {
        7.. => "red",
        3.. => "amber",
        _ => "green",
    }
    .into()
}
pub async fn status(s: &App) -> Result<BackupStatus> {
    let(local_at,cloud_at,pending):(Option<String>,Option<String>,i32)=sqlx::query_as("SELECT max(CASE WHEN target='local' AND status='verified' AND operation!='restore' THEN finished_at END),max(CASE WHEN target IN ('cloud','sync_folder') AND status='verified' THEN finished_at END),count(CASE WHEN status IN ('queued','running') THEN 1 END) FROM backup_logs").fetch_one(&s.db).await?;
    let check: Option<(String, Option<i32>)> = sqlx::query_as(
        "SELECT created_at,json_extract(changes_json,'$.problems') FROM audit_logs WHERE record_id=? AND json_type(changes_json,'$.problems')='integer' ORDER BY created_at DESC,rowid DESC LIMIT 1",
    )
    .bind(db::MEDIA_CHECK_RECORD)
    .fetch_optional(&s.db)
    .await?;
    let set = s.backup.settings.lock().unwrap();
    Ok(BackupStatus {
        media_problems: check.as_ref().and_then(|c| c.1).unwrap_or(0),
        media_checked_at: check.map(|c| c.0),
        local_color: color(local_at.as_deref()),
        cloud_color: color(cloud_at.as_deref()),
        local_at,
        cloud_at,
        pending,
        cloud_configured: set.remote.is_some(),
        sync_configured: set.sync.is_some(),
        secondary: set.local.is_some(),
    })
}
pub async fn list(s: &App, key: Option<&str>) -> Result<Vec<Job>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT * FROM backup_logs WHERE deleted_at IS NULL AND {} ORDER BY created_at DESC LIMIT 100", only("id", 1, key)))).bind(key).fetch_all(&s.db).await?)
}
async fn enqueue(s: &App, actor: &str, target: &str, op: &str, name: Option<&str>) -> Result<Job> {
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let k = id();
    let job=sqlx::query_as("INSERT INTO backup_logs(id,created_at,updated_at,created_by,target,operation,status,manifest_key,retries) VALUES(?1,?2,?2,?3,?4,?5,'queued',?6,0) RETURNING *").bind(&k).bind(now()).bind(actor).bind(target).bind(op).bind(name).fetch_one(&mut *tx).await?;
    audit::log(&mut tx, actor, "administration", &k, "CREATE", Some(op)).await?;
    tx.commit().await?;
    Ok(job)
}
async fn state(s: &App, job: &Job, status: &str) -> Result<()> {
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("UPDATE backup_logs SET status=?1,updated_at=?2,finished_at=CASE WHEN ?1 IN ('failed','verified') THEN ?2 END,error_code=CASE WHEN ?1 IN ('failed','queued') THEN 'CHECK_DESTINATION_OR_ARCHIVE' END,retries=retries+(?1='queued'),next_attempt=?3 WHERE id=?4").bind(status).bind(now()).bind((chrono::Utc::now()+chrono::Duration::seconds(60*(1<<job.retries.min(6)))).to_rfc3339()).bind(&job.id).execute(&mut *tx).await?;
    audit::log(
        &mut tx,
        &job.created_by,
        "administration",
        &job.id,
        "STATUS_CHANGE",
        Some(status),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
pub async fn start(
    s: &App,
    actor: &str,
    target: &str,
    usb: Option<PathBuf>,
    op: &str,
) -> Result<Job> {
    s.backup.config()?;
    let settings = s.backup.settings.lock().unwrap().clone();
    let folder = match target {
        "usb" => usb.ok_or(INVALID)?,
        "local" => s.backup.folder()?,
        "cloud" if settings.remote.is_some() => s.backup.folder()?,
        "sync_folder" if settings.sync.is_some() => s.backup.folder()?,
        _ => return Err(INVALID),
    };
    let job = enqueue(
        s,
        actor,
        if target == "usb" { "usb" } else { "local" },
        op,
        None,
    )
    .await?;
    let copy = job.clone();
    let app = s.clone();
    let target = target.to_owned();
    tokio::spawn(async move {
        let _lock = app.backup.serial.lock().await;
        let _ = snapshot(&app, &copy, folder, &target, false).await;
    });
    Ok(job)
}
async fn snapshot(
    s: &App,
    job: &Job,
    folder: PathBuf,
    target: &str,
    closing: bool,
) -> Result<bool> {
    let ctx = s.backup.config()?;
    state(s, job, "running").await?;
    let name = format!(
        "{}-{}-{}.thalas",
        job.operation,
        chrono::Utc::now().format("%Y%m%dT%H%M%S%f"),
        job.id
    );
    let path = folder.join(&name);
    let Ok(missing) = archive::create_with(&s.db, ctx, path.clone(), s.backup.sealed.clone()).await
    else {
        state(s, job, "failed").await?;
        return Err(INTERNAL);
    };
    state(s, job, "verified").await?;
    record_missing(s, job, &missing).await?;
    if target != "usb" && job.operation != "safety" {
        let settings = s.backup.settings.lock().unwrap().clone();
        for (kind, enabled) in [
            ("cloud", settings.remote.is_some()),
            ("sync_folder", settings.sync.is_some()),
        ] {
            if enabled && (target == "local" || target == kind) {
                enqueue(s, &job.created_by, kind, &job.operation, Some(&name)).await?;
            }
        }
        if job.operation == "daily" {
            *s.backup.retention_checked.lock().unwrap() = None;
            // Never wait for the network at shutdown. The transfer task retries pruning.
            if !closing {
                if let Ok(_guard) = s.backup.network.try_lock() {
                    rotate_daily(s, folder, ctx.recovery, &job.created_by, None).await?;
                }
            }
        }
    }
    Ok(missing.is_empty())
}
/// Most media ids one attachment-check audit row lists.
const MISSING_LISTED: usize = 100;
/// Records attachments a backup had to leave out (missing or damaged in the live media folder)
/// under the attachment-check record that backup status reads, so Settings warns about them.
/// A clean backup after such a warning records the all-clear; other clean backups write nothing.
async fn record_missing(s: &App, job: &Job, missing: &[String]) -> Result<()> {
    let last: Option<i64> = sqlx::query_scalar(
        "SELECT json_extract(changes_json,'$.problems') FROM audit_logs WHERE record_id=? AND json_type(changes_json,'$.problems')='integer' ORDER BY created_at DESC,rowid DESC LIMIT 1",
    )
    .bind(db::MEDIA_CHECK_RECORD)
    .fetch_optional(&s.db)
    .await?
    .flatten();
    if missing.is_empty() && last.unwrap_or(0) == 0 {
        return Ok(());
    }
    let reason = if missing.is_empty() {
        "Backup check: every attachment was backed up".to_string()
    } else {
        format!(
            "Backup check: {} attachments are missing or damaged and were left out; everything else was backed up",
            missing.len()
        )
    };
    let listed = &missing[..missing.len().min(MISSING_LISTED)];
    let t = now();
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id,changes_json) VALUES(?1,?2,?2,?3,'administration',?4,'STATUS_CHANGE',?5,?6,?7)")
        .bind(id())
        .bind(&t)
        .bind(&job.created_by)
        .bind(db::MEDIA_CHECK_RECORD)
        .bind(reason)
        .bind(id())
        .bind(serde_json::json!({ "problems": missing.len(), "media_ids": listed, "backup": job.id }).to_string())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}
/// Longest a close-time daily waits for another backup task (an expired daily still being
/// removed from the cloud, a manual backup) before closing goes ahead without it.
pub const CLOSE_WAIT: std::time::Duration = std::time::Duration::from_secs(15);
pub async fn daily(s: &App, closing: bool) -> Result<()> {
    daily_within(s, closing, CLOSE_WAIT).await
}
async fn daily_within(s: &App, closing: bool, wait: std::time::Duration) -> Result<()> {
    if s.backup.stopping.load(Ordering::Acquire) {
        return Ok(());
    }
    let _lock = if closing {
        match tokio::time::timeout(wait, s.backup.serial.lock()).await {
            Ok(lock) => lock,
            Err(_) => {
                // Closing never waits on the network: skip, note it, and let the next start's
                // daily cover the changes.
                let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
                audit::log(
                    &mut tx,
                    crate::core::SYSTEM_ACTOR,
                    "administration",
                    &id(),
                    "STATUS_CHANGE",
                    Some("Close-time backup skipped: another backup task was still running"),
                )
                .await?;
                tx.commit().await?;
                return Ok(());
            }
        }
    } else {
        s.backup.serial.lock().await
    };
    let actor:Option<String>=sqlx::query_scalar("SELECT id FROM users WHERE role='super_admin' AND active=1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1").fetch_optional(&s.db).await?;
    if let Some(a) = actor {
        let today = (chrono::Utc::now() + chrono::Duration::hours(5))
            .date_naive()
            .to_string();
        if !closing && sqlx::query_scalar::<_,bool>(
            "SELECT EXISTS(SELECT 1 FROM backup_logs WHERE target='local' AND operation='daily' AND status='verified' AND deleted_at IS NULL AND date(finished_at,'+5 hours')=?)"
        ).bind(today).fetch_one(&s.db).await? {
            return Ok(());
        }
        if closing && unchanged_since_daily(s).await? {
            return Ok(());
        }
        let job = enqueue(s, &a, "local", "daily", None).await?;
        snapshot(s, &job, s.backup.folder()?, "local", closing).await?;
    }
    Ok(())
}
/// Audit rows that do not change clinic records: sign-in sessions and the backup jobs' own
/// bookkeeping (job states, retention). Shared by the close-time check.
const NOT_A_WRITE: &str = "a.module='auth' OR (a.module='administration' AND (a.record_id IN (SELECT id FROM backup_logs) OR a.record_id='attachment-check' OR a.reason LIKE 'Daily retention%' OR a.reason LIKE 'Backup retention%' OR a.reason LIKE 'Close-time backup skipped%'))";
/// True when the newest verified local daily was started after the last change to clinic
/// records, so a close-time backup would copy the same data again. Every change writes an audit
/// row in the same transaction, so "no audit row since the daily started" means no change.
/// The daily's start (created_at, before its database copy was taken) is used rather than its
/// finish, so a change made while the copy was written still counts as after it.
pub async fn unchanged_since_daily(s: &App) -> Result<bool> {
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT EXISTS(SELECT 1 FROM backup_logs d WHERE d.target='local' AND d.operation='daily' AND d.status='verified' AND d.deleted_at IS NULL
           AND d.created_at=(SELECT max(created_at) FROM backup_logs WHERE target='local' AND operation='daily' AND status='verified' AND deleted_at IS NULL)
           AND NOT EXISTS(SELECT 1 FROM audit_logs a WHERE a.created_at>=d.created_at AND NOT ({NOT_A_WRITE})))"
    )))
    .fetch_one(&s.db)
    .await?)
}
/// Writes a verified local snapshot outside the daily rotation. Used right
/// before a desktop update replaces the program files.
pub async fn safety(s: &App, actor: &str) -> Result<Job> {
    let folder = s.backup.folder()?;
    let _lock = s.backup.serial.lock().await;
    let job = enqueue(s, actor, "local", "safety", None).await?;
    snapshot(s, &job, folder, "local", false).await?;
    list(s, Some(&job.id)).await?.pop().ok_or(INTERNAL)
}
/// Records that an administrator reviewed the recovery inventory. Nothing is
/// removed; any cleanup is a separate, explicitly approved step.
pub async fn acknowledge(s: &App, actor: &str, inv: &inventory::Inventory) -> Result<String> {
    let summary = format!(
        "Recovery inventory acknowledged: {} restore evidence, {} interrupted restore, {} leftovers, {} pre-migration copies, {} orphan media, {} unlinked media, {} missing and {} damaged live media, {} unencrypted live media, {} browser profiles, {} links not followed",
        inv.restore_evidence.count,
        inv.interrupted_restore.count,
        inv.staging_leftovers.count,
        inv.pre_migration_copies.count,
        inv.orphan_media.count,
        inv.unlinked_media.count,
        inv.live_media.missing,
        inv.live_media.damaged,
        inv.live_media.legacy_plaintext,
        inv.webview_profiles.count,
        inv.links_skipped,
    );
    let key = id();
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    audit::log(
        &mut tx,
        actor,
        "administration",
        &key,
        "STATUS_CHANGE",
        Some(&summary),
    )
    .await?;
    tx.commit().await?;
    Ok(key)
}
pub async fn resume(s: &App) -> Result<()> {
    let started = &s.backup.started;
    let pending: Vec<Job> = sqlx::query_as("SELECT * FROM backup_logs WHERE status IN ('queued','running') AND deleted_at IS NULL AND (?1='' OR created_at<?1) ORDER BY created_at")
        .bind(started)
        .fetch_all(&s.db).await?;
    for j in pending {
        if matches!(j.status.as_str(), "queued" | "running") {
            state(
                s,
                &j,
                if matches!(j.target.as_str(), "cloud" | "sync_folder") {
                    "queued"
                } else {
                    "failed"
                },
            )
            .await?
        }
    }
    Ok(())
}
// Both the serial and network locks are held; a passed `serial` guard is released before the
// cloud attachment cleanup. A newer verified local daily
// supersedes expired queued dailies. Never discard an active transfer or the
// newest outstanding copy for a destination. An expired daily that was copied to
// the cloud or the sync folder is removed there first; when that removal fails the
// local file stays and the next pass tries again. Attachment copies (objects/) that
// no remaining archive names are removed afterwards, here and in the sync folder.
async fn rotate_daily(
    s: &App,
    folder: PathBuf,
    key: [u8; 32],
    actor: &str,
    serial: Option<tokio::sync::MutexGuard<'_, ()>>,
) -> Result<()> {
    let scan = folder.clone();
    let expired = tokio::task::spawn_blocking(move || archive::expired_daily(&scan, &key))
        .await
        .map_err(|_| INTERNAL)?
        .map_err(|_| INTERNAL)?;
    let settings = s.backup.settings.lock().unwrap().clone();
    for path in expired {
        let name = path.file_name().and_then(|n| n.to_str()).ok_or(INTERNAL)?;
        let protect: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM backup_logs a WHERE a.manifest_key=? AND
             (a.status='running' OR (a.status='queued' AND NOT EXISTS(
              SELECT 1 FROM backup_logs b WHERE b.target=a.target AND b.operation='daily'
              AND b.created_at>a.created_at AND b.status IN ('queued','verified')))))",
        )
        .bind(name)
        .fetch_one(&s.db)
        .await?;
        if protect {
            continue;
        }
        // Copies made by a verified transfer of this archive.
        let copies: Vec<(String, String)> = sqlx::query_as(
            "SELECT id,target FROM backup_logs WHERE manifest_key=? AND operation='daily' AND status='verified' AND target IN ('cloud','sync_folder') AND deleted_at IS NULL",
        )
        .bind(name)
        .fetch_all(&s.db)
        .await?;
        let mut removed_copies = vec![];
        let mut kept = false;
        for (job, target) in copies {
            let gone = match target.as_str() {
                "cloud" => match &settings.remote {
                    Some(remote) => remote.delete(name, &*s.backup.cloud.0).await.is_ok(),
                    // A disconnected cloud destination cannot be cleaned; the local file may go.
                    None => true,
                },
                _ => match settings.sync.clone() {
                    Some(dir) => {
                        let n = name.to_owned();
                        tokio::task::spawn_blocking(move || r2::unsync(&n, &dir))
                            .await
                            .is_ok_and(|r| r.is_ok())
                    }
                    None => true,
                },
            };
            if gone {
                removed_copies.push((job, target));
            } else {
                kept = true;
            }
        }
        if !removed_copies.is_empty() {
            let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
            for (job, target) in &removed_copies {
                // The copy is gone; its job leaves the list so it is not removed twice.
                sqlx::query("UPDATE backup_logs SET deleted_at=?1,updated_at=?1 WHERE id=?2")
                    .bind(now())
                    .bind(job)
                    .execute(&mut *tx)
                    .await?;
                audit::log(
                    &mut tx,
                    actor,
                    "administration",
                    job,
                    "STATUS_CHANGE",
                    Some(&format!(
                        "Expired daily removed from the {}",
                        if target == "cloud" {
                            "cloud copy"
                        } else {
                            "sync folder"
                        }
                    )),
                )
                .await?;
            }
            tx.commit().await?;
        }
        if kept {
            continue;
        }
        // The superseded jobs and the cleanup row are committed only once the file is gone. A
        // file that cannot be removed (antivirus, a sync client holding it, read-only folder)
        // is skipped and left for the next retention check, with nothing written for it.
        let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
        let jobs: Vec<String> = sqlx::query_scalar(
            "UPDATE backup_logs SET status='failed',error_code='SUPERSEDED_BY_RETENTION',
             updated_at=?1,finished_at=?1 WHERE manifest_key=?2 AND operation='daily'
             AND status='queued' RETURNING id",
        )
        .bind(now())
        .bind(name)
        .fetch_all(&mut *tx)
        .await?;
        for job in jobs {
            audit::log(
                &mut tx,
                actor,
                "administration",
                &job,
                "STATUS_CHANGE",
                Some("Expired daily superseded"),
            )
            .await?;
        }
        audit::log(
            &mut tx,
            actor,
            "administration",
            &id(),
            "STATUS_CHANGE",
            Some("Daily retention cleanup requested"),
        )
        .await?;
        if fs::remove_file(&path).is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound) {
            tx.rollback().await?;
            continue;
        }
        tx.commit().await?;
    }
    let mut places = vec![folder];
    if let Some(dir) = settings.sync.clone() {
        places.push(dir);
    }
    for (i, dir) in places.into_iter().enumerate() {
        let removed = tokio::task::spawn_blocking(move || {
            archive::prune_objects(&dir, &key, std::time::SystemTime::now())
        })
        .await
        .map_err(|_| INTERNAL)?
        .map_err(|_| INTERNAL)?;
        if !removed.is_empty() {
            let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
            audit::log(
                &mut tx,
                actor,
                "administration",
                &id(),
                "STATUS_CHANGE",
                Some(&format!(
                    "Backup retention removed {} unused attachment copies from the {}",
                    removed.len(),
                    if i == 0 {
                        "backup folder"
                    } else {
                        "sync folder"
                    }
                )),
            )
            .await?;
            tx.commit().await?;
        }
    }
    // The cloud cleanup can wait minutes on an unreachable network. It runs after the backup
    // lock is released so closing (which takes that lock) never waits on it; objects newer
    // than OBJECT_GRACE are never removed, so a backup written meanwhile keeps its copies.
    drop(serial);
    if let Some(remote) = &settings.remote {
        let local = s.backup.folder()?;
        // A cloud that cannot be reached now is tried again at the next retention check.
        if let Ok(pruned) = remote
            .prune_objects(&local, &key, &*s.backup.cloud.0, chrono::Utc::now())
            .await
        {
            let note = cloud_prune_note(&pruned, &mut s.backup.cloud_prune_skipped.lock().unwrap());
            if let Some(note) = note {
                let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
                audit::log(
                    &mut tx,
                    actor,
                    "administration",
                    &id(),
                    "STATUS_CHANGE",
                    Some(&note),
                )
                .await?;
                tx.commit().await?;
            }
        }
    }
    *s.backup.retention_checked.lock().unwrap() = Some(Instant::now());
    Ok(())
}
/// The audit line for one cloud attachment cleanup, if any. A skipped cleanup is noted once
/// each time the number of cloud backups without a local copy changes; `last` keeps that number.
fn cloud_prune_note(pruned: &r2::Pruned, last: &mut usize) -> Option<String> {
    let changed = pruned.unknown != *last;
    *last = pruned.unknown;
    if pruned.unknown > 0 {
        return changed.then(|| {
            format!(
                "Unused attachment copies in the cloud were kept: {} cloud {} no copy on this computer, so the attachments {} are not known",
                pruned.unknown,
                if pruned.unknown == 1 { "backup has" } else { "backups have" },
                if pruned.unknown == 1 { "it needs" } else { "they need" },
            )
        });
    }
    (!pruned.removed.is_empty()).then(|| {
        format!(
            "Backup retention removed {} unused attachment copies from the cloud copy",
            pruned.removed.len()
        )
    })
}
/// Marks a queued copy job failed with `code` and audits it, so one bad entry never holds up
/// the rest of the queue.
async fn reject(s: &App, job: &Job, code: &str, why: &str) -> Result<()> {
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("UPDATE backup_logs SET status='failed',error_code=?1,updated_at=?2,finished_at=?2 WHERE id=?3")
        .bind(code)
        .bind(now())
        .bind(&job.id)
        .execute(&mut *tx)
        .await?;
    audit::log(
        &mut tx,
        &job.created_by,
        "administration",
        &job.id,
        "STATUS_CHANGE",
        Some(why),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
/// A plain archive file name inside the backup folder: no folder parts, ends in .thalas.
pub fn valid_archive_name(name: &str) -> bool {
    name.ends_with(".thalas")
        && name.len() > ".thalas".len()
        && !name.contains(['/', ':', '\\'])
        && name != ".."
        && !name.starts_with('.')
}
pub async fn transfer(s: &App) -> Result<()> {
    let _lock = s.backup.network.lock().await;
    let settings = s.backup.settings.lock().unwrap().clone();
    let recovery = s.backup.config()?.recovery;
    // Run pending retention first so close-time snapshots supersede older queued dailies
    // before uploading them.
    if s.backup.retention_checked.lock().unwrap().is_none() {
        if let Ok(serial) = s.backup.serial.try_lock() {
            let folder = s.backup.folder()?;
            // A failed retention pass never holds up the uploads below; it stays due.
            if folder.is_dir() {
                let _ = rotate_daily(s, folder, recovery, crate::core::SYSTEM_ACTOR, Some(serial))
                    .await;
            }
        }
    }
    let rows:Vec<(String,String)>=sqlx::query_as("SELECT id,manifest_key FROM backup_logs WHERE target IN ('cloud','sync_folder') AND status='queued' AND (next_attempt IS NULL OR next_attempt<=?) ORDER BY created_at LIMIT 10").bind(now()).fetch_all(&s.db).await?;
    // Keep polling queued jobs. Scan the archive on startup, after a transfer
    // or snapshot, and hourly while idle. A skipped or failed scan stays due.
    if !rows.is_empty() {
        *s.backup.retention_checked.lock().unwrap() = None;
    }
    for (k, name) in rows {
        let j = list(s, Some(&k)).await?.pop().ok_or(MISSING)?;
        if !valid_archive_name(&name) {
            reject(
                s,
                &j,
                "INVALID_NAME",
                "Copy refused: the archive name is not a backup file name",
            )
            .await?;
            continue;
        }
        let path = s.backup.folder()?.join(name);
        state(s, &j, "running").await?;
        let success = match j.target.as_str() {
            "cloud" => {
                if let Some(remote) = &settings.remote {
                    remote
                        .upload(&path, &recovery, &s.backup.verified, &*s.backup.cloud.0)
                        .await
                        .is_ok()
                } else {
                    false
                }
            }
            _ => {
                if let Some(dir) = settings.sync.clone() {
                    tokio::task::spawn_blocking(move || r2::sync(&path, &recovery, &dir))
                        .await
                        .is_ok_and(|r| r.is_ok())
                } else {
                    false
                }
            }
        };
        state(s, &j, if success { "verified" } else { "queued" }).await?;
    }
    if s.backup
        .retention_checked
        .lock()
        .unwrap()
        .is_some_and(|t| t.elapsed().as_secs() < 3600)
    {
        return Ok(());
    }
    if let Ok(serial) = s.backup.serial.try_lock() {
        let folder = s.backup.folder()?;
        if folder.is_dir() {
            rotate_daily(s, folder, recovery, crate::core::SYSTEM_ACTOR, Some(serial)).await?;
        }
    }
    Ok(())
}

struct Stage {
    actor: String,
    dir: tempfile::TempDir,
    checked: Instant,
    import_review: bool,
}

fn authorize_source(s: &App, import_review: bool) -> Result<()> {
    if import_review {
        let licence = s.policy.summary();
        if EDITION != "standard" || !licence.activated || licence.mode != "active" {
            return Err(DENIED);
        }
    }
    Ok(())
}

pub async fn verify(
    s: &App,
    actor: &str,
    path: PathBuf,
    key: [u8; 32],
    import_review: bool,
) -> Result<Job> {
    authorize_source(s, import_review)?;
    let ctx = s.backup.config()?.clone();
    let job = enqueue(s, actor, "local", "restore", None).await?;
    let app = s.clone();
    let j = job.clone();
    tokio::spawn(async move {
        let _lock = app.backup.serial.lock().await;
        if state(&app, &j, "running").await.is_err() {
            return;
        }
        let (ok, code) = match archive::stage_source(path, key, &ctx, EDITION, import_review).await
        {
            Ok((dir, unstamped)) => {
                let mut stages = app.backup.stages.lock().unwrap();
                stages.clear();
                stages.insert(
                    j.id.clone(),
                    Stage {
                        actor: j.created_by.clone(),
                        dir,
                        checked: Instant::now(),
                        import_review,
                    },
                );
                (true, unstamped.then_some(EDITION_UNKNOWN))
            }
            Err(e) if e.to_string() == archive::OTHER_EDITION => (false, Some(OTHER_EDITION)),
            Err(_) => (false, None),
        };
        if state(&app, &j, if ok { "verified" } else { "failed" })
            .await
            .is_ok()
        {
            if let Some(code) = code {
                let _ = mark(&app, &j, code).await;
            }
        }
    });
    Ok(job)
}
/// Restore check result code: the archive was written by the other edition (Standard against
/// Review) and is refused.
pub const OTHER_EDITION: &str = "OTHER_EDITION";
/// Restore check warning on a verified job: the archive predates edition stamps (0.1.7 or
/// older), so its edition is not known. The restore is allowed.
pub const EDITION_UNKNOWN: &str = "EDITION_UNKNOWN";
/// Sets the job's result code and audits it.
async fn mark(s: &App, job: &Job, code: &str) -> Result<()> {
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("UPDATE backup_logs SET error_code=?1,updated_at=?2 WHERE id=?3")
        .bind(code)
        .bind(now())
        .bind(&job.id)
        .execute(&mut *tx)
        .await?;
    audit::log(
        &mut tx,
        &job.created_by,
        "administration",
        &job.id,
        "STATUS_CHANGE",
        Some(code),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
/// Leftover recovery copies in the data folder, newest first.
pub fn leftovers(s: &App) -> Result<Vec<inventory::Leftover>> {
    Ok(inventory::leftovers(&s.backup.config()?.root))
}
/// Full recovery inventory (counts, sizes, ages, media verification). Reads only.
pub async fn inventory(s: &App) -> Result<inventory::Inventory> {
    let ctx = s.backup.config()?;
    inventory::inventory(
        &ctx.root,
        &s.backup.folder()?,
        &ctx.db_key,
        &s.db,
        std::time::SystemTime::now(),
    )
    .await
    .map_err(|_| INTERNAL)
}
/// Removes the named leftover copies after a Super Admin confirmed them. Every name must be a
/// current leftover that may go (the newest pre-migration copy always stays); otherwise nothing
/// is removed. Each removal is audited with its name and size.
pub async fn cleanup(s: &App, actor: &str, names: &[String]) -> Result<Vec<inventory::Leftover>> {
    let root = s.backup.config()?.root.clone();
    let _lock = s.backup.serial.lock().await;
    let current = inventory::leftovers(&root);
    let mut chosen = vec![];
    for name in names {
        let item = current.iter().find(|l| &l.name == name).ok_or(MISSING)?;
        if item.keep {
            return Err(Error(409, "KEEP_NEWEST_COPY"));
        }
        if !chosen.iter().any(|c: &inventory::Leftover| &c.name == name) {
            chosen.push(item.clone());
        }
    }
    if chosen.is_empty() {
        return Err(INVALID);
    }
    let mut removed = vec![];
    for item in chosen {
        let path = root.join(&item.name);
        let done = tokio::task::spawn_blocking(move || inventory::remove(&path))
            .await
            .map_err(|_| INTERNAL)?;
        let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
        audit::log(
            &mut tx,
            actor,
            "administration",
            &id(),
            "STATUS_CHANGE",
            Some(&format!(
                "{} leftover recovery copy {} ({} bytes)",
                if done.is_ok() {
                    "Removed"
                } else {
                    "Could not remove"
                },
                item.name,
                item.bytes
            )),
        )
        .await?;
        tx.commit().await?;
        done.map_err(|_| INTERNAL)?;
        removed.push(item);
    }
    Ok(removed)
}
pub async fn apply(s: &App, actor: &str, key: &str, import_review: bool) -> Result<Job> {
    authorize_source(s, import_review)?;
    let j = list(s, Some(key)).await?.pop().ok_or(MISSING)?;
    if j.status != "verified" || j.operation != "restore" || j.created_by != actor {
        return Err(CONFLICT);
    }
    let stage = s
        .backup
        .stages
        .lock()
        .unwrap()
        .remove(key)
        .ok_or(CONFLICT)?;
    if stage.actor != actor
        || stage.import_review != import_review
        || stage.checked.elapsed().as_secs() > 1800
    {
        return Err(CONFLICT);
    }
    let ctx = s.backup.config()?;
    let _lock = s.backup.serial.lock().await;
    let dir = stage.dir;
    let staged = dir.path().join("clinic.db");
    db::inspect(&staged, &ctx.db_key)
        .await
        .map_err(|_| INVALID)?;
    let pool = db::open(&staged, &ctx.db_key).await.map_err(|_| INVALID)?;
    let approved: Result<()> = async {
        verify_manifest(&pool, dir.path().join("media"), &ctx.db_key)
            .await
            .map_err(|_| INVALID)?;
        let mut tx = pool.begin().await?;
        let admin:String=sqlx::query_scalar("SELECT id FROM users WHERE role='super_admin' AND active=1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1").fetch_optional(&mut *tx).await?.ok_or(INVALID)?;
        audit::log(
            &mut tx,
            &admin,
            "administration",
            key,
            "RESTORE",
            Some(&if import_review {
                format!("Review import approved on Standard by {actor}")
            } else {
                format!("Approved on destination by {actor}")
            }),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    .await;
    // Release every handle before the staged folder is moved.
    db::close(pool).await;
    approved?;
    let safety = enqueue(s, actor, "local", "safety", None).await?;
    let complete = snapshot(s, &safety, s.backup.folder()?, "local", false).await?;
    if import_review && !complete {
        return Err(Error(409, "INCOMPLETE_SAFETY_COPY"));
    }
    authorize_source(s, import_review)?;
    let mut tx = s.db.begin().await?;
    audit::log(
        &mut tx,
        actor,
        "administration",
        key,
        "RESTORE",
        Some(&safety.id),
    )
    .await?;
    tx.commit().await?;
    let pending = ctx.root.join("pending-restore");
    if pending.exists() {
        return Err(CONFLICT);
    }
    journal_move(dir.path(), &pending)
        .await
        .map_err(|_| INTERNAL)?;
    s.backup.stopping.store(true, Ordering::Release);
    if let Some(restart) = s.backup.restart.clone() {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(1));
            restart()
        });
    }
    Ok(j)
}
const FILES: [&str; 4] = ["clinic.db-wal", "clinic.db-shm", "media", "clinic.db"];
pub type Moving<'a> =
    std::pin::Pin<Box<dyn std::future::Future<Output = io::Result<()>> + Send + 'a>>;
/// File operations behind the restore journal. The desktop uses [`OsJournal`].
/// Tests substitute temporary contention and interruptions at any step.
pub trait JournalFs: Send + Sync {
    fn rename<'a>(&'a self, from: &'a Path, to: &'a Path) -> Moving<'a>;
    fn create_dir(&self, path: &Path) -> io::Result<()>;
    /// Creates and flushes an empty marker file that must not exist yet.
    fn mark(&self, path: &Path) -> io::Result<()>;
    /// True when another process may release the file shortly.
    fn transient(&self, error: &io::Error) -> bool;
}
pub struct OsJournal;
impl JournalFs for OsJournal {
    fn rename<'a>(&'a self, from: &'a Path, to: &'a Path) -> Moving<'a> {
        Box::pin(tokio::fs::rename(from, to))
    }
    fn create_dir(&self, path: &Path) -> io::Result<()> {
        fs::create_dir(path)
    }
    fn mark(&self, path: &Path) -> io::Result<()> {
        fs::File::create_new(path)?.sync_all()
    }
    fn transient(&self, error: &io::Error) -> bool {
        cfg!(windows) && sharing_conflict(error.raw_os_error())
    }
}
/// Windows reports a handle held by a scanner, indexer or a closing connection
/// as access denied (5), sharing violation (32) or lock violation (33).
pub fn sharing_conflict(code: Option<i32>) -> bool {
    matches!(code, Some(5 | 32 | 33))
}
/// Total time a journal move waits for a temporary conflict to clear.
pub const MOVE_RETRY: Duration = Duration::from_secs(3);
const MOVE_POLL: Duration = Duration::from_millis(30);
/// Renames with a bounded retry for temporary conflicts. The wait yields to the
/// runtime, so other tasks continue while a handle is released.
pub async fn move_with(fs: &dyn JournalFs, from: &Path, to: &Path) -> io::Result<()> {
    let start = Instant::now();
    loop {
        match fs.rename(from, to).await {
            Err(e) if fs.transient(&e) && start.elapsed() < MOVE_RETRY => {
                tokio::time::sleep(MOVE_POLL).await
            }
            result => return result,
        }
    }
}
pub async fn journal_move(from: impl AsRef<Path>, to: impl AsRef<Path>) -> io::Result<()> {
    move_with(&OsJournal, from.as_ref(), to.as_ref()).await
}
async fn rollback(root: &Path, fs: &dyn JournalFs) -> Fallible<()> {
    let journal = root.join("restore-journal");
    if !journal.exists() {
        return Ok(());
    }
    // The staged copy moves into the journal only after the swapped clinic was
    // verified. From then on finishing the restore is the only correct outcome.
    if journal.join("applied").is_dir() {
        move_with(fs, &journal, &root.join(format!("before-restore-{}", id()))).await?;
        return Ok(());
    }
    let reject = root.join(format!("rejected-{}", id()));
    fs.create_dir(&reject)?;
    for name in FILES {
        if journal.join(name).exists() {
            if root.join(name).exists() {
                move_with(fs, &root.join(name), &reject.join(name)).await?
            }
            move_with(fs, &journal.join(name), &root.join(name)).await?;
        } else if journal.join(format!("{name}.absent")).exists() && root.join(name).exists() {
            move_with(fs, &root.join(name), &reject.join(name)).await?;
        }
    }
    if root.join("pending-restore").exists() {
        move_with(fs, &root.join("pending-restore"), &reject.join("staged")).await?
    }
    move_with(fs, &journal, &reject.join("journal")).await?;
    Ok(())
}
pub async fn recover(ctx: &Config) -> Fallible<()> {
    recover_with(ctx, &OsJournal).await
}
/// Startup recovery: finishes or rolls back an interrupted swap, then applies a
/// pending restore. Safe to run again after an interruption at any step.
pub async fn recover_with(ctx: &Config, fs: &dyn JournalFs) -> Fallible<()> {
    let root = &ctx.root;
    rollback(root, fs).await?;
    let pending = root.join("pending-restore");
    if !pending.exists() {
        return Ok(());
    }
    let journal = root.join("restore-journal");
    fs.create_dir(&journal)?;
    let result: Fallible<()> = async {
        db::inspect(&pending.join("clinic.db"), &ctx.db_key).await?;
        for name in FILES {
            // SQLite can remove its sidecars during connection shutdown.
            // Determine absence from the move itself, avoiding an exists/rename race.
            match move_with(fs, &root.join(name), &journal.join(name)).await {
                Ok(()) => {}
                Err(e)
                    if e.kind() == io::ErrorKind::NotFound && !root.join(name).try_exists()? =>
                {
                    fs.mark(&journal.join(format!("{name}.absent")))?;
                }
                Err(e) => return Err(e.into()),
            }
        }
        for name in FILES {
            match move_with(fs, &pending.join(name), &root.join(name)).await {
                Ok(()) => {}
                Err(e)
                    if e.kind() == io::ErrorKind::NotFound
                        && matches!(name, "clinic.db-wal" | "clinic.db-shm")
                        && !pending.join(name).try_exists()? => {}
                Err(e) => return Err(e.into()),
            }
        }
        let pool = db::open(&root.join("clinic.db"), &ctx.db_key).await?;
        let verified = verify_manifest(&pool, root.join("media"), &ctx.db_key).await;
        // Release every handle before the journal moves on or rolls back.
        db::close(pool).await;
        verified?;
        move_with(fs, &pending, &journal.join("applied")).await?;
        move_with(fs, &journal, &root.join(format!("before-restore-{}", id()))).await?;
        Ok(())
    }
    .await;
    if result.is_err() {
        rollback(root, fs).await?
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::storage::LocalFsStorage;
    #[test]
    fn skipped_cloud_cleanup_is_noted_once_per_change() {
        let skipped = |unknown| r2::Pruned {
            removed: vec![],
            unknown,
        };
        let mut last = 0;
        let note = cloud_prune_note(&skipped(2), &mut last).unwrap();
        assert!(
            note.contains("2 cloud backups have no copy on this computer"),
            "{note}"
        );
        // The same state at the next hourly check adds no second line.
        assert_eq!(cloud_prune_note(&skipped(2), &mut last), None);
        assert!(cloud_prune_note(&skipped(1), &mut last)
            .unwrap()
            .contains("1 cloud backup has no copy"));
        // Back to normal: removals are noted, a quiet run is not.
        let removed = r2::Pruned {
            removed: vec!["a".repeat(64)],
            unknown: 0,
        };
        assert!(cloud_prune_note(&removed, &mut last)
            .unwrap()
            .contains("removed 1 unused attachment"));
        assert_eq!(cloud_prune_note(&skipped(0), &mut last), None);
        assert_eq!(last, 0);
    }
    #[tokio::test]
    async fn committed_restore_is_finalized_on_restart() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("restore-journal/applied")).unwrap();
        fs::write(root.join("restore-journal/clinic.db"), b"prior").unwrap();
        fs::write(root.join("clinic.db"), b"new").unwrap();
        rollback(root, &OsJournal).await.unwrap();
        rollback(root, &OsJournal).await.unwrap();
        assert_eq!(fs::read(root.join("clinic.db")).unwrap(), b"new");
        assert!(!root.join("restore-journal").exists());
    }
    /// Fails with a raw OS code until `busy_until`, then renames for real.
    struct Contended {
        code: i32,
        busy_until: Option<Instant>,
        attempts: std::sync::atomic::AtomicUsize,
    }
    impl JournalFs for Contended {
        fn rename<'a>(&'a self, from: &'a Path, to: &'a Path) -> Moving<'a> {
            self.attempts.fetch_add(1, Ordering::SeqCst);
            if self.busy_until.is_none_or(|t| Instant::now() < t) {
                let code = self.code;
                return Box::pin(async move { Err(io::Error::from_raw_os_error(code)) });
            }
            OsJournal.rename(from, to)
        }
        fn create_dir(&self, path: &Path) -> io::Result<()> {
            OsJournal.create_dir(path)
        }
        fn mark(&self, path: &Path) -> io::Result<()> {
            OsJournal.mark(path)
        }
        // The Windows classification, applied on every platform.
        fn transient(&self, error: &io::Error) -> bool {
            sharing_conflict(error.raw_os_error())
        }
    }
    fn contended(code: i32, busy: Option<Duration>) -> Contended {
        Contended {
            code,
            busy_until: busy.map(|d| Instant::now() + d),
            attempts: Default::default(),
        }
    }
    /// Counts ticks of an independent task on the same single-threaded runtime.
    fn ticker() -> (
        Arc<std::sync::atomic::AtomicUsize>,
        tokio::task::JoinHandle<()>,
    ) {
        let ticks = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = ticks.clone();
        let task = tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(5)).await;
                count.fetch_add(1, Ordering::SeqCst);
            }
        });
        (ticks, task)
    }
    #[test]
    fn sharing_conflicts_are_classified_only_on_windows() {
        for code in [5, 32, 33] {
            assert!(sharing_conflict(Some(code)));
            assert_eq!(
                OsJournal.transient(&io::Error::from_raw_os_error(code)),
                cfg!(windows)
            );
        }
        for code in [Some(2), Some(3), Some(13), Some(183), None] {
            assert!(!sharing_conflict(code));
        }
        assert!(!OsJournal.transient(&io::ErrorKind::PermissionDenied.into()));
    }
    #[tokio::test]
    async fn journal_move_waits_for_a_released_handle_without_blocking_the_runtime() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("clinic.db"), dir.path().join("moved.db"));
        fs::write(&from, b"synthetic").unwrap();
        let (ticks, task) = ticker();
        let fs = contended(32, Some(Duration::from_millis(250)));
        let start = Instant::now();
        move_with(&fs, &from, &to).await.unwrap();
        let elapsed = start.elapsed();
        task.abort();
        assert!(elapsed >= Duration::from_millis(250) && elapsed < MOVE_RETRY);
        assert!(fs.attempts.load(Ordering::SeqCst) > 2);
        // A blocking sleep on this single-threaded runtime would starve the ticker.
        assert!(ticks.load(Ordering::SeqCst) >= 10);
        assert_eq!(fs::read(&to).unwrap(), b"synthetic");
        assert!(!from.exists());
    }
    #[tokio::test]
    async fn journal_move_gives_up_after_the_original_bound() {
        let dir = tempfile::tempdir().unwrap();
        let from = dir.path().join("media");
        fs::create_dir(&from).unwrap();
        for code in [32, 5] {
            let (ticks, task) = ticker();
            let fs = contended(code, None);
            let start = Instant::now();
            let err = move_with(&fs, &from, &dir.path().join("moved"))
                .await
                .unwrap_err();
            let elapsed = start.elapsed();
            task.abort();
            assert_eq!(err.raw_os_error(), Some(code));
            assert!(elapsed >= MOVE_RETRY && elapsed < MOVE_RETRY + Duration::from_millis(500));
            let attempts = fs.attempts.load(Ordering::SeqCst);
            assert!(attempts > 50 && attempts <= 102, "{attempts}");
            assert!(ticks.load(Ordering::SeqCst) >= 100);
        }
        assert!(from.is_dir());
    }
    #[tokio::test]
    async fn journal_move_does_not_retry_other_errors() {
        let dir = tempfile::tempdir().unwrap();
        for code in [2, 13, 28] {
            let fs = contended(code, None);
            let start = Instant::now();
            let err = move_with(&fs, &dir.path().join("a"), &dir.path().join("b"))
                .await
                .unwrap_err();
            assert_eq!(err.raw_os_error(), Some(code));
            assert_eq!(fs.attempts.load(Ordering::SeqCst), 1);
            assert!(start.elapsed() < Duration::from_millis(100));
        }
        let missing = move_with(&OsJournal, &dir.path().join("a"), &dir.path().join("b"))
            .await
            .unwrap_err();
        assert_eq!(missing.kind(), io::ErrorKind::NotFound);
    }
    /// A change to clinic records after the last daily, as an audited edit would leave.
    async fn touch(app: &App) {
        let mut tx = app.db.begin().await.unwrap();
        audit::log(
            &mut tx,
            crate::core::SYSTEM_ACTOR,
            "registration",
            &id(),
            "UPDATE",
            Some("synthetic edit"),
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();
    }
    pub(super) async fn bare_app(root: &Path, settings: Settings) -> (App, Config) {
        let db_key = hex::encode(rand::random::<[u8; 32]>());
        let pool = db::open(&root.join("clinic.db"), &db_key).await.unwrap();
        let a = id();
        sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,?2,?2,?1,'demo','disabled','super_admin',1)").bind(&a).bind(now()).execute(&pool).await.unwrap();
        let mut app = App::new(
            pool,
            LocalFsStorage::new(root.join("media"), &db_key).unwrap(),
        );
        let config = Config {
            root: root.to_owned(),
            db_key,
            recovery: rand::random(),
        };
        app.backup = Arc::new(Runtime::configured(config.clone(), settings, None));
        (app, config)
    }
    #[tokio::test]
    async fn marker_failure_does_not_clear_attachment_warning() {
        let dir = tempfile::tempdir().unwrap();
        let (app, _) = bare_app(dir.path(), Settings::default()).await;
        let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE role='super_admin'")
            .fetch_one(&app.db)
            .await
            .unwrap();
        let job = enqueue(&app, &actor, "local", "daily", None).await.unwrap();
        record_missing(&app, &job, &[id()]).await.unwrap();
        db::mark_check_due(&app.db, dir.path()).await.unwrap();
        assert_eq!(status(&app).await.unwrap().media_problems, 1);
        record_missing(&app, &job, &[]).await.unwrap();
        assert_eq!(status(&app).await.unwrap().media_problems, 0);
        db::close(app.db).await;
    }

    #[tokio::test]
    async fn failed_cloud_copies_stay_queued_without_secrets_in_diagnostics() {
        use r2::fake::{reply, Fake};
        let dir = tempfile::tempdir().unwrap();
        let remote = r2::Remote {
            account: "0123456789abcdef0123456789abcdef".into(),
            bucket: "clinic-backups".into(),
            access: "synthetic-access-id".into(),
            secret: "synthetic-secret-value".into(),
        };
        let settings = Settings {
            remote: Some(remote.clone()),
            ..Default::default()
        };
        let (mut app, _) = bare_app(dir.path(), settings).await;
        let fake = Fake::new();
        Arc::get_mut(&mut app.backup).unwrap().cloud = r2::Link(fake.clone());
        daily(&app, false).await.unwrap();
        let denied: r2::fake::Rule = Box::new(|req, _| {
            (req.method() == reqwest::Method::GET).then(|| reply(403, None, b"denied"))
        });
        fake.rule(denied);
        for attempt in 1..=2 {
            transfer(&app).await.unwrap();
            let jobs = list(&app, None).await.unwrap();
            let job = jobs.iter().find(|j| j.target == "cloud").unwrap();
            assert_eq!((job.status.as_str(), job.retries), ("queued", attempt));
            assert_eq!(
                job.error_code.as_deref(),
                Some("CHECK_DESTINATION_OR_ARCHIVE")
            );
            assert_eq!(status(&app).await.unwrap().pending, 1);
            assert_eq!(fake.count("PUT"), 0);
            sqlx::query("UPDATE backup_logs SET next_attempt=NULL")
                .execute(&app.db)
                .await
                .unwrap();
        }
        // A job waiting for its backoff is not retried early.
        sqlx::query(
            "UPDATE backup_logs SET next_attempt='2999-01-01T00:00:00Z' WHERE target='cloud'",
        )
        .execute(&app.db)
        .await
        .unwrap();
        let before = fake.store.log.lock().unwrap().len();
        transfer(&app).await.unwrap();
        assert_eq!(fake.store.log.lock().unwrap().len(), before);
        // Nothing the user or support can read carries the credentials or a signed URL.
        let rows: Vec<(String,)> = sqlx::query_as(
            "SELECT coalesce(reason,'')||' '||coalesce(changes_json,'')||' '||record_id FROM audit_logs UNION ALL
             SELECT coalesce(error_code,'')||' '||coalesce(manifest_key,'') FROM backup_logs",
        )
        .fetch_all(&app.db)
        .await
        .unwrap();
        let visible = format!(
            "{rows:?} {} {}",
            serde_json::to_string(&list(&app, None).await.unwrap()).unwrap(),
            serde_json::to_string(&status(&app).await.unwrap()).unwrap()
        );
        for secret in [
            remote.secret.as_str(),
            &remote.access,
            &remote.account,
            "Signature",
            "https",
        ] {
            assert!(!visible.contains(secret), "{secret}");
        }
        fake.clear();
        sqlx::query("UPDATE backup_logs SET next_attempt=NULL")
            .execute(&app.db)
            .await
            .unwrap();
        transfer(&app).await.unwrap();
        let s = status(&app).await.unwrap();
        assert_eq!((s.pending, s.cloud_color.as_str()), (0, "green"));
    }
    /// Delays every request, standing for a slow or stalled connection.
    struct Slow(Arc<r2::fake::Fake>, Duration);
    impl r2::Transport for Slow {
        fn send(
            &self,
            request: reqwest::Request,
        ) -> std::pin::Pin<
            Box<dyn std::future::Future<Output = archive::Fallible<reqwest::Response>> + Send + '_>,
        > {
            Box::pin(async move {
                tokio::time::sleep(self.1).await;
                self.0.send(request).await
            })
        }
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn closing_backup_does_not_wait_for_a_slow_cloud_copy() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings {
            remote: Some(r2::Remote {
                account: "0123456789abcdef0123456789abcdef".into(),
                bucket: "clinic-backups".into(),
                access: "synthetic-access-id".into(),
                secret: "synthetic-secret-value".into(),
            }),
            ..Default::default()
        };
        let (mut app, _) = bare_app(dir.path(), settings).await;
        let fake = r2::fake::Fake::new();
        Arc::get_mut(&mut app.backup).unwrap().cloud =
            r2::Link(Arc::new(Slow(fake.clone(), Duration::from_millis(1500))));
        daily(&app, false).await.unwrap();
        let copying = tokio::spawn({
            let app = app.clone();
            async move { transfer(&app).await }
        });
        let start = Instant::now();
        while !list(&app, None)
            .await
            .unwrap()
            .iter()
            .any(|j| j.target == "cloud" && j.status == "running")
        {
            assert!(start.elapsed() < Duration::from_secs(5));
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        // The closing snapshot is written and verified while the copy is still in flight.
        touch(&app).await;
        daily(&app, true).await.unwrap();
        assert!(!copying.is_finished());
        let verified = |op: &'static str| {
            let db = app.db.clone();
            async move {
                sqlx::query_scalar::<_, i64>(
                    "SELECT count(*) FROM backup_logs WHERE operation=? AND target='local' AND status='verified'",
                )
                .bind(op)
                .fetch_one(&db)
                .await
                .unwrap()
            }
        };
        assert_eq!(verified("daily").await, 2);
        copying.await.unwrap().unwrap();
        let cloud: Vec<(String, bool)> = sqlx::query_as(
            "SELECT status,deleted_at IS NOT NULL FROM backup_logs WHERE target='cloud' ORDER BY created_at",
        )
        .fetch_all(&app.db)
        .await
        .unwrap();
        // The first copy finished; the closing snapshot's copy waits for the next run. Retention
        // keeps one daily per date, so the first copy was then removed from the cloud again.
        assert_eq!(
            cloud,
            vec![
                ("verified".to_string(), true),
                ("queued".to_string(), false)
            ]
        );
        assert_eq!(fake.count("PUT"), 1);
    }
    #[test]
    fn saved_settings_never_reset_silently() {
        assert!(Settings::from_saved(None).unwrap().remote.is_none());
        let ok = Settings::from_saved(Some(
            r#"{"local":null,"sync":"/backups/sync","remote":null}"#,
        ))
        .unwrap();
        assert_eq!(ok.sync.as_deref(), Some(Path::new("/backups/sync")));
        for raw in [
            "",
            "{",
            "null",
            "[]",
            r#"{"remote":{"account":"x"}}"#,
            r#"{"local":7}"#,
        ] {
            assert!(Settings::from_saved(Some(raw)).is_err(), "{raw}");
        }
    }
    #[tokio::test]
    async fn safety_snapshots_neither_satisfy_the_daily_nor_leave_the_machine() {
        let dir = tempfile::tempdir().unwrap();
        let sync = dir.path().join("sync");
        let settings = Settings {
            sync: Some(sync.clone()),
            ..Default::default()
        };
        let (app, _) = bare_app(dir.path(), settings).await;
        let actor: String = sqlx::query_scalar("SELECT id FROM users LIMIT 1")
            .fetch_one(&app.db)
            .await
            .unwrap();
        safety(&app, &actor).await.unwrap();
        // The safety copy is local only and the day's daily still runs.
        assert_eq!(status(&app).await.unwrap().pending, 0);
        daily(&app, false).await.unwrap();
        daily(&app, false).await.unwrap();
        let count = |op: &'static str| {
            let db = app.db.clone();
            async move {
                sqlx::query_scalar::<_, i64>(
                    "SELECT count(*) FROM backup_logs WHERE operation=? AND target='local' AND status='verified'",
                )
                .bind(op)
                .fetch_one(&db)
                .await
                .unwrap()
            }
        };
        assert_eq!((count("safety").await, count("daily").await), (1, 1));
        assert_eq!(status(&app).await.unwrap().pending, 1);
        // Retention only considers dailies, so the safety archive stays.
        transfer(&app).await.unwrap();
        let names: Vec<String> = fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert!(names.iter().any(|n| n.starts_with("safety-")));
        assert!(!fs::read_dir(&sync)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().starts_with("safety-")));
    }
    #[tokio::test]
    async fn m7_ages_offline_resume_and_sync() {
        for (n, c) in [(2, "green"), (3, "amber"), (6, "amber"), (7, "red")] {
            assert_eq!(
                color(Some(
                    &(chrono::Utc::now() - chrono::Duration::days(n)).to_rfc3339()
                )),
                c
            )
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_owned();
        let db_key = hex::encode(rand::random::<[u8; 32]>());
        let pool = db::open(&root.join("clinic.db"), &db_key).await.unwrap();
        let a = id();
        sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,?2,?2,?1,'demo','disabled','super_admin',1)").bind(&a).bind(now()).execute(&pool).await.unwrap();
        let mut app = App::new(
            pool,
            LocalFsStorage::new(root.join("media"), &db_key).unwrap(),
        );
        let dest = root.join("sync");
        fs::write(&dest, b"unavailable").unwrap();
        let settings = Settings {
            sync: Some(dest.clone()),
            ..Default::default()
        };
        let config = Config {
            root: root.clone(),
            db_key,
            recovery: rand::random(),
        };
        app.backup = Arc::new(Runtime::configured(config.clone(), settings, None));
        daily(&app, false).await.unwrap();
        transfer(&app).await.unwrap();
        assert_eq!(status(&app).await.unwrap().pending, 1);
        assert_eq!(list(&app, None).await.unwrap()[0].retries, 1);
        // Several shutdown snapshots on the same date during a sustained outage.
        // Shutdown skips retention so closing never waits on network or disk pruning;
        // the next transfer pass supersedes the older queued copies before retrying.
        for _ in 0..3 {
            touch(&app).await;
            daily(&app, true).await.unwrap();
        }
        transfer(&app).await.unwrap();
        assert_eq!(status(&app).await.unwrap().pending, 1);
        let retired: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM backup_logs WHERE error_code='SUPERSEDED_BY_RETENTION'",
        )
        .fetch_one(&app.db)
        .await
        .unwrap();
        assert_eq!(retired, 3);
        journal_move(&dest, root.join("offline")).await.unwrap();
        sqlx::query("UPDATE backup_logs SET next_attempt=NULL")
            .execute(&app.db)
            .await
            .unwrap();
        transfer(&app).await.unwrap();
        let status = status(&app).await.unwrap();
        assert_eq!(status.pending, 0);
        assert_eq!(status.cloud_color, "green");
        let checked = app.backup.retention_checked.lock().unwrap().unwrap();
        transfer(&app).await.unwrap();
        assert_eq!(*app.backup.retention_checked.lock().unwrap(), Some(checked));
        let network = app.backup.network.lock().await;
        touch(&app).await;
        daily(&app, true).await.unwrap();
        assert!(app.backup.retention_checked.lock().unwrap().is_none());
        drop(network);
        transfer(&app).await.unwrap();
        assert!(app.backup.retention_checked.lock().unwrap().is_some());
        let p = fs::read_dir(&dest)
            .unwrap()
            .map(|x| x.unwrap().path())
            .find(|p| p.is_file())
            .unwrap();
        archive::stage(p, config.recovery, &config).await.unwrap();
    }
    async fn admin(app: &App) -> String {
        sqlx::query_scalar("SELECT id FROM users WHERE username='demo'")
            .fetch_one(&app.db)
            .await
            .unwrap()
    }
    async fn verified_dailies(app: &App) -> i64 {
        sqlx::query_scalar(
            "SELECT count(*) FROM backup_logs WHERE operation='daily' AND target='local' AND status='verified'",
        )
        .fetch_one(&app.db)
        .await
        .unwrap()
    }
    #[tokio::test]
    async fn closing_skips_the_backup_only_when_nothing_changed_since_the_daily() {
        let dir = tempfile::tempdir().unwrap();
        let (app, _) = bare_app(dir.path(), Settings::default()).await;
        // No daily yet: closing always writes one.
        assert!(!unchanged_since_daily(&app).await.unwrap());
        daily(&app, true).await.unwrap();
        assert_eq!(verified_dailies(&app).await, 1);
        // The daily's own job rows, a sign-in and retention bookkeeping are not changes.
        let mut tx = app.db.begin().await.unwrap();
        audit::log(&mut tx, &admin(&app).await, "auth", &id(), "CREATE", None)
            .await
            .unwrap();
        tx.commit().await.unwrap();
        assert!(unchanged_since_daily(&app).await.unwrap());
        daily(&app, true).await.unwrap();
        daily(&app, true).await.unwrap();
        assert_eq!(verified_dailies(&app).await, 1);
        // An edit after the daily started makes the next close back up again.
        touch(&app).await;
        assert!(!unchanged_since_daily(&app).await.unwrap());
        daily(&app, true).await.unwrap();
        assert_eq!(verified_dailies(&app).await, 2);
        daily(&app, true).await.unwrap();
        assert_eq!(verified_dailies(&app).await, 2);
        // A failed newer daily does not count; the newest verified one decides.
        sqlx::query("INSERT INTO backup_logs(id,created_at,updated_at,created_by,target,operation,status,retries) VALUES(?1,?2,?2,?3,'local','daily','failed',0)")
            .bind(id()).bind(now()).bind(admin(&app).await).execute(&app.db).await.unwrap();
        assert!(unchanged_since_daily(&app).await.unwrap());
    }
    #[tokio::test]
    async fn a_queued_copy_with_a_bad_name_fails_alone_and_the_queue_moves_on() {
        let dir = tempfile::tempdir().unwrap();
        let sync = dir.path().join("sync");
        let settings = Settings {
            sync: Some(sync.clone()),
            ..Default::default()
        };
        let (app, _) = bare_app(dir.path(), settings).await;
        let a = admin(&app).await;
        // Queued first, so it is reached before the healthy copy.
        let bad = enqueue(&app, &a, "sync_folder", "daily", Some("../escape.thalas"))
            .await
            .unwrap();
        daily(&app, false).await.unwrap();
        transfer(&app).await.unwrap();
        let jobs = list(&app, None).await.unwrap();
        let rejected = jobs.iter().find(|j| j.id == bad.id).unwrap();
        assert_eq!(
            (rejected.status.as_str(), rejected.error_code.as_deref()),
            ("failed", Some("INVALID_NAME"))
        );
        let copied = jobs
            .iter()
            .filter(|j| j.target == "sync_folder" && j.id != bad.id)
            .collect::<Vec<_>>();
        assert_eq!(copied.len(), 1);
        assert_eq!(copied[0].status, "verified");
        let audited: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM audit_logs WHERE record_id=? AND reason LIKE 'Copy refused%'",
        )
        .bind(&bad.id)
        .fetch_one(&app.db)
        .await
        .unwrap();
        assert_eq!(audited, 1);
        assert!(!dir.path().join("escape.thalas").exists());
        for name in [
            "../x.thalas",
            "a/b.thalas",
            "c:x.thalas",
            ".thalas",
            ".hidden.thalas",
            "x.db",
        ] {
            assert!(!valid_archive_name(name), "{name}");
        }
        assert!(valid_archive_name("daily-20260101T000000-x.thalas"));
    }
    fn backdate(path: &Path) {
        let old = std::time::SystemTime::now() - Duration::from_secs(2 * 3600);
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(old)
            .unwrap();
    }
    #[tokio::test]
    async fn retention_removes_expired_copies_everywhere_and_unused_objects_only() {
        use r2::fake::{reply, Fake};
        let dir = tempfile::tempdir().unwrap();
        let sync = dir.path().join("sync");
        let remote = r2::Remote {
            account: "0123456789abcdef0123456789abcdef".into(),
            bucket: "clinic-backups".into(),
            access: "synthetic-access-id".into(),
            secret: "synthetic-secret-value".into(),
        };
        let settings = Settings {
            sync: Some(sync.clone()),
            remote: Some(remote.clone()),
            ..Default::default()
        };
        let (mut app, config) = bare_app(dir.path(), settings).await;
        let fake = Fake::new();
        Arc::get_mut(&mut app.backup).unwrap().cloud = r2::Link(fake.clone());
        let a = admin(&app).await;
        let folder = app.backup.folder().unwrap();
        fs::create_dir_all(&folder).unwrap();
        let key = config.recovery;
        // Two dailies on one date: the older one expires. Object "only" is named by it alone.
        let old = "daily-20250101T000000000000-a.thalas";
        let new = "daily-20250101T000000000001-b.thalas";
        archive::transfer_fixture(&folder.join(old), &key, &[b"only", b"shared"]);
        archive::transfer_fixture(&folder.join(new), &key, &[b"shared"]);
        for (name, target) in [(old, "cloud"), (old, "sync_folder")] {
            let job = enqueue(&app, &a, target, "daily", Some(name))
                .await
                .unwrap();
            sqlx::query("UPDATE backup_logs SET status='verified' WHERE id=?")
                .bind(&job.id)
                .execute(&app.db)
                .await
                .unwrap();
        }
        r2::sync(&folder.join(old), &key, &sync).unwrap();
        r2::sync(&folder.join(new), &key, &sync).unwrap();
        remote
            .upload(&folder.join(old), &key, &Default::default(), &*fake)
            .await
            .unwrap();
        let objects = |d: &Path| {
            let mut v: Vec<String> = fs::read_dir(d.join("objects"))
                .unwrap()
                .flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect();
            v.sort();
            v
        };
        for d in [&folder, &sync] {
            for o in objects(d) {
                backdate(&d.join("objects").join(o));
            }
        }
        assert_eq!(objects(&folder).len(), 2);
        // The cloud refuses the removal: nothing is removed locally yet.
        let refuse: r2::fake::Rule = Box::new(|req, _| {
            (req.method() == reqwest::Method::DELETE).then(|| reply(500, None, b"busy"))
        });
        fake.rule(refuse);
        rotate_daily(&app, folder.clone(), key, &a, None)
            .await
            .unwrap();
        assert!(folder.join(old).exists());
        assert!(fake
            .store
            .objects
            .lock()
            .unwrap()
            .contains_key(&format!("/clinic-backups/thalas/{old}")));
        // The sync copy went; its job leaves the list and is not removed again.
        assert!(!sync.join(old).exists());
        assert_eq!(objects(&folder).len(), 2);
        fake.clear();
        rotate_daily(&app, folder.clone(), key, &a, None)
            .await
            .unwrap();
        assert!(!folder.join(old).exists() && folder.join(new).exists());
        assert!(!fake
            .store
            .objects
            .lock()
            .unwrap()
            .contains_key(&format!("/clinic-backups/thalas/{old}")));
        assert!(sync.join(new).exists());
        // Only the object the remaining archive still names is kept, here and in the sync folder.
        assert_eq!(
            objects(&folder),
            archive::dependencies(&folder.join(new), &key)
                .unwrap()
                .iter()
                .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
        );
        assert_eq!(objects(&sync), objects(&folder));
        // The cloud keeps no attachment object once no archive there names it.
        assert!(!fake
            .store
            .objects
            .lock()
            .unwrap()
            .keys()
            .any(|k| k.contains("/thalas/objects/")));
        let copies: Vec<String> = sqlx::query_scalar(
            "SELECT target FROM backup_logs WHERE manifest_key=? AND deleted_at IS NOT NULL ORDER BY target",
        )
        .bind(old)
        .fetch_all(&app.db)
        .await
        .unwrap();
        assert_eq!(copies, vec!["cloud".to_string(), "sync_folder".to_string()]);
        let reasons: Vec<String> = sqlx::query_scalar(
            "SELECT reason FROM audit_logs WHERE reason LIKE 'Expired daily removed%' OR reason LIKE 'Backup retention%' ORDER BY reason",
        )
        .fetch_all(&app.db)
        .await
        .unwrap();
        assert_eq!(reasons.len(), 5, "{reasons:?}");
        assert!(reasons.iter().any(|r| r.ends_with("from the cloud copy")));
        // A new object (an archive may still be in the making) and a damaged archive stop pruning.
        archive::transfer_fixture(
            &folder.join("daily-20250102T000000000000-c.thalas"),
            &key,
            &[b"fresh"],
        );
        fs::remove_file(folder.join("daily-20250102T000000000000-c.thalas")).unwrap();
        assert!(
            archive::prune_objects(&folder, &key, std::time::SystemTime::now())
                .unwrap()
                .is_empty()
        );
        fs::write(
            folder.join("daily-20250103T000000000000-d.thalas"),
            b"damaged",
        )
        .unwrap();
        for o in objects(&folder) {
            backdate(&folder.join("objects").join(o));
        }
        assert!(
            archive::prune_objects(&folder, &key, std::time::SystemTime::now())
                .unwrap()
                .is_empty()
        );
        assert_eq!(objects(&folder).len(), 2);
    }
    #[tokio::test]
    async fn identical_attachments_are_read_once_per_archive() {
        use crate::core::storage::StorageService;
        let dir = tempfile::tempdir().unwrap();
        let (app, config) = bare_app(dir.path(), Settings::default()).await;
        let a = admin(&app).await;
        let owner = uuid::Uuid::parse_str(&a).unwrap();
        let staff = id();
        sqlx::query("INSERT INTO staff(id,created_at,updated_at,created_by,staff_code,name,cnic,phone,address,designation,joined_on,status,base_paisa) VALUES(?1,'t','t',?2,'STF-0001','Synthetic','00000-0000000-0','0300','Synthetic','Nurse','2026-01-01','active',0)").bind(&staff).bind(&a).execute(&app.db).await.unwrap();
        let store =
            crate::core::storage::LocalFsStorage::new(dir.path().join("media"), &config.db_key)
                .unwrap();
        let mut ids = vec![];
        for _ in 0..2 {
            let o = store.stage(owner, "application/pdf", b"%PDF-same").unwrap();
            store.commit(owner, &o).unwrap();
            sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,staff_id) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,'identity',?8)")
                .bind(o.id.to_string()).bind(now()).bind(&a).bind(format!("{owner}/{}.media", o.id)).bind(&o.sha256).bind(&o.mime).bind(o.bytes as i64).bind(&staff)
                .execute(&app.db).await.unwrap();
            ids.push(o.id);
        }
        // The second file is gone, but its content was already read and verified for the first.
        ids.sort();
        fs::remove_file(
            dir.path()
                .join("media")
                .join(owner.to_string())
                .join(format!("{}.media", ids[1])),
        )
        .unwrap();
        daily(&app, false).await.unwrap();
        assert_eq!(verified_dailies(&app).await, 1);
        let archive = fs::read_dir(app.backup.folder().unwrap())
            .unwrap()
            .flatten()
            .find(|e| e.file_name().to_string_lossy().ends_with(".thalas"))
            .unwrap()
            .path();
        assert_eq!(
            archive::dependencies(&archive, &config.recovery)
                .unwrap()
                .len(),
            1
        );
        // Restoring brings both records back from the one object.
        let staged = archive::stage(archive, config.recovery, &config)
            .await
            .unwrap();
        assert_eq!(
            fs::read_dir(staged.path().join("media").join(owner.to_string()))
                .unwrap()
                .count(),
            2
        );
    }
    #[tokio::test]
    async fn a_missing_attachment_is_reported_and_everything_else_is_still_backed_up() {
        use crate::core::storage::StorageService;
        let dir = tempfile::tempdir().unwrap();
        let (app, config) = bare_app(dir.path(), Settings::default()).await;
        let a = admin(&app).await;
        let owner = uuid::Uuid::parse_str(&a).unwrap();
        let staff = id();
        sqlx::query("INSERT INTO staff(id,created_at,updated_at,created_by,staff_code,name,cnic,phone,address,designation,joined_on,status,base_paisa) VALUES(?1,'t','t',?2,'STF-0001','Synthetic','00000-0000000-0','0300','Synthetic','Nurse','2026-01-01','active',0)").bind(&staff).bind(&a).execute(&app.db).await.unwrap();
        let store =
            crate::core::storage::LocalFsStorage::new(dir.path().join("media"), &config.db_key)
                .unwrap();
        let mut ids = vec![];
        for body in [&b"%PDF-kept"[..], b"%PDF-lost"] {
            let o = store.stage(owner, "application/pdf", body).unwrap();
            store.commit(owner, &o).unwrap();
            sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,staff_id) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,'identity',?8)")
                .bind(o.id.to_string()).bind(now()).bind(&a).bind(format!("{owner}/{}.media", o.id)).bind(&o.sha256).bind(&o.mime).bind(o.bytes as i64).bind(&staff)
                .execute(&app.db).await.unwrap();
            ids.push(o.id.to_string());
        }
        let lost = dir
            .path()
            .join("media")
            .join(owner.to_string())
            .join(format!("{}.media", ids[1]));
        let saved = fs::read(&lost).unwrap();
        fs::remove_file(&lost).unwrap();
        assert_eq!(status(&app).await.unwrap().media_problems, 0);
        // The daily still succeeds and is verified; the lost file is reported, not fatal.
        daily(&app, false).await.unwrap();
        assert_eq!(verified_dailies(&app).await, 1);
        let st = status(&app).await.unwrap();
        assert_eq!(st.media_problems, 1);
        assert!(st.media_checked_at.is_some());
        let (reason, changes): (String, String) = sqlx::query_as(
            "SELECT reason,changes_json FROM audit_logs WHERE record_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1",
        )
        .bind(db::MEDIA_CHECK_RECORD)
        .fetch_one(&app.db)
        .await
        .unwrap();
        assert!(reason.contains("1 attachments are missing"), "{reason}");
        assert!(changes.contains(&ids[1]) && !changes.contains(&ids[0]));
        // A record of a missing attachment is not a change to clinic records.
        assert!(unchanged_since_daily(&app).await.unwrap());
        let archive = fs::read_dir(app.backup.folder().unwrap())
            .unwrap()
            .flatten()
            .find(|e| e.file_name().to_string_lossy().ends_with(".thalas"))
            .unwrap()
            .path();
        assert_eq!(
            archive::dependencies(&archive, &config.recovery)
                .unwrap()
                .len(),
            1
        );
        // The archive restores: both records come back, the kept file with them.
        let staged = archive::stage(archive, config.recovery, &config)
            .await
            .unwrap();
        let files: Vec<String> = fs::read_dir(staged.path().join("media").join(owner.to_string()))
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files, vec![format!("{}.media", ids[0])]);
        let rows = db::inspect(&staged.path().join("clinic.db"), &config.db_key)
            .await
            .unwrap();
        assert_eq!(rows.len(), 2);
        let safety = enqueue(&app, &a, "local", "safety", None).await.unwrap();
        assert!(
            !snapshot(&app, &safety, app.backup.folder().unwrap(), "local", false)
                .await
                .unwrap()
        );
        // Once the file is back, the next backup holds both and clears the warning.
        fs::write(&lost, saved).unwrap();
        let job = enqueue(&app, &a, "local", "manual", None).await.unwrap();
        snapshot(&app, &job, app.backup.folder().unwrap(), "local", false)
            .await
            .unwrap();
        assert_eq!(status(&app).await.unwrap().media_problems, 0);
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn undeletable_expired_daily_does_not_block_queued_copies() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let sync = dir.path().join("sync");
        fs::create_dir_all(&sync).unwrap();
        let settings = Settings {
            sync: Some(sync.clone()),
            ..Default::default()
        };
        let (app, config) = bare_app(dir.path(), settings).await;
        let a = admin(&app).await;
        let folder = app.backup.folder().unwrap();
        fs::create_dir_all(&folder).unwrap();
        let key = config.recovery;
        let old = "daily-20250101T000000000000-a.thalas";
        let newer = "daily-20250101T000000000001-b.thalas";
        archive::transfer_fixture(&folder.join(old), &key, &[b"only"]);
        archive::transfer_fixture(&folder.join(newer), &key, &[b"kept"]);
        let job = enqueue(&app, &a, "sync_folder", "daily", Some(newer))
            .await
            .unwrap();
        let cleanups = || async {
            sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM audit_logs WHERE reason='Daily retention cleanup requested'",
            )
            .fetch_one(&app.db)
            .await
            .unwrap()
        };
        // The expired archive cannot be deleted (on Windows: antivirus or a sync client holding it).
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
        let first = transfer(&app).await;
        *app.backup.retention_checked.lock().unwrap() = None;
        let second = transfer(&app).await;
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(first.is_ok() && second.is_ok());
        let status: String = sqlx::query_scalar("SELECT status FROM backup_logs WHERE id=?")
            .bind(&job.id)
            .fetch_one(&app.db)
            .await
            .unwrap();
        assert_eq!(status, "verified");
        assert!(sync.join(newer).exists());
        assert!(folder.join(old).exists());
        // Skipped files write nothing, so a retry every 30 seconds adds no audit rows.
        assert_eq!(cleanups().await, 0);
        assert!(app.backup.retention_checked.lock().unwrap().is_some());
        // Once the file can be removed, the next check removes it and records it once.
        *app.backup.retention_checked.lock().unwrap() = None;
        transfer(&app).await.unwrap();
        assert!(!folder.join(old).exists());
        assert_eq!(cleanups().await, 1);
    }
    #[tokio::test]
    async fn close_time_daily_waits_a_bounded_time_for_a_busy_backup_task() {
        let dir = tempfile::tempdir().unwrap();
        let (app, _config) = bare_app(dir.path(), Settings::default()).await;
        let a = admin(&app).await;
        fs::create_dir_all(app.backup.folder().unwrap()).unwrap();
        let mut tx = app.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
        audit::log(&mut tx, &a, "registration", &id(), "CREATE", Some("edit"))
            .await
            .unwrap();
        tx.commit().await.unwrap();
        // Another task (retention waiting on the cloud) holds the backup lock.
        let busy = app.backup.serial.lock().await;
        let started = Instant::now();
        daily_within(&app, true, std::time::Duration::from_millis(200))
            .await
            .unwrap();
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
        drop(busy);
        assert_eq!(verified_dailies(&app).await, 0);
        let skipped: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM audit_logs WHERE reason LIKE 'Close-time backup skipped%'",
        )
        .fetch_one(&app.db)
        .await
        .unwrap();
        assert_eq!(skipped, 1);
        // The skip note is not a clinic change; with the lock free the close-time daily runs.
        daily_within(&app, true, std::time::Duration::from_millis(200))
            .await
            .unwrap();
        assert_eq!(verified_dailies(&app).await, 1);
        assert!(unchanged_since_daily(&app).await.unwrap());
    }
    #[tokio::test]
    async fn resume_leaves_jobs_this_run_started() {
        let dir = tempfile::tempdir().unwrap();
        let (app, _config) = bare_app(dir.path(), Settings::default()).await;
        let a = admin(&app).await;
        // Left running by a crash in an earlier run.
        let stale = enqueue(&app, &a, "local", "manual", None).await.unwrap();
        sqlx::query("UPDATE backup_logs SET status='running',created_at='2020-01-01T00:00:00.000000Z' WHERE id=?")
            .bind(&stale.id)
            .execute(&app.db)
            .await
            .unwrap();
        // Started by an administrator in this run before resume got to run.
        let live = enqueue(&app, &a, "local", "manual", None).await.unwrap();
        sqlx::query("UPDATE backup_logs SET status='running' WHERE id=?")
            .bind(&live.id)
            .execute(&app.db)
            .await
            .unwrap();
        resume(&app).await.unwrap();
        let status = |job: String| {
            let db = app.db.clone();
            async move {
                sqlx::query_scalar::<_, String>("SELECT status FROM backup_logs WHERE id=?")
                    .bind(job)
                    .fetch_one(&db)
                    .await
                    .unwrap()
            }
        };
        assert_eq!(status(stale.id).await, "failed");
        assert_eq!(status(live.id).await, "running");
    }
    #[tokio::test]
    async fn close_time_daily_makes_no_network_call() {
        use r2::fake::Fake;
        let dir = tempfile::tempdir().unwrap();
        let remote = r2::Remote {
            account: "0123456789abcdef0123456789abcdef".into(),
            bucket: "clinic-backups".into(),
            access: "synthetic-access-id".into(),
            secret: "synthetic-secret-value".into(),
        };
        let settings = Settings {
            remote: Some(remote.clone()),
            ..Default::default()
        };
        let (mut app, config) = bare_app(dir.path(), settings).await;
        let fake = Fake::new();
        Arc::get_mut(&mut app.backup).unwrap().cloud = r2::Link(fake.clone());
        let a = admin(&app).await;
        let folder = app.backup.folder().unwrap();
        fs::create_dir_all(&folder).unwrap();
        let key = config.recovery;
        // Two older dailies on one day so retention has an expired cloud copy ready to remove.
        let old = "daily-20250101T000000000000-a.thalas";
        let newer = "daily-20250101T000000000001-b.thalas";
        archive::transfer_fixture(&folder.join(old), &key, &[b"only"]);
        archive::transfer_fixture(&folder.join(newer), &key, &[b"kept"]);
        let cloud_job = enqueue(&app, &a, "cloud", "daily", Some(old))
            .await
            .unwrap();
        sqlx::query("UPDATE backup_logs SET status='verified' WHERE id=?")
            .bind(&cloud_job.id)
            .execute(&app.db)
            .await
            .unwrap();
        remote
            .upload(&folder.join(old), &key, &Default::default(), &*fake)
            .await
            .unwrap();
        fake.clear();
        // Record a clinic change so the close-time daily writes a new snapshot.
        let mut tx = app.db.begin_with("BEGIN IMMEDIATE").await.unwrap();
        audit::log(&mut tx, &a, "registration", &id(), "CREATE", Some("edit"))
            .await
            .unwrap();
        tx.commit().await.unwrap();
        // Close-time daily must write locally and queue cloud copy without touching the network.
        daily(&app, true).await.unwrap();
        assert_eq!(verified_dailies(&app).await, 1);
        assert!(
            fake.store.log.lock().unwrap().is_empty(),
            "close-time daily contacted cloud: {:?}",
            fake.store.log.lock().unwrap()
        );
        assert!(folder.join(old).exists());
        // The background transfer task handles both upload and cloud retention on next run.
        transfer(&app).await.unwrap();
        assert!(!folder.join(old).exists());
        assert!(!fake
            .store
            .objects
            .lock()
            .unwrap()
            .contains_key(&format!("/clinic-backups/thalas/{old}")));
    }
    #[tokio::test]
    async fn archives_carry_their_edition_and_another_edition_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let (app, config) = bare_app(dir.path(), Settings::default()).await;
        daily(&app, false).await.unwrap();
        let archive = fs::read_dir(app.backup.folder().unwrap())
            .unwrap()
            .flatten()
            .find(|e| e.file_name().to_string_lossy().ends_with(".thalas"))
            .unwrap()
            .path();
        let other = if EDITION == "review" {
            "standard"
        } else {
            "review"
        };
        let err = archive::stage_checked(archive.clone(), config.recovery, &config, other)
            .await
            .err()
            .unwrap();
        assert_eq!(err.to_string(), archive::OTHER_EDITION);
        let (_, unstamped) = archive::stage_checked(archive, config.recovery, &config, EDITION)
            .await
            .unwrap();
        assert!(!unstamped);
        assert!(archive::edition_check(None, EDITION).unwrap());
        assert!(!archive::edition_check(Some(EDITION), EDITION).unwrap());
        assert!(archive::edition_check(Some(other), EDITION).is_err());
        db::close(app.db).await;
    }
    #[tokio::test]
    async fn leftover_copies_list_and_clean_up_keeping_the_newest_pre_migration_copy() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let (app, _) = bare_app(root, Settings::default()).await;
        let a = admin(&app).await;
        fs::write(root.join("pre-migration-20250101T000000Z-a.db"), b"older").unwrap();
        fs::write(root.join("pre-migration-20260101T000000Z-b.db"), b"newest").unwrap();
        fs::create_dir_all(root.join("before-restore-x/media")).unwrap();
        fs::write(root.join("before-restore-x/clinic.db"), b"12345").unwrap();
        fs::create_dir(root.join("rejected-y")).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("keep.txt"), b"outside").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(outside.path(), root.join("rejected-link")).unwrap();
            std::os::unix::fs::symlink(outside.path(), root.join("before-restore-x/media/link"))
                .unwrap();
        }
        let list = leftovers(&app).unwrap();
        let names: Vec<(&str, &str, bool)> = list
            .iter()
            .map(|l| (l.name.as_str(), l.kind.as_str(), l.keep))
            .collect();
        assert_eq!(names.len(), 4, "{names:?}");
        assert!(names.contains(&("pre-migration-20260101T000000Z-b.db", "pre_migration", true)));
        assert!(names.contains(&(
            "pre-migration-20250101T000000Z-a.db",
            "pre_migration",
            false
        )));
        assert!(names.contains(&("before-restore-x", "before_restore", false)));
        assert!(names.contains(&("rejected-y", "rejected", false)));
        assert_eq!(
            list.iter()
                .find(|l| l.name == "before-restore-x")
                .unwrap()
                .bytes,
            5
        );
        // The newest pre-migration copy, an unknown name or a link are refused, and nothing goes.
        for (name, code) in [
            ("pre-migration-20260101T000000Z-b.db", "KEEP_NEWEST_COPY"),
            ("rejected-link", "NOT_FOUND"),
            ("clinic.db", "NOT_FOUND"),
        ] {
            let e = cleanup(&app, &a, &["rejected-y".into(), name.into()])
                .await
                .err()
                .unwrap();
            assert_eq!(e.1, code, "{name}");
        }
        assert_eq!(leftovers(&app).unwrap().len(), 4);
        let removed = cleanup(
            &app,
            &a,
            &[
                "pre-migration-20250101T000000Z-a.db".into(),
                "before-restore-x".into(),
                "rejected-y".into(),
            ],
        )
        .await
        .unwrap();
        assert_eq!(removed.len(), 3);
        let left = leftovers(&app).unwrap();
        assert_eq!(left.len(), 1);
        assert!(left[0].keep);
        // Links are removed as links; what they point to stays.
        assert!(outside.path().join("keep.txt").exists());
        let audited: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM audit_logs WHERE created_by=? AND reason LIKE 'Removed leftover recovery copy%'",
        )
        .bind(&a)
        .fetch_one(&app.db)
        .await
        .unwrap();
        assert_eq!(audited, 3);
        assert!(cleanup(&app, &a, &[]).await.is_err());
    }
}
