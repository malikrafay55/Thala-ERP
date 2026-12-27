use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
    SqlitePool,
};
use std::{path::Path, time::Duration};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
static MIGRATIONS: sqlx::migrate::Migrator = sqlx::migrate!();
fn options(path: &Path, key: &str) -> Result<SqliteConnectOptions> {
    if key.len() != 64 || !key.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid key".into());
    }
    Ok(SqliteConnectOptions::new()
        .filename(path)
        .pragma("key", format!("\"x'{key}'\""))
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5))
        .synchronous(SqliteSynchronous::Full))
}
/// Reads an existing database with `key` without creating, upgrading or
/// changing it. Fails when the key does not open the file or the file is not
/// a database.
pub async fn probe(path: &Path, key: &str) -> Result<()> {
    use sqlx::Connection;
    let mut conn = sqlx::SqliteConnection::connect_with(&options(path, key)?).await?;
    let result = sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sqlite_master")
        .fetch_one(&mut conn)
        .await;
    conn.close().await?;
    result?;
    Ok(())
}
/// The clinic pool: up to four connections, each checked for the key, WAL, foreign keys and the
/// busy timeout as it opens.
async fn connect(path: &Path, key: &str) -> Result<SqlitePool> {
    let pool=SqlitePoolOptions::new().max_connections(4).after_connect(|conn,_|Box::pin(async move{
let _:String=sqlx::query_scalar("PRAGMA cipher_version").fetch_one(&mut *conn).await?;
let state:(String,i64,i64)=sqlx::query_as("SELECT journal_mode,foreign_keys,timeout FROM pragma_journal_mode,pragma_foreign_keys,pragma_busy_timeout").fetch_one(conn).await?;
if state!=("wal".into(),1,5000){return Err(sqlx::Error::Protocol("unsafe database settings".into()))} Ok(())
})).connect_with(options(path,key)?.create_if_missing(true).journal_mode(SqliteJournalMode::Wal)).await?;
    Ok(pool)
}
pub async fn open(path: &Path, key: &str) -> Result<SqlitePool> {
    open_upgraded(path, key).await.map(|(pool, _)| pool)
}
/// Opens the clinic database, writing a verified pre-migration copy before any pending
/// migrations run, and reports whether the post-upgrade attachment check is due: an existing
/// database was upgraded now, or in an earlier run that closed before its check finished.
/// Attachment verification is left to [`check_pending_attachments`] so the window can open first.
pub async fn open_upgraded(path: &Path, key: &str) -> Result<(SqlitePool, bool)> {
    let existing = path.try_exists()?;
    let pool = connect(path, key).await?;
    let upgraded = upgrade(&pool, path, key, existing).await;
    close(pool).await;
    let upgraded = upgraded?;
    let marker = check_marker(path);
    // The screens get a fresh pool. The connection that ran the upgrade checks stayed several
    // times slower for large reads for the rest of the session (on a large clinic: dashboard
    // 2.0 s against 0.6 s, audit search 4.5 s against 1.1 s, every other request), and a new
    // pool has no such connection.
    let pool = connect(path, key).await?;
    if upgraded {
        // Kept until the check records its result, so a close or a failure part way through
        // runs the check again at the next start.
        mark_check_due(&pool, &marker).await?;
    }
    let upgraded = upgraded || marker.is_file();
    Ok((pool, upgraded))
}
/// Writes the pending-check marker. A failure (a read-only data folder, a locked file) does not stop
/// the start, since the check still runs in this session, but it is written to the audit log and
/// the console so it is visible: without the marker an interrupted check does not run again
/// (review loop 2 #12).
pub async fn mark_check_due(pool: &SqlitePool, marker: &Path) -> Result<()> {
    let Err(e) = std::fs::write(marker, b"") else {
        return Ok(());
    };
    eprintln!("attachment check marker {}: {e}", marker.display());
    let t = super::now();
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id,changes_json) VALUES(?1,?2,?2,?3,'administration',?4,'STATUS_CHANGE',?5,?6,?7)")
        .bind(super::id())
        .bind(&t)
        .bind(super::SYSTEM_ACTOR)
        .bind(MEDIA_CHECK_RECORD)
        .bind("Attachment check after the upgrade could not be marked as due; it runs now, but if the app closes first it will not run again by itself")
        .bind(super::id())
        .bind(serde_json::json!({ "error": e.to_string() }).to_string())
        .execute(pool)
        .await?;
    Ok(())
}
async fn upgrade(pool: &SqlitePool, path: &Path, key: &str, existing: bool) -> Result<bool> {
    if existing {
        let known: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='_sqlx_migrations')",
        )
        .fetch_one(pool)
        .await?;
        let mut count = 0;
        if known {
            let applied: Vec<(i64, Vec<u8>, bool)> = sqlx::query_as(
                "SELECT version,checksum,success FROM _sqlx_migrations ORDER BY version",
            )
            .fetch_all(pool)
            .await?;
            for (version, sum, success) in applied {
                if !success
                    || !MIGRATIONS
                        .iter()
                        .nth(count)
                        .is_some_and(|m| m.version == version && m.checksum.as_ref() == sum)
                {
                    return Err("Unexpected migration history".into());
                }
                count += 1;
            }
        }
        if count < MIGRATIONS.iter().count() {
            snapshot(pool, path, key).await?;
            MIGRATIONS.run(pool).await?;
            return Ok(true);
        }
    }
    MIGRATIONS.run(pool).await?;
    Ok(false)
}
/// Audit record id of the post-upgrade attachment check. Backup status shows the newest one.
pub const MEDIA_CHECK_RECORD: &str = "attachment-check";
/// Checks every distinct linked attachment in `media` and records the result in the audit log
/// under [`MEDIA_CHECK_RECORD`]. Called in the background after an upgrade once the window is
/// open, so large media folders never delay start-up.
pub async fn check_attachments(
    pool: &SqlitePool,
    media: std::path::PathBuf,
    key: &str,
) -> Result<usize> {
    let problems = super::storage::count_damaged(pool, media, key).await?;
    record_media_check(pool, problems).await?;
    Ok(problems)
}
/// The file next to the clinic database that says a post-upgrade attachment check is still due.
pub fn check_marker(db_path: &Path) -> std::path::PathBuf {
    db_path.with_file_name("attachment-check.pending")
}
/// Runs [`check_attachments`] for a pending post-upgrade check and clears the pending marker
/// once its result is recorded. A check that fails or is cut short stays due.
pub async fn check_pending_attachments(
    pool: &SqlitePool,
    db_path: &Path,
    media: std::path::PathBuf,
    key: &str,
) -> Result<usize> {
    let problems = check_attachments(pool, media, key).await?;
    match std::fs::remove_file(check_marker(db_path)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
        _ => {}
    }
    Ok(problems)
}
/// Records the attachment check made after an upgrade in the audit log, by the system actor,
/// with the number of missing or damaged attachments.
async fn record_media_check(pool: &SqlitePool, problems: usize) -> Result<()> {
    let reason = if problems == 0 {
        "Attachment check after the upgrade: every attachment opened".to_string()
    } else {
        format!("Attachment check after the upgrade: {problems} attachments are missing or damaged; the upgrade completed")
    };
    let t = super::now();
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id,changes_json) VALUES(?1,?2,?2,?3,'administration',?4,'STATUS_CHANGE',?5,?6,?7)")
        .bind(super::id())
        .bind(&t)
        .bind(super::SYSTEM_ACTOR)
        .bind(MEDIA_CHECK_RECORD)
        .bind(reason)
        .bind(super::id())
        .bind(serde_json::json!({ "problems": problems }).to_string())
        .execute(pool)
        .await?;
    Ok(())
}
/// Closes every connection of the pool before returning, so its files can be
/// renamed or removed right away. `SqlitePool::close` can return while a
/// connection that was still being handed back reaches the idle queue, which
/// keeps its file handles open until the pool is dropped. On Windows those
/// handles turn the next rename into a sharing violation.
pub async fn close(pool: SqlitePool) {
    let start = std::time::Instant::now();
    loop {
        pool.close().await;
        if pool.size() == 0 || start.elapsed() > Duration::from_secs(5) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
}
/// Writes a verified copy of the database next to it before an upgrade. The copy must pass the
/// integrity and foreign key checks. Migrations never touch the media folder, so attachment
/// verification runs after the window opens via [`check_attachments`].
pub async fn snapshot(pool: &SqlitePool, path: &Path, key: &str) -> Result<()> {
    let dest = path.with_file_name(format!(
        "pre-migration-{}-{}.db",
        chrono::Utc::now().format("%Y%m%dT%H%M%SZ"),
        super::id()
    ));
    sqlx::query("VACUUM INTO ?")
        .bind(dest.to_str().ok_or("invalid path")?)
        .execute(pool)
        .await?;
    let copy = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options(&dest, key)?.read_only(true))
        .await?;
    let result: Result<()> = async {
        let result: String = sqlx::query_scalar("PRAGMA integrity_check")
            .fetch_one(&copy)
            .await?;
        if result != "ok"
            || sqlx::query("PRAGMA foreign_key_check")
                .fetch_optional(&copy)
                .await?
                .is_some()
        {
            return Err("Snapshot invalid".into());
        }
        Ok(())
    }
    .await;
    close(copy).await;
    result
}
pub async fn memory() -> Result<SqlitePool> {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await?;
    MIGRATIONS.run(&pool).await?;
    Ok(pool)
}
pub async fn inspect(path: &Path, key: &str) -> Result<Vec<super::storage::Stored>> {
    inspect_schema(path, key, false).await
}
pub(crate) async fn inspect_archive(path: &Path, key: &str) -> Result<Vec<super::storage::Stored>> {
    inspect_schema(path, key, true).await
}
async fn inspect_schema(
    path: &Path,
    key: &str,
    archive: bool,
) -> Result<Vec<super::storage::Stored>> {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options(path, key)?.read_only(true))
        .await?;
    let result=async{
let rows:Vec<(i64,Vec<u8>,bool)>=sqlx::query_as("SELECT version,checksum,success FROM _sqlx_migrations ORDER BY version").fetch_all(&pool).await?;
if !(rows.len()==MIGRATIONS.iter().count() || (archive && (2..MIGRATIONS.iter().count()).contains(&rows.len()))) ||rows.iter().zip(MIGRATIONS.iter()).any(|((v,c,s),m)|!*s||*v!=m.version||*c!=m.checksum.as_ref()){return Err("schema".into())}
let check:String=sqlx::query_scalar("PRAGMA integrity_check").fetch_one(&pool).await?;
if check!="ok"||sqlx::query("PRAGMA foreign_key_check").fetch_optional(&pool).await?.is_some(){return Err("integrity".into())}
Ok(sqlx::query_as("SELECT * FROM media WHERE patient_id IS NOT NULL OR report_id IS NOT NULL OR consultation_id IS NOT NULL OR transfusion_id IS NOT NULL OR aid_id IS NOT NULL OR voucher_id IS NOT NULL OR staff_id IS NOT NULL ORDER BY id").fetch_all(&pool).await?)
}.await;
    close(pool).await;
    result
}
pub async fn prepare_restore(path: &Path, old: &str, new: &str) -> Result<()> {
    use sqlx::Connection;
    let mut conn = sqlx::SqliteConnection::connect_with(
        &options(path, old)?.journal_mode(SqliteJournalMode::Delete),
    )
    .await?;
    let result: Result<()> = async {
        if old != new {
            options(path, new)?;
            sqlx::query(sqlx::AssertSqlSafe(format!("PRAGMA rekey=\"x'{new}'\"")))
                .execute(&mut conn)
                .await?;
        }
        let t = super::now();
        sqlx::query("UPDATE sessions SET revoked_at=?1,updated_at=?1 WHERE revoked_at IS NULL")
            .bind(&t)
            .execute(&mut conn)
            .await?;
        sqlx::query("UPDATE backup_logs SET status='failed',error_code='RESTORED',updated_at=?1,finished_at=?1 WHERE status IN ('queued','running')").bind(&t).execute(&mut conn).await?;
        Ok(())
    }
    .await;
    // Close waits for the connection thread, so the file is released either way.
    conn.close().await?;
    result
}
