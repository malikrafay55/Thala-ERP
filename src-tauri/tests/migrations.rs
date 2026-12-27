use thalas::core::db;

#[test]
fn released_sql_is_immutable() {
    // SHA-384 of the exact bytes (CRLF) of every released migration: 001-009 up to 0.1.6,
    // 010-016 in 0.1.7, 017 in 0.1.8 and 018 in 0.1.10. Released files never change; new SQL goes in
    // 019 and up.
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
        "efc3f92f83be18c8222ab80c3377a1fccaf466e9f81a4567656fd9d5576c1c5c2c9a2a1a1e7502e6df0e3a142dff9747",
        "fd49e928b28724fa049842254b03a0e8faff63554304325da9686e18a8e02c220cead4fe42ec78f2bbd935941b4598eb",
        "5554a93ac1802f659c6d9ee100326979b3385b706487ec36a1429b8b80e4e05ec4f7952e9ebb5efbf015122c588503be",
        "3ad9528fd962521af7042a8c4cde1e23a288532e6d694f9585a9d4c68f3a812973d4282d59e85637d3cad45cb861cc7e",
        "2b436c1523c5ac89141fc755e5a007e81f62cf3bfdd6436eb18b30fec23c958f32b86b75ed59fb1f469b17329b4bc5b8",
        "525edfb44afdaccc47ab5fad96823dc701a942ba4229964e64eed50e9f01598c51788c623e58f74916625e6c744708f5",
        "16e2152ac5e8971851b9aca997505d7a355b90fddd3a36b9c12810fd7c2038f8b3c755f7c8dc76c79be6abc0f00c5f00",
        // 017 in 0.1.8.
        "41f0e89e31f768c74513124c3aed4b60c0f880117b87df58c0a55e337db83de3eae4b43777153e2b9ccf11b94a493912",
        // 018 in 0.1.10.
        "b5d84eea8f15c997210b08f730e5e1e44944d3d4d68761a681ecc647f81eae31e5311132d9d2b9ad7035838b13bb7274",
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
    conn.ensure_migrations_table("_sqlx_migrations")
        .await
        .unwrap();
    // SHA-384 of the two SQL files embedded in the original Windows Review executable.
    let hashes = [
        "af7fd891e6b2068233b78b6fee357a23b15646c917d3f05d5b200bc9fccd53af6e3427a98e378c588088f95862c20289",
        "54c0e4da59d0f8e48e2787b3c1db69885dd7e083ab5f1325c19c30f0e73db44922dc31ac11d7b4673c6e68fb642fc7b4",
    ];
    for (migration, hash) in sqlx::migrate!().iter().zip(hashes) {
        assert_eq!(hex::encode(&migration.checksum), hash);
        conn.apply("_sqlx_migrations", migration).await.unwrap();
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
            conn.apply("_sqlx_migrations", migration).await.unwrap();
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
async fn upgrade_continues_past_a_missing_attachment_and_records_it() {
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
    conn.ensure_migrations_table("_sqlx_migrations")
        .await
        .unwrap();
    let migrations = sqlx::migrate!();
    conn.apply("_sqlx_migrations", migrations.iter().next().unwrap())
        .await
        .unwrap();
    let actor = uuid::Uuid::new_v4();
    let a = actor.to_string();
    sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'t','t',?1,'demo','fixture','super_admin',1)").bind(&a).execute(&mut conn).await.unwrap();
    let staff = thalas::core::id();
    sqlx::query("INSERT INTO staff(id,created_at,updated_at,created_by,staff_code,name,cnic,phone,address,designation,joined_on,status,base_paisa) VALUES(?1,'t','t',?2,'demo','demo','demo','demo','demo','demo','2026-01-01','active',0)").bind(&staff).bind(&a).execute(&mut conn).await.unwrap();
    let fs = LocalFsStorage::new(dir.path().join("media"), &key).unwrap();
    let o = fs
        .stage(actor, "application/pdf", b"%PDF-synthetic")
        .unwrap();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,staff_id) VALUES(?1,'t','t',?2,?3,?4,?5,?6,'identity',?7)").bind(o.id.to_string()).bind(&a).bind(format!("{actor}/{}.media",o.id)).bind(&o.sha256).bind(&o.mime).bind(o.bytes as i64).bind(&staff).execute(&mut conn).await.unwrap();
    // A second record whose file is in place.
    let kept = fs.stage(actor, "application/pdf", b"%PDF-kept").unwrap();
    fs.commit(actor, &kept).unwrap();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,staff_id) VALUES(?1,'t','t',?2,?3,?4,?5,?6,'identity',?7)").bind(kept.id.to_string()).bind(&a).bind(format!("{actor}/{}.media",kept.id)).bind(&kept.sha256).bind(&kept.mime).bind(kept.bytes as i64).bind(&staff).execute(&mut conn).await.unwrap();
    // A third record with the same content as the second, whose own file is gone. The content
    // is checked once and opens from the second record's file, so this record is not counted.
    let same = fs.stage(actor, "application/pdf", b"%PDF-kept").unwrap();
    fs.commit(actor, &same).unwrap();
    assert_eq!(same.sha256, kept.sha256);
    std::fs::remove_file(
        dir.path()
            .join("media")
            .join(actor.to_string())
            .join(format!("{}.media", same.id)),
    )
    .unwrap();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,staff_id) VALUES(?1,'t','t',?2,?3,?4,?5,?6,'identity',?7)").bind(same.id.to_string()).bind(&a).bind(format!("{actor}/{}.media",same.id)).bind(&same.sha256).bind(&same.mime).bind(same.bytes as i64).bind(&staff).execute(&mut conn).await.unwrap();
    conn.close().await.unwrap();
    // The first record's file never reached the media folder (it is still staged). The upgrade
    // runs without scanning media before the window opens; the pre-migration copy passes its
    // database checks, and the post-upgrade check runs afterwards and records the missing file.
    let (pool, upgraded) = db::open_upgraded(&path, &key).await.unwrap();
    assert!(upgraded);
    let early: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE record_id=?")
        .bind(db::MEDIA_CHECK_RECORD)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        early, 0,
        "attachment scan must not run before the window opens"
    );
    // The app closes before the check finishes: the next start still reports it due, without a
    // second pre-migration copy.
    assert!(db::check_marker(&path).is_file());
    pool.close().await;
    let (pool, upgraded) = db::open_upgraded(&path, &key).await.unwrap();
    assert!(upgraded, "an unfinished attachment check must run again");
    assert_eq!(
        db::check_pending_attachments(&pool, &path, dir.path().join("media"), &key)
            .await
            .unwrap(),
        1
    );
    assert!(!db::check_marker(&path).is_file());
    let (reason, problems): (String, i64) = sqlx::query_as(
        "SELECT reason,json_extract(changes_json,'$.problems') FROM audit_logs WHERE record_id=? AND created_by=?",
    )
    .bind(db::MEDIA_CHECK_RECORD)
    .bind(thalas::core::SYSTEM_ACTOR)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(problems, 1);
    assert!(
        reason.contains("1 attachments are missing or damaged"),
        "{reason}"
    );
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
    pool.close().await;
    // Starting again finds nothing pending: no second copy and no second check.
    let (pool, upgraded) = db::open_upgraded(&path, &key).await.unwrap();
    assert!(!upgraded);
    let checks: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE record_id=?")
        .bind(db::MEDIA_CHECK_RECORD)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(checks, 1);
    pool.close().await;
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
    db.ensure_migrations_table("_sqlx_migrations")
        .await
        .unwrap();
    let migrations = sqlx::migrate!();
    for m in migrations.iter().take(4) {
        db.apply("_sqlx_migrations", m).await.unwrap();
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

/// 016: recognising a repeated save reads one audit entry through an index, not the whole log.
#[tokio::test]
async fn repeated_save_lookup_uses_the_record_index() {
    use sqlx::Connection;
    let mut db = sqlx::SqliteConnection::connect("sqlite::memory:")
        .await
        .unwrap();
    sqlx::migrate!().run(&mut db).await.unwrap();
    let plan: Vec<String> = sqlx::query(sqlx::AssertSqlSafe(format!(
        "EXPLAIN QUERY PLAN {}",
        thalas::core::audit::CREATE_ENTRY
    )))
    .bind("any-key")
    .fetch_all(&mut db)
    .await
    .unwrap()
    .iter()
    .map(|r| sqlx::Row::get::<String, _>(r, 3))
    .collect();
    assert_eq!(
        plan,
        ["SEARCH audit_logs USING INDEX audit_record (record_id=?)"]
    );
}

// ---- 0.1.7 upgrade: migrations 010-016 on a populated 0.1.6 database ----

/// Tables whose rows must survive 010-016 unchanged in every column they had in 0.1.6.
const KEPT: [&str; 16] = [
    "staff_attendance",
    "payroll_runs",
    "payroll_items",
    "accounting_vouchers",
    "voucher_voids",
    "transfusions",
    "blood_donations",
    "blood_donors",
    "patients",
    "families",
    "staff",
    "lab_reports",
    "lab_report_values",
    "lab_orders",
    "accounts",
    "media",
];

struct Legacy {
    path: std::path::PathBuf,
    key: String,
    admin: String,
    used_lft_rft: bool,
}

async fn v016_connection(path: &std::path::Path, key: &str) -> sqlx::SqliteConnection {
    use sqlx::{sqlite::SqliteConnectOptions, Connection};
    let opts = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .pragma("key", format!("\"x'{key}'\""))
        .foreign_keys(true);
    sqlx::SqliteConnection::connect_with(&opts).await.unwrap()
}

/// Builds an encrypted 0.1.6 clinic (migrations 001-009 only) with rows in every table that
/// 010-016 touch. `legacy_cbc` adds CBC metrics created before 008 (display order 1000);
/// `used_lft_rft` puts a lab order on the old combined LFT/RFT category.
async fn v016_clinic(dir: &std::path::Path, legacy_cbc: bool, used_lft_rft: bool) -> Legacy {
    use sqlx::{migrate::Migrate, Connection};
    use thalas::core::id;
    let path = dir.join("clinic.db");
    let key = "d6".repeat(32);
    let mut c = v016_connection(&path, &key).await;
    c.ensure_migrations_table("_sqlx_migrations").await.unwrap();
    let all: Vec<_> = sqlx::migrate!().iter().cloned().collect();
    c.apply("_sqlx_migrations", &all[0]).await.unwrap();
    let admin = id();
    sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'2025-01-01T00:00:00Z','2025-01-01T00:00:00Z',?1,'admin-fixture','fixture','super_admin',1)").bind(&admin).execute(&mut c).await.unwrap();
    if legacy_cbc {
        // A clinic from before 008: CBC and some metrics created by hand at the default order.
        let cbc = id();
        sqlx::query("INSERT INTO lab_test_types(id,created_at,updated_at,created_by,name) VALUES(?1,'t','t',?2,'CBC')").bind(&cbc).bind(&admin).execute(&mut c).await.unwrap();
        c.apply("_sqlx_migrations", &all[1]).await.unwrap();
        for m in all.iter().skip(2).take(5) {
            c.apply("_sqlx_migrations", m).await.unwrap();
        }
        // 007 added display_order with default 1000.
        for (name, unit) in [("HCT / PCV", "%"), ("Hb", "g/dL"), ("Retic count", "%")] {
            sqlx::query("INSERT INTO lab_metrics(id,created_at,updated_at,created_by,test_type_id,name,unit) VALUES(?1,'t','t',?2,?3,?4,?5)").bind(id()).bind(&admin).bind(&cbc).bind(name).bind(unit).execute(&mut c).await.unwrap();
        }
        for m in all.iter().skip(7).take(2) {
            c.apply("_sqlx_migrations", m).await.unwrap();
        }
    } else {
        for m in all.iter().skip(1).take(8) {
            c.apply("_sqlx_migrations", m).await.unwrap();
        }
    }
    assert_eq!(
        c.list_applied_migrations("_sqlx_migrations")
            .await
            .unwrap()
            .len(),
        9
    );
    let (d, t, v, f) = (id(), id(), id(), id());
    sqlx::query("INSERT INTO districts(id,created_at,updated_at,created_by,name) VALUES(?,'t','t',?,'Synthetic District')").bind(&d).bind(&admin).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO tehsils(id,created_at,updated_at,created_by,district_id,name) VALUES(?,'t','t',?,?,'Synthetic Tehsil')").bind(&t).bind(&admin).bind(&d).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO villages(id,created_at,updated_at,created_by,tehsil_id,name) VALUES(?,'t','t',?,?,'Synthetic Village')").bind(&v).bind(&admin).bind(&t).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO families(id,created_at,updated_at,created_by,family_code,father_name,father_alive,income_paisa,members,earners,affected_children,housing,tier) VALUES(?,'t','t',?,'FAM-1','Synthetic Parent',1,0,4,1,2,'rented','partial')").bind(&f).bind(&admin).execute(&mut c).await.unwrap();
    let mut children = vec![];
    for (n, status) in [(1, "active"), (2, "active"), (3, "deceased")] {
        let p = id();
        sqlx::query("INSERT INTO patients(id,created_at,updated_at,created_by,reg_no,family_id,full_name,dob,gender,blood_group,village_id,address,phone,lifecycle_status,status_date,diagnosis) VALUES(?,'t','t',?,?,?,?,'2018-01-01','female','A+',?,'Synthetic','00000000000',?,'2026-01-01','Synthetic')")
            .bind(&p).bind(&admin).bind(format!("REG-{n}")).bind(&f).bind(format!("Synthetic Child {n}")).bind(&v).bind(status).execute(&mut c).await.unwrap();
        children.push(p);
    }
    // Donors: eligible, temporarily and permanently deferred.
    let mut donors = vec![];
    for (n, status) in [
        (1, "eligible"),
        (2, "temporarily_deferred"),
        (3, "permanently_deferred"),
    ] {
        let b = id();
        sqlx::query("INSERT INTO blood_donors(id,created_at,updated_at,created_by,name,blood_group,phone,village_id,dob,gender,status,reason,last_donation_date) VALUES(?,'t','t',?,?,'A+','00000000000',?,'1990-01-01','male',?,CASE WHEN ?='eligible' THEN NULL ELSE 'Synthetic reason' END,'2026-06-01')")
            .bind(&b).bind(&admin).bind(format!("Synthetic Donor {n}")).bind(&v).bind(status).bind(status).execute(&mut c).await.unwrap();
        donors.push(b);
    }
    // Transfusions: two completed visits, an open committed booking and a superseded booking.
    let done = id();
    sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,due_on,arrangement_status,performed_on,facility,pre_hb,transfused_group,quantity,unit,actual_donor_id,reaction,next_due_on) VALUES(?,'2026-06-01T00:00:00Z','2026-06-01T00:00:00Z',?,?,'2026-06-01','blood_arranged','2026-06-01','Synthetic Centre',7.5,'A+',1,'units',?,'none','2026-07-01')")
        .bind(&done).bind(&admin).bind(&children[0]).bind(&donors[0]).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,due_on,arrangement_status,assigned_donor_id) VALUES(?,'2026-06-02T00:00:00Z','2026-06-02T00:00:00Z',?,?,'2026-07-01','donor_committed',?)")
        .bind(id()).bind(&admin).bind(&children[0]).bind(&donors[0]).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,deleted_at,patient_id,due_on,arrangement_status) VALUES(?,'2026-05-01T00:00:00Z','2026-05-02T00:00:00Z',?,'2026-05-02T00:00:00Z',?,'2026-05-20','pending')")
        .bind(id()).bind(&admin).bind(&children[1]).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,due_on,arrangement_status) VALUES(?,'2026-05-03T00:00:00Z','2026-05-03T00:00:00Z',?,?,'2026-06-20','pending')")
        .bind(id()).bind(&admin).bind(&children[2]).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO blood_donations(id,created_at,updated_at,created_by,donor_id,donated_on,facility,transfusion_id) VALUES(?,'t','t',?,?,'2026-06-01','Synthetic Centre',?)")
        .bind(id()).bind(&admin).bind(&donors[0]).bind(&done).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO blood_donations(id,created_at,updated_at,created_by,donor_id,donated_on) VALUES(?,'t','t',?,?,'2026-06-01')")
        .bind(id()).bind(&admin).bind(&donors[1]).execute(&mut c).await.unwrap();
    // Labs: a CBC report with readings, an LFT/RFT category with metrics.
    let cbc: String = sqlx::query_scalar("SELECT id FROM lab_test_types WHERE name='CBC'")
        .fetch_one(&mut c)
        .await
        .unwrap();
    let report = id();
    sqlx::query("INSERT INTO lab_reports(id,created_at,updated_at,created_by,patient_id,test_type_id,test_date,lab_name) VALUES(?,'t','t',?,?,?,'2026-06-01','Synthetic Lab')")
        .bind(&report).bind(&admin).bind(&children[0]).bind(&cbc).execute(&mut c).await.unwrap();
    let metrics: Vec<String> =
        sqlx::query_scalar("SELECT id FROM lab_metrics WHERE test_type_id=? ORDER BY id")
            .bind(&cbc)
            .fetch_all(&mut c)
            .await
            .unwrap();
    for (i, m) in metrics.iter().enumerate() {
        sqlx::query("INSERT INTO lab_report_values(id,created_at,updated_at,created_by,report_id,metric_id,value) VALUES(?,'t','t',?,?,?,?)")
            .bind(id()).bind(&admin).bind(&report).bind(m).bind(i as f64 + 1.5).execute(&mut c).await.unwrap();
    }
    let lft = id();
    sqlx::query("INSERT INTO lab_test_types(id,created_at,updated_at,created_by,name) VALUES(?,'t','t',?,'LFT/RFT')").bind(&lft).bind(&admin).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO lab_metrics(id,created_at,updated_at,created_by,test_type_id,name,unit) VALUES(?,'t','t',?,?,'ALT','U/L')").bind(id()).bind(&admin).bind(&lft).execute(&mut c).await.unwrap();
    if used_lft_rft {
        sqlx::query("INSERT INTO lab_orders(id,created_at,updated_at,created_by,patient_id,test_type_id,due_on) VALUES(?,'t','t',?,?,?,'2026-07-01')").bind(id()).bind(&admin).bind(&children[0]).bind(&lft).execute(&mut c).await.unwrap();
    }
    sqlx::query("INSERT INTO lab_orders(id,created_at,updated_at,created_by,patient_id,test_type_id,due_on,report_id) VALUES(?,'t','t',?,?,?,'2026-06-01',?)").bind(id()).bind(&admin).bind(&children[0]).bind(&cbc).bind(&report).execute(&mut c).await.unwrap();
    // Money and staff: an account, the Salaries category, two staff, two months of attendance,
    // an approved and posted run, a draft run, a voided manual expense.
    let account = id();
    sqlx::query("INSERT INTO accounts(id,created_at,updated_at,created_by,name,kind) VALUES(?,'t','t',?,'Cash in Hand','cash_in_hand')").bind(&account).bind(&admin).execute(&mut c).await.unwrap();
    let salaries = id();
    sqlx::query("INSERT INTO expense_categories(id,created_at,updated_at,created_by,name,classification,zakat_allowed) VALUES(?,'t','t',?,'Salaries','administrative',0)").bind(&salaries).bind(&admin).execute(&mut c).await.unwrap();
    let mut staff = vec![];
    for n in 1..=2 {
        let s = id();
        sqlx::query("INSERT INTO staff(id,created_at,updated_at,created_by,staff_code,name,cnic,phone,address,designation,joined_on,status,base_paisa) VALUES(?,'t','t',?,?,?,?,'000','Synthetic','Clerk','2026-01-01','active',3000000)")
            .bind(&s).bind(&admin).bind(format!("STF-000{n}")).bind(format!("Synthetic Staff {n}")).bind(format!("000000000000{n}")).execute(&mut c).await.unwrap();
        staff.push(s);
    }
    let statuses = ["present", "absent", "paid_leave", "half_day"];
    for (si, s) in staff.iter().enumerate() {
        for month in ["2026-10", "2026-11"] {
            for day in 1..=28 {
                let deleted = (day == 28 && si == 1).then_some("2026-11-30T00:00:00Z");
                sqlx::query("INSERT INTO staff_attendance(id,created_at,updated_at,created_by,deleted_at,staff_id,work_date,status) VALUES(?,?,?,?,?,?,?,?)")
                    .bind(id()).bind(format!("{month}-{day:02}T08:00:00Z")).bind(format!("{month}-{day:02}T09:00:00Z")).bind(&admin).bind(deleted).bind(s).bind(format!("{month}-{day:02}")).bind(statuses[(day + si) % 4]).execute(&mut c).await.unwrap();
            }
        }
    }
    let approved = id();
    sqlx::query("INSERT INTO payroll_runs(id,created_at,updated_at,created_by,month,status,account_id,approved_by,approved_at) VALUES(?,'2026-11-01T00:00:00Z','2026-11-02T00:00:00Z',?,'2026-10','approved',?,?,'2026-11-02T00:00:00Z')").bind(&approved).bind(&admin).bind(&account).bind(&admin).execute(&mut c).await.unwrap();
    let draft = id();
    sqlx::query("INSERT INTO payroll_runs(id,created_at,updated_at,created_by,month,status,account_id) VALUES(?,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z',?,'2026-11','draft',?)").bind(&draft).bind(&admin).bind(&account).execute(&mut c).await.unwrap();
    for r in [&approved, &draft] {
        for s in &staff {
            sqlx::query("INSERT INTO payroll_items(id,created_at,updated_at,created_by,run_id,staff_id,base_paisa,allowance_paisa,deduction_paisa,advance_paisa) VALUES(?,'t','t',?,?,?,3000000,50000,10000,0)").bind(id()).bind(&admin).bind(r).bind(s).execute(&mut c).await.unwrap();
        }
    }
    sqlx::query("INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,account_id,fund,amount_paisa,category_id,payee,payroll_id) VALUES(?,'t','t',?,'EXP-2026-0001','2026-11-02','expense',?,'general',6080000,?,'Payroll 2026-10',?)").bind(id()).bind(&admin).bind(&account).bind(&salaries).bind(&approved).execute(&mut c).await.unwrap();
    let manual = id();
    sqlx::query("INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,account_id,fund,amount_paisa,category_id,payee) VALUES(?,'t','t',?,'EXP-2026-0002','2026-11-05','expense',?,'general',1000,?,'Synthetic Payee')").bind(&manual).bind(&admin).bind(&account).bind(&salaries).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO voucher_voids(id,created_at,updated_at,created_by,voucher_id,reason) VALUES(?,'t','t',?,?,'Synthetic mistake')").bind(id()).bind(&admin).bind(&manual).execute(&mut c).await.unwrap();
    let fs = thalas::core::storage::LocalFsStorage::new(dir.join("media"), &key).unwrap();
    use thalas::core::storage::StorageService;
    let owner: uuid::Uuid = admin.parse().unwrap();
    let obj = fs
        .stage(owner, "application/pdf", b"%PDF-synthetic")
        .unwrap();
    fs.commit(owner, &obj).unwrap();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,transfusion_id) VALUES(?,'t','t',?,?,?,?,?,'slip',?)").bind(obj.id.to_string()).bind(&admin).bind(format!("{owner}/{}.media", obj.id)).bind(&obj.sha256).bind(&obj.mime).bind(obj.bytes as i64).bind(&done).execute(&mut c).await.unwrap();
    c.close().await.unwrap();
    Legacy {
        path,
        key,
        admin,
        used_lft_rft,
    }
}

/// Count and an order-independent fingerprint of every row of `table`, over the columns it had in
/// 0.1.6 (`columns`), so rows are compared value by value before and after the upgrade.
async fn fingerprint<'c, E>(db: E, table: &str, columns: &[String]) -> (i64, String)
where
    E: sqlx::Executor<'c, Database = sqlx::Sqlite>,
{
    use sha2::{Digest, Sha256};
    let row = columns
        .iter()
        .map(|c| format!("quote(\"{c}\")"))
        .collect::<Vec<_>>()
        .join("||'|'||");
    let lines: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT {row} FROM \"{table}\" ORDER BY id"
    )))
    .fetch_all(db)
    .await
    .unwrap();
    (
        lines.len() as i64,
        hex::encode(Sha256::digest(lines.join("\n"))),
    )
}

async fn columns<'c, E>(db: E, table: &str) -> Vec<String>
where
    E: sqlx::Executor<'c, Database = sqlx::Sqlite>,
{
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT name FROM pragma_table_info('{table}') ORDER BY cid"
    )))
    .fetch_all(db)
    .await
    .unwrap()
}

async fn schema_objects<'c, E>(db: E, table: &str) -> Vec<String>
where
    E: sqlx::Executor<'c, Database = sqlx::Sqlite>,
{
    sqlx::query_scalar("SELECT type||' '||name FROM sqlite_master WHERE tbl_name=? AND name NOT LIKE 'sqlite_autoindex%' ORDER BY type,name")
        .bind(table)
        .fetch_all(db)
        .await
        .unwrap()
}

async fn upgrade_v016(legacy_cbc: bool, used_lft_rft: bool) {
    use sqlx::Connection;
    let dir = tempfile::tempdir().unwrap();
    let l = v016_clinic(dir.path(), legacy_cbc, used_lft_rft).await;
    // Everything recorded on the 0.1.6 file before the upgrade.
    let mut before = std::collections::BTreeMap::new();
    let mut c = v016_connection(&l.path, &l.key).await;
    for t in KEPT {
        let cols = columns(&mut c, t).await;
        let print = fingerprint(&mut c, t, &cols).await;
        assert!(print.0 > 0, "{t} must hold rows before the upgrade");
        before.insert(t, (cols, print));
    }
    let attendance_schema = schema_objects(&mut c, "staff_attendance").await;
    let audit_before: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs")
        .fetch_one(&mut c)
        .await
        .unwrap();
    c.close().await.unwrap();
    for pass in 0..2 {
        let pool = db::open(&l.path, &l.key).await.unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM _sqlx_migrations WHERE success=1")
                .fetch_one(&pool)
                .await
                .unwrap(),
            sqlx::migrate!().iter().count() as i64
        );
        for (t, (cols, print)) in &before {
            assert_eq!(
                &fingerprint(&pool, t, cols).await,
                print,
                "{t} changed on pass {pass}"
            );
        }
        assert_eq!(
            sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
                .fetch_one(&pool)
                .await
                .unwrap(),
            "ok"
        );
        assert!(sqlx::query("PRAGMA foreign_key_check")
            .fetch_optional(&pool)
            .await
            .unwrap()
            .is_none());
        // Rebuilt tables keep their indexes and triggers; payroll_runs swaps the month UNIQUE for
        // one_live_run; 017 adds the work_date index to attendance.
        let mut expected_attendance = attendance_schema.clone();
        expected_attendance.push("index ix_staff_attendance_work_date".into());
        expected_attendance.sort();
        assert_eq!(
            schema_objects(&pool, "staff_attendance").await,
            expected_attendance
        );
        assert_eq!(
            schema_objects(&pool, "blood_donations").await,
            [
                "index ix_blood_donations_donor_id",
                "index ix_blood_donations_replaced_by",
                "index ix_blood_donations_transfusion_id",
                "index one_live_donation",
                "table blood_donations",
                "trigger blood_donation_replace",
                "trigger no_delete_blood_donations"
            ]
        );
        assert_eq!(
            schema_objects(&pool, "payroll_runs").await,
            [
                "index ix_payroll_runs_account_id",
                "index ix_payroll_runs_approved_by",
                "index ix_payroll_runs_deleted_by",
                "index one_live_run",
                "table payroll_runs",
                "trigger no_delete_payroll_runs"
            ]
        );
        // Items and vouchers still join their runs.
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM payroll_items i JOIN payroll_runs r ON r.id=i.run_id"
            )
            .fetch_one(&pool)
            .await
            .unwrap(),
            4
        );
        assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM accounting_vouchers v JOIN payroll_runs r ON r.id=v.payroll_id WHERE r.status='approved'").fetch_one(&pool).await.unwrap(), 1);
        // New columns start empty; the seeded weekly off default is there.
        assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM transfusions WHERE cancelled_at IS NOT NULL OR cancelled_by IS NOT NULL OR cancel_reason IS NOT NULL").fetch_one(&pool).await.unwrap(), 0);
        assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM blood_donations WHERE replaced_by IS NOT NULL OR replace_reason IS NOT NULL").fetch_one(&pool).await.unwrap(), 0);
        assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM payroll_runs WHERE deleted_by IS NOT NULL OR delete_reason IS NOT NULL").fetch_one(&pool).await.unwrap(), 0);
        assert_eq!(
            sqlx::query_scalar::<_, String>(
                "SELECT value FROM clinic_settings WHERE key='weekly_off'"
            )
            .fetch_one(&pool)
            .await
            .unwrap(),
            "sunday"
        );
        // CBC reading order: Hb, WBC, Platelets, RBC, HCT / PCV, MCV, MCH, MCHC, then the clinic's own.
        let order: Vec<(String, i64)> = sqlx::query_as("SELECT m.name,m.display_order FROM lab_metrics m JOIN lab_test_types t ON t.id=m.test_type_id WHERE t.name='CBC' ORDER BY m.display_order,m.name").fetch_all(&pool).await.unwrap();
        let names: Vec<_> = order.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(
            &names[..8],
            [
                "Hb",
                "WBC",
                "Platelets",
                "RBC",
                "HCT / PCV",
                "MCV",
                "MCH",
                "MCHC"
            ]
        );
        assert_eq!(
            order[..8].iter().map(|(_, o)| *o).collect::<Vec<_>>(),
            (1..=8).collect::<Vec<_>>()
        );
        if legacy_cbc {
            assert_eq!(order.last().unwrap(), &("Retic count".to_string(), 1000));
        }
        // The empty legacy LFT/RFT category is retired with its unused metric; a used one stays.
        let (retired, metric_retired): (bool, bool) = sqlx::query_as("SELECT t.deleted_at IS NOT NULL,m.deleted_at IS NOT NULL FROM lab_test_types t JOIN lab_metrics m ON m.test_type_id=t.id WHERE t.name='LFT/RFT'").fetch_one(&pool).await.unwrap();
        assert_eq!(
            (retired, metric_retired),
            (!l.used_lft_rft, !l.used_lft_rft)
        );
        // Every change 010 made is audited by the first Super Admin; nothing is audited twice.
        let audited: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM audit_logs WHERE reason LIKE 'Migration 010:%' AND created_by=?",
        )
        .bind(&l.admin)
        .fetch_one(&pool)
        .await
        .unwrap();
        let total: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs")
            .fetch_one(&pool)
            .await
            .unwrap();
        // The upgrade writes only 010's audit rows; attachment checking runs after the window opens.
        let checks: Vec<String> = sqlx::query_scalar(
            "SELECT changes_json FROM audit_logs WHERE record_id='attachment-check' AND created_by=?",
        )
        .bind(thalas::core::SYSTEM_ACTOR)
        .fetch_all(&pool)
        .await
        .unwrap();
        assert!(checks.is_empty());
        assert_eq!(total - audit_before, audited);
        // 008 order to the reading order: RBC, HCT / PCV and MCV move; hand-made Hb and HCT also leave 1000.
        let expected_order_changes: i64 = if legacy_cbc { 4 } else { 3 };
        assert_eq!(
            audited,
            expected_order_changes + if l.used_lft_rft { 0 } else { 2 }
        );
        pool.close().await;
    }
    // One verified pre-migration snapshot for the single pending upgrade, none on the second start.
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
async fn upgrade_010_015_keeps_every_row_on_a_populated_016_clinic() {
    upgrade_v016(false, false).await;
}
#[tokio::test]
async fn upgrade_010_orders_hand_made_cbc_and_keeps_used_lft_rft() {
    upgrade_v016(true, true).await;
}

#[tokio::test]
async fn upgraded_schema_takes_new_codes_cancellations_and_a_second_live_run() {
    let dir = tempfile::tempdir().unwrap();
    let l = v016_clinic(dir.path(), false, false).await;
    let pool = db::open(&l.path, &l.key).await.unwrap();
    let staff: String = sqlx::query_scalar("SELECT id FROM staff ORDER BY staff_code LIMIT 1")
        .fetch_one(&pool)
        .await
        .unwrap();
    for (day, status) in [
        ("2026-12-25", "public_holiday"),
        ("2026-12-27", "weekly_off"),
    ] {
        sqlx::query("INSERT INTO staff_attendance(id,created_at,updated_at,created_by,staff_id,work_date,status) VALUES(?,'t','t',?,?,?,?)").bind(thalas::core::id()).bind(&l.admin).bind(&staff).bind(day).bind(status).execute(&pool).await.unwrap();
    }
    assert!(sqlx::query("INSERT INTO staff_attendance(id,created_at,updated_at,created_by,staff_id,work_date,status) VALUES(?,'t','t',?,?,'2026-12-26','holiday')").bind(thalas::core::id()).bind(&l.admin).bind(&staff).execute(&pool).await.is_err());
    assert!(sqlx::query("DELETE FROM staff_attendance")
        .execute(&pool)
        .await
        .is_err());
    // A second live run for a month is refused; after a soft delete with reason it is allowed.
    let account: String = sqlx::query_scalar("SELECT id FROM accounts")
        .fetch_one(&pool)
        .await
        .unwrap();
    let second = |id: String| {
        sqlx::query("INSERT INTO payroll_runs(id,created_at,updated_at,created_by,month,status,account_id) VALUES(?,'t','t',?,'2026-10','draft',?)").bind(id).bind(l.admin.clone()).bind(account.clone())
    };
    assert!(second(thalas::core::id()).execute(&pool).await.is_err());
    sqlx::query("UPDATE payroll_runs SET deleted_at='t',deleted_by=?,delete_reason='Synthetic undo' WHERE month='2026-10'").bind(&l.admin).execute(&pool).await.unwrap();
    second(thalas::core::id()).execute(&pool).await.unwrap();
    assert!(sqlx::query("DELETE FROM payroll_runs")
        .execute(&pool)
        .await
        .is_err());
    // A cancelled booking frees the one-open-booking rule and cannot be performed or uncancelled.
    let (booking, patient): (String, String) = sqlx::query_as(
        "SELECT id,patient_id FROM transfusions WHERE arrangement_status='donor_committed'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(sqlx::query("UPDATE transfusions SET cancelled_at='t',cancelled_by=?,cancel_reason='Booked by mistake' WHERE id=?").bind(&l.admin).bind(&booking).execute(&pool).await.is_err(), "a booking holding a donor cannot be cancelled");
    sqlx::query(
        "UPDATE transfusions SET arrangement_status='pending',assigned_donor_id=NULL WHERE id=?",
    )
    .bind(&booking)
    .execute(&pool)
    .await
    .unwrap();
    assert!(sqlx::query(
        "UPDATE transfusions SET cancelled_at='t',cancelled_by=?,cancel_reason='  ' WHERE id=?"
    )
    .bind(&l.admin)
    .bind(&booking)
    .execute(&pool)
    .await
    .is_err());
    sqlx::query("UPDATE transfusions SET cancelled_at='t',cancelled_by=?,cancel_reason='Booked by mistake' WHERE id=?").bind(&l.admin).bind(&booking).execute(&pool).await.unwrap();
    assert!(
        sqlx::query("UPDATE transfusions SET cancelled_at=NULL WHERE id=?")
            .bind(&booking)
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(sqlx::query("UPDATE transfusions SET performed_on='2026-07-01',facility='x',transfused_group='A+',quantity=1,unit='units' WHERE id=?").bind(&booking).execute(&pool).await.is_err());
    sqlx::query("INSERT INTO transfusions(id,created_at,updated_at,created_by,patient_id,due_on,arrangement_status) VALUES(?,'t','t',?,?,'2026-08-01','pending')").bind(thalas::core::id()).bind(&l.admin).bind(&patient).execute(&pool).await.unwrap();
    // A replaced donation must be soft deleted with a reason.
    let (old, donor): (String, String) =
        sqlx::query_as("SELECT id,donor_id FROM blood_donations WHERE transfusion_id IS NULL")
            .fetch_one(&pool)
            .await
            .unwrap();
    let new = thalas::core::id();
    sqlx::query("INSERT INTO blood_donations(id,created_at,updated_at,created_by,donor_id,donated_on) VALUES(?,'t','t',?,?,'2026-06-02')").bind(&new).bind(&l.admin).bind(&donor).execute(&pool).await.unwrap();
    assert!(sqlx::query(
        "UPDATE blood_donations SET replaced_by=?,replace_reason='Wrong donor' WHERE id=?"
    )
    .bind(&new)
    .bind(&old)
    .execute(&pool)
    .await
    .is_err());
    sqlx::query("UPDATE blood_donations SET deleted_at='t',replaced_by=?,replace_reason='Wrong donor' WHERE id=?").bind(&new).bind(&old).execute(&pool).await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "ok"
    );
    assert!(sqlx::query("PRAGMA foreign_key_check")
        .fetch_optional(&pool)
        .await
        .unwrap()
        .is_none());
    pool.close().await;
}

/// 017 on a 0.1.7 clinic (001-016) that already moved a donation between donors: every row and
/// link is kept, the moved-away row no longer blocks its donor and date, two live donations of one
/// donor on one day are still refused, and the new indexes serve the month and visit lists.
#[tokio::test]
async fn upgrade_017_frees_replaced_donations_and_keeps_every_row() {
    use sqlx::{migrate::Migrate, Connection};
    use thalas::core::id;
    let dir = tempfile::tempdir().unwrap();
    let l = v016_clinic(dir.path(), false, false).await;
    let mut c = v016_connection(&l.path, &l.key).await;
    let all: Vec<_> = sqlx::migrate!().iter().cloned().collect();
    for m in all.iter().skip(9).take(7) {
        c.apply("_sqlx_migrations", m).await.unwrap();
    }
    assert_eq!(
        c.list_applied_migrations("_sqlx_migrations")
            .await
            .unwrap()
            .len(),
        16
    );
    let donors: Vec<String> = sqlx::query_scalar("SELECT id FROM blood_donors ORDER BY name")
        .fetch_all(&mut c)
        .await
        .unwrap();
    // Donor 1 gave on 1 Aug; staff moved it to donor 2 (014), so donor 1's row is soft deleted.
    let (moved, kept) = (id(), id());
    sqlx::query("INSERT INTO blood_donations(id,created_at,updated_at,created_by,donor_id,donated_on,notes) VALUES(?,'t','t',?,?,'2026-08-01','Synthetic')").bind(&moved).bind(&l.admin).bind(&donors[0]).execute(&mut c).await.unwrap();
    sqlx::query("INSERT INTO blood_donations(id,created_at,updated_at,created_by,donor_id,donated_on,notes) VALUES(?,'t','t',?,?,'2026-08-01','Synthetic')").bind(&kept).bind(&l.admin).bind(&donors[1]).execute(&mut c).await.unwrap();
    sqlx::query("UPDATE blood_donations SET deleted_at='t2',replaced_by=?,replace_reason='Wrong donor' WHERE id=?").bind(&kept).bind(&moved).execute(&mut c).await.unwrap();
    // Before 017 the old row still holds donor 1 and 1 Aug.
    let mut probe = c.begin().await.unwrap();
    assert!(sqlx::query("INSERT INTO blood_donations(id,created_at,updated_at,created_by,donor_id,donated_on) VALUES(?,'t','t',?,?,'2026-08-01')").bind(id()).bind(&l.admin).bind(&donors[0]).execute(&mut *probe).await.is_err());
    probe.rollback().await.unwrap();
    let cols = columns(&mut c, "blood_donations").await;
    let before = fingerprint(&mut c, "blood_donations", &cols).await;
    assert_eq!(before.0, 4);
    c.close().await.unwrap();

    let pool = db::open(&l.path, &l.key).await.unwrap();
    assert_eq!(fingerprint(&pool, "blood_donations", &cols).await, before);
    assert_eq!(columns(&pool, "blood_donations").await, cols);
    let link: Option<String> =
        sqlx::query_scalar("SELECT b.id FROM blood_donations a JOIN blood_donations b ON b.id=a.replaced_by WHERE a.id=?")
            .bind(&moved)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(link.as_deref(), Some(kept.as_str()));
    // A -> B -> A: donor 2's row moves back to donor 1 on the same date.
    let back = id();
    sqlx::query("INSERT INTO blood_donations(id,created_at,updated_at,created_by,donor_id,donated_on) VALUES(?,'t','t',?,?,'2026-08-01')").bind(&back).bind(&l.admin).bind(&donors[0]).execute(&pool).await.unwrap();
    sqlx::query("UPDATE blood_donations SET deleted_at='t3',replaced_by=?,replace_reason='Back to the first donor' WHERE id=?").bind(&back).bind(&kept).execute(&pool).await.unwrap();
    // Still one live donation per donor per day, and still no deletes or second replacement.
    assert!(sqlx::query("INSERT INTO blood_donations(id,created_at,updated_at,created_by,donor_id,donated_on) VALUES(?,'t','t',?,?,'2026-08-01')").bind(id()).bind(&l.admin).bind(&donors[0]).execute(&pool).await.is_err());
    assert!(sqlx::query("DELETE FROM blood_donations")
        .execute(&pool)
        .await
        .is_err());
    assert!(
        sqlx::query("UPDATE blood_donations SET replaced_by=? WHERE id=?")
            .bind(&back)
            .bind(&moved)
            .execute(&pool)
            .await
            .is_err()
    );
    assert_eq!(
        sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "ok"
    );
    assert!(sqlx::query("PRAGMA foreign_key_check")
        .fetch_optional(&pool)
        .await
        .unwrap()
        .is_none());
    // The visit list order and the month of attendance use the new indexes, without a sort.
    let plan = |sql: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query_as::<_, (i64, i64, i64, String)>(sqlx::AssertSqlSafe(format!(
                "EXPLAIN QUERY PLAN {sql}"
            )))
            .fetch_all(&pool)
            .await
            .unwrap()
            .into_iter()
            .map(|r| r.3)
            .collect::<Vec<_>>()
            .join("; ")
        }
    };
    let visits = plan("SELECT * FROM transfusions WHERE deleted_at IS NULL ORDER BY coalesce(performed_on,due_on) DESC,created_at DESC,id LIMIT 51").await;
    assert!(
        visits.contains("ix_transfusions_clinical_day") && !visits.contains("TEMP B-TREE"),
        "{visits}"
    );
    let month = plan("SELECT * FROM staff_attendance WHERE deleted_at IS NULL AND work_date BETWEEN '2026-11'||'-01' AND '2026-11'||'-31'").await;
    assert!(month.contains("ix_staff_attendance_work_date"), "{month}");
    pool.close().await;
}

/// 018 on a 0.1.9 clinic (001-017) with clinic settings saved: every setting row is kept byte for
/// byte, the three new keys are accepted, unknown keys are still refused, deletes are still
/// refused, and an open booking takes an arrival and a start but never a start alone.
#[tokio::test]
async fn upgrade_018_keeps_clinic_settings_and_adds_visit_times() {
    use sqlx::{migrate::Migrate, Connection};
    let dir = tempfile::tempdir().unwrap();
    let l = v016_clinic(dir.path(), false, false).await;
    let mut c = v016_connection(&l.path, &l.key).await;
    let all: Vec<_> = sqlx::migrate!().iter().cloned().collect();
    for m in all.iter().skip(9).take(8) {
        c.apply("_sqlx_migrations", m).await.unwrap();
    }
    assert_eq!(
        c.list_applied_migrations("_sqlx_migrations")
            .await
            .unwrap()
            .len(),
        17
    );
    sqlx::query("INSERT INTO clinic_settings(key,value,updated_at,updated_by) VALUES('hb_reference_g_dl','9','t',?)")
        .bind(&l.admin).execute(&mut c).await.unwrap();
    const ROWS: &str = "SELECT key||'|'||value||'|'||updated_at||'|'||updated_by FROM clinic_settings ORDER BY key";
    let before: Vec<String> = sqlx::query_scalar(ROWS).fetch_all(&mut c).await.unwrap();
    assert_eq!(before.len(), 2);
    c.close().await.unwrap();

    let pool = db::open(&l.path, &l.key).await.unwrap();
    let after: Vec<String> = sqlx::query_scalar(ROWS).fetch_all(&pool).await.unwrap();
    assert_eq!(after, before);
    for k in [
        "hb_target_low_g_dl",
        "hb_target_high_g_dl",
        "ferritin_every_months",
    ] {
        sqlx::query(
            "INSERT INTO clinic_settings(key,value,updated_at,updated_by) VALUES(?,'1','t',?)",
        )
        .bind(k)
        .bind(&l.admin)
        .execute(&pool)
        .await
        .unwrap();
    }
    assert!(sqlx::query(
        "INSERT INTO clinic_settings(key,value,updated_at,updated_by) VALUES('pay_day','1','t',?)"
    )
    .bind(&l.admin)
    .execute(&pool)
    .await
    .is_err());
    assert!(sqlx::query("DELETE FROM clinic_settings")
        .execute(&pool)
        .await
        .is_err());
    let t: Option<String> = sqlx::query_scalar("SELECT id FROM transfusions WHERE performed_on IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL LIMIT 1")
        .fetch_optional(&pool).await.unwrap();
    if let Some(t) = t {
        assert!(
            sqlx::query("UPDATE transfusions SET started_at='s' WHERE id=?")
                .bind(&t)
                .execute(&pool)
                .await
                .is_err()
        );
        sqlx::query("UPDATE transfusions SET arrived_at='a',started_at='s' WHERE id=?")
            .bind(&t)
            .execute(&pool)
            .await
            .unwrap();
    }
    for col in ["arrived_at", "started_at", "donor_arrived_at"] {
        assert!(columns(&pool, "transfusions")
            .await
            .iter()
            .any(|c| c == col));
    }
    assert_eq!(
        sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "ok"
    );
    pool.close().await;
}

/// Review loop 2 #12: a pending-check marker that cannot be written is recorded in the audit log.
#[tokio::test]
async fn unwritable_check_marker_is_audited() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("thalas.db");
    let key = "ab".repeat(32);
    let pool = db::open(&path, &key).await.unwrap();
    // A folder where the marker file should go: writing it fails on every platform.
    let marker = dir.path().join("marker-is-a-folder");
    std::fs::create_dir(&marker).unwrap();
    db::mark_check_due(&pool, &marker).await.unwrap();
    let (reason, error): (String, String) = sqlx::query_as(
        "SELECT reason,json_extract(changes_json,'$.error') FROM audit_logs WHERE record_id=?",
    )
    .bind(db::MEDIA_CHECK_RECORD)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(reason.contains("could not be marked as due"));
    assert!(!error.is_empty());
    // A writable marker leaves no audit line.
    db::mark_check_due(&pool, &dir.path().join("attachment-check.pending"))
        .await
        .unwrap();
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE record_id=?")
        .bind(db::MEDIA_CHECK_RECORD)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);
}
