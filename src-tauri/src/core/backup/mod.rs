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
    pub network: tokio::sync::Mutex<()>,
    picks: Mutex<HashMap<String, (String, String, PathBuf, Instant)>>,
    stages: Mutex<HashMap<String, (String, tempfile::TempDir, Instant)>>,
    pub stopping: AtomicBool,
    pub gate: tokio::sync::RwLock<()>,
    pub restart: Option<Arc<dyn Fn() + Send + Sync>>,
    pub consent: Mutex<HashMap<String, (String, i64)>>,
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
    let set = s.backup.settings.lock().unwrap();
    Ok(BackupStatus {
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
    Ok(sqlx::query_as(&format!("SELECT * FROM backup_logs WHERE deleted_at IS NULL AND {} ORDER BY created_at DESC LIMIT 100", only("id", 1, key))).bind(key).fetch_all(&s.db).await?)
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
        let _ = snapshot(&app, &copy, folder, &target).await;
    });
    Ok(job)
}
async fn snapshot(s: &App, job: &Job, folder: PathBuf, target: &str) -> Result<()> {
    let ctx = s.backup.config()?;
    state(s, job, "running").await?;
    let name = format!(
        "{}-{}-{}.thalas",
        job.operation,
        chrono::Utc::now().format("%Y%m%dT%H%M%S%f"),
        job.id
    );
    let path = folder.join(&name);
    if archive::create_with(&s.db, ctx, path.clone(), s.backup.sealed.clone())
        .await
        .is_err()
    {
        state(s, job, "failed").await?;
        return Err(INTERNAL);
    }
    state(s, job, "verified").await?;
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
            if let Ok(_guard) = s.backup.network.try_lock() {
                rotate_daily(s, folder, ctx.recovery, &job.created_by).await?;
            }
        }
    }
    Ok(())
}
pub async fn daily(s: &App, closing: bool) -> Result<()> {
    if s.backup.stopping.load(Ordering::Acquire) {
        return Ok(());
    }
    let _lock = s.backup.serial.lock().await;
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
        let job = enqueue(s, &a, "local", "daily", None).await?;
        snapshot(s, &job, s.backup.folder()?, "local").await?
    }
    Ok(())
}
/// Writes a verified local snapshot outside the daily rotation. Used right
/// before a desktop update replaces the program files.
pub async fn safety(s: &App, actor: &str) -> Result<Job> {
    let folder = s.backup.folder()?;
    let _lock = s.backup.serial.lock().await;
    let job = enqueue(s, actor, "local", "safety", None).await?;
    snapshot(s, &job, folder, "local").await?;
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
    let pending: Vec<Job> = sqlx::query_as("SELECT * FROM backup_logs WHERE status IN ('queued','running') AND deleted_at IS NULL ORDER BY created_at")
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
// Both the serial and network locks are held. A newer verified local daily
// supersedes expired queued dailies. Never discard an active transfer or the
// newest outstanding copy for a destination.
async fn rotate_daily(s: &App, folder: PathBuf, key: [u8; 32], actor: &str) -> Result<()> {
    let expired = tokio::task::spawn_blocking(move || archive::expired_daily(&folder, &key))
        .await
        .map_err(|_| INTERNAL)?
        .map_err(|_| INTERNAL)?;
    for path in expired {
        let name = path.file_name().and_then(|n| n.to_str()).ok_or(INTERNAL)?;
        let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
        let protect: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM backup_logs a WHERE a.manifest_key=? AND
             (a.status='running' OR (a.status='queued' AND NOT EXISTS(
              SELECT 1 FROM backup_logs b WHERE b.target=a.target AND b.operation='daily'
              AND b.created_at>a.created_at AND b.status IN ('queued','verified')))))",
        )
        .bind(name)
        .fetch_one(&mut *tx)
        .await?;
        if protect {
            continue;
        }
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
        tx.commit().await?;
        fs::remove_file(path).map_err(|_| INTERNAL)?;
    }
    *s.backup.retention_checked.lock().unwrap() = Some(Instant::now());
    Ok(())
}
pub async fn transfer(s: &App) -> Result<()> {
    let _lock = s.backup.network.lock().await;
    let rows:Vec<(String,String)>=sqlx::query_as("SELECT id,manifest_key FROM backup_logs WHERE target IN ('cloud','sync_folder') AND status='queued' AND (next_attempt IS NULL OR next_attempt<=?) ORDER BY created_at LIMIT 10").bind(now()).fetch_all(&s.db).await?;
    let settings = s.backup.settings.lock().unwrap().clone();
    let recovery = s.backup.config()?.recovery;
    // Keep polling queued jobs. Scan the archive on startup, after a transfer
    // or snapshot, and hourly while idle. A skipped or failed scan stays due.
    if !rows.is_empty() {
        *s.backup.retention_checked.lock().unwrap() = None;
    }
    for (k, name) in rows {
        if !name.ends_with(".thalas") || name.contains(['/', ':', '\\']) {
            return Err(INVALID);
        }
        let path = s.backup.folder()?.join(name);
        let j = list(s, Some(&k)).await?.pop().ok_or(MISSING)?;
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
    if let Ok(_serial) = s.backup.serial.try_lock() {
        let folder = s.backup.folder()?;
        if folder.is_dir() {
            rotate_daily(s, folder, recovery, crate::core::SYSTEM_ACTOR).await?;
        }
    }
    Ok(())
}

pub async fn verify(s: &App, actor: &str, path: PathBuf, key: [u8; 32]) -> Result<Job> {
    let ctx = s.backup.config()?.clone();
    let job = enqueue(s, actor, "local", "restore", None).await?;
    let app = s.clone();
    let j = job.clone();
    tokio::spawn(async move {
        let _lock = app.backup.serial.lock().await;
        if state(&app, &j, "running").await.is_err() {
            return;
        }
        let ok = if let Ok(dir) = archive::stage(path, key, &ctx).await {
            let mut stages = app.backup.stages.lock().unwrap();
            stages.clear();
            stages.insert(j.id.clone(), (j.created_by.clone(), dir, Instant::now()));
            true
        } else {
            false
        };
        let _ = state(&app, &j, if ok { "verified" } else { "failed" }).await;
    });
    Ok(job)
}
pub async fn apply(s: &App, actor: &str, key: &str) -> Result<Job> {
    let j = list(s, Some(key)).await?.pop().ok_or(MISSING)?;
    if j.status != "verified" || j.operation != "restore" || j.created_by != actor {
        return Err(CONFLICT);
    }
    let (_, dir, t) = s
        .backup
        .stages
        .lock()
        .unwrap()
        .remove(key)
        .ok_or(CONFLICT)?;
    if t.elapsed().as_secs() > 1800 {
        return Err(CONFLICT);
    }
    let ctx = s.backup.config()?;
    let _lock = s.backup.serial.lock().await;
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
            Some(&format!("Approved on destination by {actor}")),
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
    snapshot(s, &safety, s.backup.folder()?, "local").await?;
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
    async fn bare_app(root: &Path, settings: Settings) -> (App, Config) {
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
        let jobs = list(&app, None).await.unwrap();
        let cloud: Vec<_> = jobs.iter().filter(|j| j.target == "cloud").collect();
        // The first copy finished; the closing snapshot's copy waits for the next run.
        assert_eq!(cloud.len(), 2);
        assert_eq!(cloud.iter().filter(|j| j.status == "verified").count(), 1);
        assert_eq!(cloud.iter().filter(|j| j.status == "queued").count(), 1);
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
        for _ in 0..3 {
            daily(&app, true).await.unwrap();
        }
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
}
