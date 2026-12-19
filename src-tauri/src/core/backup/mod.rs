pub mod archive;
use crate::{
    core::{
        audit, db,
        error::*,
        id, now,
        storage::{r2, verify_manifest},
    },
    App,
};
use archive::Fallible;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Instant,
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
#[derive(Default)]
pub struct Runtime {
    pub vault: String,
    pub config: Option<Config>,
    pub settings: Mutex<Settings>,
    pub serial: tokio::sync::Mutex<()>,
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
    Ok(sqlx::query_as("SELECT * FROM backup_logs WHERE deleted_at IS NULL AND (?1 IS NULL OR id=?1) ORDER BY created_at DESC LIMIT 100").bind(key).fetch_all(&s.db).await?)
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
    if archive::create(&s.db, ctx, path.clone()).await.is_err() {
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
        if job.operation == "daily" && status(s).await?.pending == 0 {
            let key = ctx.recovery;
            tokio::task::spawn_blocking(move || archive::rotate(&folder, &key))
                .await
                .map_err(|_| INTERNAL)?
                .map_err(|_| INTERNAL)?;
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
        if !closing
            && status(s)
                .await?
                .local_at
                .is_some_and(|v| v.starts_with(&now()[..10]))
        {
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
pub async fn resume(s: &App) -> Result<()> {
    for j in list(s, None).await? {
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
pub async fn transfer(s: &App) -> Result<()> {
    let _lock = s.backup.network.lock().await;
    let rows:Vec<(String,String)>=sqlx::query_as("SELECT id,manifest_key FROM backup_logs WHERE target IN ('cloud','sync_folder') AND status='queued' AND (next_attempt IS NULL OR next_attempt<=?) ORDER BY created_at LIMIT 10").bind(now()).fetch_all(&s.db).await?;
    let settings = s.backup.settings.lock().unwrap().clone();
    let recovery = s.backup.config()?.recovery;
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
                    remote.upload(&path, &recovery).await.is_ok()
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
    if status(s).await?.pending == 0 {
        let folder = s.backup.folder()?;
        if folder.is_dir() {
            tokio::task::spawn_blocking(move || archive::rotate(&folder, &recovery))
                .await
                .map_err(|_| INTERNAL)?
                .map_err(|_| INTERNAL)?;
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
    verify_manifest(&pool, dir.path().join("media"))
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
    pool.close().await;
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
    journal_move(dir.path(), &pending).map_err(|_| INTERNAL)?;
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
fn rollback(root: &Path) -> Fallible<()> {
    let journal = root.join("restore-journal");
    if !journal.exists() {
        return Ok(());
    }
    let reject = root.join(format!("rejected-{}", id()));
    fs::create_dir(&reject)?;
    for name in FILES {
        if journal.join(name).exists() {
            if root.join(name).exists() {
                journal_move(root.join(name), reject.join(name))?
            }
            journal_move(journal.join(name), root.join(name))?;
        } else if journal.join(format!("{name}.absent")).exists() && root.join(name).exists() {
            journal_move(root.join(name), reject.join(name))?;
        }
    }
    if root.join("pending-restore").exists() {
        journal_move(root.join("pending-restore"), reject.join("staged"))?
    }
    journal_move(journal, reject.join("journal"))?;
    Ok(())
}
pub async fn recover(ctx: &Config) -> Fallible<()> {
    let root = &ctx.root;
    rollback(root)?;
    let pending = root.join("pending-restore");
    if !pending.exists() {
        return Ok(());
    }
    let journal = root.join("restore-journal");
    fs::create_dir(&journal)?;
    let result: Fallible<()> = async {
        db::inspect(&pending.join("clinic.db"), &ctx.db_key).await?;
        for name in FILES {
            // SQLite can remove its sidecars during connection shutdown.
            // Determine absence from the move itself, avoiding an exists/rename race.
            match journal_move(root.join(name), journal.join(name)) {
                Ok(()) => {}
                Err(e)
                    if e.kind() == std::io::ErrorKind::NotFound
                        && !root.join(name).try_exists()? =>
                {
                    fs::File::create_new(journal.join(format!("{name}.absent")))?.sync_all()?;
                }
                Err(e) => return Err(e.into()),
            }
        }
        for name in FILES {
            match journal_move(pending.join(name), root.join(name)) {
                Ok(()) => {}
                Err(e)
                    if e.kind() == std::io::ErrorKind::NotFound
                        && matches!(name, "clinic.db-wal" | "clinic.db-shm")
                        && !pending.join(name).try_exists()? => {}
                Err(e) => return Err(e.into()),
            }
        }
        let pool = db::open(&root.join("clinic.db"), &ctx.db_key).await?;
        let verified = verify_manifest(&pool, root.join("media")).await;
        pool.close().await;
        verified?;
        journal_move(pending, journal.join("applied"))?;
        journal_move(&journal, root.join(format!("before-restore-{}", id())))?;
        Ok(())
    }
    .await;
    if result.is_err() {
        rollback(root)?
    }
    result
}

pub fn journal_move(from: impl AsRef<Path>, to: impl AsRef<Path>) -> std::io::Result<()> {
    let start = Instant::now();
    loop {
        match fs::rename(from.as_ref(), to.as_ref()) {
            Err(e)
                if cfg!(windows)
                    && matches!(e.raw_os_error(), Some(32 | 33))
                    && start.elapsed().as_secs() < 3 =>
            {
                std::thread::sleep(std::time::Duration::from_millis(30))
            }
            result => return result,
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::storage::LocalFsStorage;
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
        let mut app = App::new(pool, LocalFsStorage(root.join("media")));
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
        journal_move(&dest, root.join("offline")).unwrap();
        sqlx::query("UPDATE backup_logs SET next_attempt=NULL")
            .execute(&app.db)
            .await
            .unwrap();
        transfer(&app).await.unwrap();
        let status = status(&app).await.unwrap();
        assert_eq!(status.pending, 0);
        assert_eq!(status.cloud_color, "green");
        let p = fs::read_dir(&dest)
            .unwrap()
            .map(|x| x.unwrap().path())
            .find(|p| p.is_file())
            .unwrap();
        archive::stage(p, config.recovery, &config).await.unwrap();
    }
}
