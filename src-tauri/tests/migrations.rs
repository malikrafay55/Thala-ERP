use thalas::core::db;

#[test]
fn released_sql_is_immutable() {
    let hashes = [
        "af7fd891e6b2068233b78b6fee357a23b15646c917d3f05d5b200bc9fccd53af6e3427a98e378c588088f95862c20289",
        "54c0e4da59d0f8e48e2787b3c1db69885dd7e083ab5f1325c19c30f0e73db44922dc31ac11d7b4673c6e68fb642fc7b4",
        "93b86a0fe58dbf01271da17789ccb149f06417e369891b59742c48e4b53244b2bf413a67e5c437e7f0292d2006969bfd",
        "161770b4aa5cec352da26b62d8210ec9bfb9b2dd8d4f3283075979bc5f535c47fddb617430698c50e90310d803271ece",
        "af8839b53a43f38454b92907d721249752b88a16db05de10547d53e91e7054b8c8dbeaf939a40fe08620b31fa063e4f4",
        "3f075467114475b479045ef802094c77a6a53831f629feadeae8546419385a248e5a02601fb9b56ad5e78f7d2642ec7f",
        "45ad224a19c2e53c249928819bf5ef28a5e5ca82a4caa0cc967b50faf43315c8d436e7251d4aba92fcc6748a96e0725a",
        "1bfb788841d8984350fd3bd0d08ccf12d5ea2269556d306b1fdff030b6f73dc628d9f14b03a6bafd6da71b246c78fa3a",
        "b12257ad8e8e9a79e90d310ad5d64031423cdcffd32f74405773280d3c58a78f8dd1042d3af7a0f658f5b9e68ce8700c",
    ];
    let released: Vec<_> = sqlx::migrate!()
        .iter()
        .take(hashes.len())
        .map(|migration| hex::encode(&migration.checksum))
        .collect();
    assert_eq!(released, hashes);
}

#[tokio::test]
async fn review_012_keeps_login_family_location_and_attachment_on_upgrade_and_reopen() {
    upgrade_review(2).await;
}
#[tokio::test]
async fn review_013_keeps_login_family_location_and_attachment_on_upgrade_and_reopen() {
    upgrade_review(4).await;
}
#[tokio::test]
async fn review_014_supersedes_orphans_and_keeps_snapshot() {
    upgrade_review(5).await;
}
async fn upgrade_review(version: usize) {
    use sqlx::{migrate::Migrate, sqlite::SqliteConnectOptions, Connection, SqliteConnection};
    use thalas::core::{
        id,
        storage::{LocalFsStorage, StorageService},
    };
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("clinic.db");
    let key = "fc".repeat(32);
    let opts = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .pragma("key", format!("\"x'{key}'\""))
        .foreign_keys(true);
    let mut conn = SqliteConnection::connect_with(&opts).await.unwrap();
    conn.ensure_migrations_table().await.unwrap();
    // SHA-384 of the two SQL files embedded in the original Windows Review executable.
    let hashes = [
        "af7fd891e6b2068233b78b6fee357a23b15646c917d3f05d5b200bc9fccd53af6e3427a98e378c588088f95862c20289",
        "54c0e4da59d0f8e48e2787b3c1db69885dd7e083ab5f1325c19c30f0e73db44922dc31ac11d7b4673c6e68fb642fc7b4",
    ];
    for (migration, hash) in sqlx::migrate!().iter().zip(hashes) {
        assert_eq!(hex::encode(&migration.checksum), hash);
        conn.apply(migration).await.unwrap();
    }
    let actor = uuid::Uuid::new_v4();
    let user = actor.to_string();
    let (d, t, v, f, p) = (id(), id(), id(), id(), id());
    sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'t','t',?1,'review-fixture','fixture','super_admin',1)").bind(&user).execute(&mut conn).await.unwrap();
    sqlx::query("INSERT INTO districts(id,created_at,updated_at,created_by,name) VALUES(?,'t','t',?,'Kotli')").bind(&d).bind(&user).execute(&mut conn).await.unwrap();
    sqlx::query("INSERT INTO tehsils(id,created_at,updated_at,created_by,district_id,name) VALUES(?,'t','t',?,?,'Kotli')").bind(&t).bind(&user).bind(&d).execute(&mut conn).await.unwrap();
    sqlx::query("INSERT INTO villages(id,created_at,updated_at,created_by,tehsil_id,name) VALUES(?,'t','t',?,?,'Synthetic Village')").bind(&v).bind(&user).bind(&t).execute(&mut conn).await.unwrap();
    sqlx::query("INSERT INTO families(id,created_at,updated_at,created_by,family_code,father_name,father_alive,income_paisa,members,earners,affected_children,housing,tier) VALUES(?,'t','t',?,'TF-1','Test Parent',1,0,3,1,1,'rented','partial')").bind(&f).bind(&user).execute(&mut conn).await.unwrap();
    sqlx::query("INSERT INTO patients(id,created_at,updated_at,created_by,reg_no,family_id,full_name,dob,gender,blood_group,village_id,address,phone,lifecycle_status,status_date,diagnosis) VALUES(?,'t','t',?,'TEST-1',?,'Test Child','2019-01-01','female','A+',?,'Test','00000000000','active','2026-01-01','Test')").bind(&p).bind(&user).bind(&f).bind(&v).execute(&mut conn).await.unwrap();
    let fs = LocalFsStorage::new(dir.path().join("media"), &key).unwrap();
    let obj = fs
        .stage(actor, "application/pdf", b"%PDF-synthetic")
        .unwrap();
    fs.commit(actor, &obj).unwrap();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,patient_id) VALUES(?,'t','t',?,?,?,?,?,'identity',?)").bind(obj.id.to_string()).bind(&user).bind(format!("{actor}/{}.media",obj.id)).bind(&obj.sha256).bind(&obj.mime).bind(obj.bytes as i64).bind(&p).execute(&mut conn).await.unwrap();
    if version > 2 {
        for migration in sqlx::migrate!().iter().skip(2).take(version - 2) {
            conn.apply(migration).await.unwrap();
        }
    }
    if version == 5 {
        for status in ["scheduled", "completed"] {
            sqlx::query("INSERT INTO doctor_consultations(id,created_at,updated_at,created_by,patient_id,scheduled_on,status,doctor,facility,purpose,completed_on) VALUES(?1,'t','t',?2,?3,'2024-01-01',?4,'Demo','Test','Review',CASE WHEN ?4='completed' THEN '2024-01-01' END)").bind(id()).bind(&user).bind(&p).bind(status).execute(&mut conn).await.unwrap();
        }
        sqlx::query("INSERT INTO staff(id,created_at,updated_at,created_by,name,cnic,phone,address,designation,joined_on,status,base_paisa,staff_code) VALUES(?1,'t','t',?2,'Demo','0000000000000','000','Test','Test','2024-01-01','active',1000,'STF-2024-0001')").bind(id()).bind(&user).execute(&mut conn).await.unwrap();
    }
    conn.close().await.unwrap();
    for _ in 0..2 {
        let pool = db::open(&path, &key).await.unwrap();
        if version == 5 {
            assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM doctor_consultations WHERE status='scheduled' AND deleted_at IS NOT NULL").fetch_one(&pool).await.unwrap(),1);
            assert_eq!(
                sqlx::query_scalar::<_, String>("SELECT staff_code FROM staff")
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
                "STF-0001"
            );
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM lab_metrics")
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
                22
            );
        }
        assert_eq!(fs.open(actor, &obj).unwrap(), b"%PDF-synthetic");
        let count:i64 = sqlx::query_scalar("SELECT count(*) FROM patients p JOIN users u ON u.id=p.created_by JOIN families f ON f.id=p.family_id JOIN villages v ON v.id=p.village_id JOIN tehsils t ON t.id=v.tehsil_id JOIN districts d ON d.id=t.district_id JOIN media m ON m.patient_id=p.id WHERE p.id=? AND p.reg_no='TEST-1' AND u.username='review-fixture' AND u.password_hash='fixture' AND u.active=1 AND f.id=? AND f.father_name='Test Parent' AND v.id=? AND t.id=? AND d.id=? AND m.sha256=?").bind(&p).bind(&f).bind(&v).bind(&t).bind(&d).bind(&obj.sha256).fetch_one(&pool).await.unwrap();
        assert_eq!(count, 1);
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM districts WHERE name='Kotli'")
                .fetch_one(&pool)
                .await
                .unwrap(),
            1
        );
        pool.close().await;
    }
    assert_eq!(
        std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e
                .file_name()
                .to_string_lossy()
                .starts_with("pre-migration-")
                && e.path().extension().is_some_and(|x| x == "db"))
            .count(),
        1
    );
}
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
    let fs = LocalFsStorage::new(dir.path().join("media"), &key).unwrap();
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

#[tokio::test]
async fn upgrade_013_in_memory() {
    use sqlx::migrate::Migrate;
    use sqlx::Connection;
    let mut db = sqlx::SqliteConnection::connect("sqlite::memory:")
        .await
        .unwrap();
    db.ensure_migrations_table().await.unwrap();
    let migrations = sqlx::migrate!();
    for m in migrations.iter().take(4) {
        db.apply(m).await.unwrap();
    }
    let before = sqlx::query_scalar::<_, String>("SELECT name FROM districts ORDER BY id")
        .fetch_all(&mut db)
        .await
        .unwrap();
    assert!(!before.is_empty());
    migrations.run(&mut db).await.unwrap();
    assert_eq!(
        before,
        sqlx::query_scalar::<_, String>("SELECT name FROM districts ORDER BY id")
            .fetch_all(&mut db)
            .await
            .unwrap()
    );
}
