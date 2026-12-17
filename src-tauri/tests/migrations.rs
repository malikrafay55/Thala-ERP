use thalas::core::db;
#[tokio::test]
async fn encrypted_pool_and_upgrade() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.db");
    let key = "ab".repeat(32);
    let pool = db::open(&path, &key).await.unwrap();
    let mut held = vec![];
    for _ in 0..4 {
        let mut conn = pool.acquire().await.unwrap();
        let state:(String,i64,i64)=sqlx::query_as("SELECT journal_mode,foreign_keys,timeout FROM pragma_journal_mode,pragma_foreign_keys,pragma_busy_timeout").fetch_one(&mut *conn).await.unwrap();
        assert_eq!(state, ("wal".into(), 1, 5000));
        held.push(conn)
    }
    drop(held);
    let tx = pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let contender = tokio::spawn({
        let db = pool.clone();
        async move {
            db.begin_with("BEGIN IMMEDIATE")
                .await
                .unwrap()
                .commit()
                .await
                .unwrap()
        }
    });
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    assert!(!contender.is_finished());
    tx.rollback().await.unwrap();
    contender.await.unwrap();
    db::snapshot(&pool, &path, &key).await.unwrap();
    pool.close().await;
    for file in std::fs::read_dir(dir.path()).unwrap() {
        let p = file.unwrap().path();
        if p.extension().is_some_and(|e| e == "db") {
            assert!(!std::fs::read(p).unwrap().starts_with(b"SQLite format"))
        }
    }
    assert!(db::open(&path, &"cd".repeat(32)).await.is_err());
    let pool = db::open(&path, &key).await.unwrap();
    sqlx::query("UPDATE _sqlx_migrations SET checksum=x'00'")
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    assert!(db::open(&path, &key).await.is_err());
}
#[tokio::test]
async fn existing_file_gets_snapshot_and_invalid_destination_fails() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.db");
    std::fs::File::create(&path).unwrap();
    let key = "ab".repeat(32);
    let pool = db::open(&path, &key).await.unwrap();
    assert!(db::snapshot(&pool, &dir.path().join("missing/db"), &key)
        .await
        .is_err());
    assert_eq!(
        std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e
                .file_name()
                .to_string_lossy()
                .starts_with("pre-migration-"))
            .count(),
        1
    );
}

#[tokio::test]
async fn failed_verification_blocks_pending_migration() {
    use sqlx::{sqlite::SqliteConnectOptions, Connection, SqliteConnection};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.db");
    let key = "aa".repeat(32);
    let opts = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .pragma("key", format!("\"x'{key}'\""))
        .foreign_keys(false);
    let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
    sqlx::raw_sql("CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(p INTEGER REFERENCES parent(id)); INSERT INTO child VALUES(42);").execute(&mut conn).await.unwrap();
    conn.close().await.unwrap();
    let err = db::open(&path, &key).await.unwrap_err();
    assert_eq!(err.to_string(), "Snapshot invalid");
    let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
    let applied: i64 = sqlx::query_scalar("SELECT count(*) FROM sqlite_master WHERE name='users'")
        .fetch_one(&mut conn)
        .await
        .unwrap();
    assert_eq!(applied, 0);
}

#[tokio::test]
async fn upgrade_preserves_verified_media_and_blocks_missing_bytes() {
    use sqlx::{migrate::Migrate, sqlite::SqliteConnectOptions, Connection, SqliteConnection};
    use thalas::core::storage::{LocalFsStorage, StorageService};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("clinic.db");
    let key = "ba".repeat(32);
    let opts = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .pragma("key", format!("\"x'{key}'\""))
        .foreign_keys(true);
    let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
    conn.ensure_migrations_table().await.unwrap();
    let migrations = sqlx::migrate!();
    conn.apply(migrations.iter().next().unwrap()).await.unwrap();
    let actor = uuid::Uuid::new_v4();
    let a = actor.to_string();
    sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'t','t',?1,'demo','fixture','super_admin',1)").bind(&a).execute(&mut conn).await.unwrap();
    let staff = thalas::core::id();
    sqlx::query("INSERT INTO staff(id,created_at,updated_at,created_by,staff_code,name,cnic,phone,address,designation,joined_on,status,base_paisa) VALUES(?1,'t','t',?2,'demo','demo','demo','demo','demo','demo','2026-01-01','active',0)").bind(&staff).bind(&a).execute(&mut conn).await.unwrap();
    let fs = LocalFsStorage(dir.path().join("media"));
    let o = fs
        .stage(actor, "application/pdf", b"%PDF-synthetic")
        .unwrap();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,staff_id) VALUES(?1,'t','t',?2,?3,?4,?5,?6,'identity',?7)").bind(o.id.to_string()).bind(&a).bind(format!("{actor}/{}.media",o.id)).bind(&o.sha256).bind(&o.mime).bind(o.bytes as i64).bind(staff).execute(&mut conn).await.unwrap();
    conn.close().await.unwrap();
    assert!(db::open(&path, &key).await.is_err());
    let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
    assert_eq!(conn.list_applied_migrations().await.unwrap().len(), 1);
    conn.close().await.unwrap();
    fs.commit(actor, &o).unwrap();
    let pool = db::open(&path, &key).await.unwrap();
    let digest: String = sqlx::query_scalar("SELECT sha256 FROM media")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(digest, o.sha256);
    assert!(sqlx::query("UPDATE media SET sha256='invalid'")
        .execute(&pool)
        .await
        .is_err());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM _sqlx_migrations")
            .fetch_one(&pool)
            .await
            .unwrap(),
        sqlx::migrate!().iter().count() as i64
    );
    pool.close().await;
}

#[tokio::test]
async fn interrupted_migration_blocks_open_and_verified_snapshot_recovers() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.db");
    let key = "ab".repeat(32);
    let pool = db::open(&path, &key).await.unwrap();
    sqlx::raw_sql("CREATE TABLE marker(n INTEGER); INSERT INTO marker VALUES(42);")
        .execute(&pool)
        .await
        .unwrap();
    db::snapshot(&pool, &path, &key).await.unwrap();
    sqlx::query("UPDATE _sqlx_migrations SET success=0 WHERE version=(SELECT max(version) FROM _sqlx_migrations)").execute(&pool).await.unwrap();
    pool.close().await;
    assert_eq!(
        db::open(&path, &key).await.unwrap_err().to_string(),
        "Unexpected migration history"
    );
    let snapshot = std::fs::read_dir(dir.path())
        .unwrap()
        .flatten()
        .find(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("pre-migration-")
        })
        .unwrap();
    let restored = dir.path().join("recovered.db");
    std::fs::copy(snapshot.path(), &restored).unwrap();
    let recovered = db::open(&restored, &key).await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT n FROM marker")
            .fetch_one(&recovered)
            .await
            .unwrap(),
        42
    );
    recovered.close().await;
}
