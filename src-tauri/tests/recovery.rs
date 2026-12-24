//! File-backed restore recovery: interruption at every journal step, repeated
//! recovery, contention and unsafe staged data. Synthetic clinics in temp dirs only.
use axum::{
    body::{to_bytes, Body},
    http::Request,
    Router,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
};
use thalas::{
    core::{
        backup::{self, archive, Config, JournalFs, Moving, OsJournal},
        db,
        storage::{verify_manifest, LocalFsStorage, StorageService},
    },
    App,
};
use tower::ServiceExt;

const FILES: [&str; 4] = ["clinic.db-wal", "clinic.db-shm", "media", "clinic.db"];
type Tree = BTreeMap<PathBuf, Vec<u8>>;

async fn call(router: &Router, setup: &str, token: &str, path: &str, data: Value) -> Value {
    let req = Request::builder()
        .uri(format!("/api/v1/{path}"))
        .method("POST")
        .header("host", "localhost")
        .header("x-setup", setup)
        .header("authorization", format!("Bearer {token}"))
        .header("idempotency-key", thalas::core::id())
        .header("content-type", "application/json")
        .body(Body::from(data.to_string()))
        .unwrap();
    let r = router.clone().oneshot(req).await.unwrap();
    let status = r.status();
    let body = to_bytes(r.into_body(), 1_000_000).await.unwrap();
    assert!(status.is_success(), "{path} {status}");
    serde_json::from_slice::<Value>(&body).unwrap()["data"].clone()
}

struct Clinic {
    pool: sqlx::SqlitePool,
    admin: String,
    audits: i64,
}

/// A small synthetic clinic: one admin with an open session, a location, a
/// patient and `docs` linked documents, the last two with identical bytes.
async fn clinic(root: &Path, key: &str, label: &str, docs: usize) -> Clinic {
    fs::create_dir_all(root).unwrap();
    let pool = db::open(&root.join("clinic.db"), key).await.unwrap();
    let app = App::new(
        pool.clone(),
        LocalFsStorage::new(root.join("media"), key).unwrap(),
    );
    let setup = app.setup.clone();
    let router = thalas::router(app, "localhost".into(), "http://localhost:5173");
    let login = json!({"username":"staff","password":"synthetic-1234"});
    let mut admin = login.clone();
    admin["role"] = json!("super_admin");
    call(&router, &setup, "", "setup", admin).await;
    let token = call(&router, &setup, "", "auth/login", login).await["token"]
        .as_str()
        .unwrap()
        .to_owned();
    let d = call(
        &router,
        &setup,
        &token,
        "districts",
        json!({ "name": label }),
    )
    .await;
    let t = call(
        &router,
        &setup,
        &token,
        "tehsils",
        json!({"name":"T","district_id":d["id"]}),
    )
    .await;
    let v = call(
        &router,
        &setup,
        &token,
        "villages",
        json!({"name":"V","tehsil_id":t["id"]}),
    )
    .await;
    let body = json!({"patient":{"full_name":"Demo Child","dob":"2018-05-01","gender":"female","blood_group":"A+","address":"Synthetic","village_id":v["id"],"phone":"0300-0000000","lifecycle_status":"active","status_date":"2025-01-01","diagnosis":"Synthetic"},"family":{"father_name":"Demo Father","father_cnic":"00000-0000000-0","father_alive":true,"members":4,"earners":1,"affected_children":2,"housing":"rented","tier":"partial","income_paisa":10000},"support":{"effective_on":"2025-01-01","reason":"Initial","free_medicines":true,"free_lab_tests":false,"blood_transfusion_support":true,"financial_assistance":false},"media_ids":[]});
    let patient = call(&router, &setup, &token, "patients", body).await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let admin: String = sqlx::query_scalar("SELECT id FROM users WHERE username='staff'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let store = LocalFsStorage::new(root.join("media"), key).unwrap();
    let repeated = [b"%PDF-".as_slice(), &rand::random::<[u8; 32]>()].concat();
    for i in 0..docs {
        let data = if i + 2 >= docs {
            repeated.clone()
        } else {
            [
                format!("%PDF-{label}-{i}-").as_bytes(),
                &rand::random::<[u8; 32]>(),
            ]
            .concat()
        };
        add_document(&pool, &store, &admin, &patient, &data).await;
    }
    let audits = count(&pool, "SELECT count(*) FROM audit_logs").await;
    Clinic {
        pool,
        admin,
        audits,
    }
}

async fn add_document(
    pool: &sqlx::SqlitePool,
    store: &LocalFsStorage,
    admin: &str,
    patient: &str,
    data: &[u8],
) {
    let owner: uuid::Uuid = admin.parse().unwrap();
    let obj = store.stage(owner, "application/pdf", data).unwrap();
    store.commit(owner, &obj).unwrap();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,patient_id) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,'identity',?8)")
        .bind(obj.id.to_string()).bind(thalas::core::now()).bind(admin)
        .bind(format!("{owner}/{}.media", obj.id)).bind(&obj.sha256).bind(&obj.mime)
        .bind(obj.bytes as i64).bind(patient)
        .execute(pool).await.unwrap();
}

async fn count(pool: &sqlx::SqlitePool, sql: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql.to_owned()))
        .fetch_one(pool)
        .await
        .unwrap()
}

fn tree(dir: &Path) -> Tree {
    fn walk(base: &Path, dir: &Path, out: &mut Tree) {
        for e in fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(base, &p, out)
            } else {
                out.insert(p.strip_prefix(base).unwrap().into(), fs::read(&p).unwrap());
            }
        }
    }
    let mut out = Tree::new();
    if dir.is_dir() {
        walk(dir, dir, &mut out);
    }
    out
}

/// The clinic files directly under `root`: database, sidecars and media.
fn live(root: &Path) -> Tree {
    tree(root)
        .into_iter()
        .filter(|(p, _)| {
            let first = p.components().next().unwrap().as_os_str().to_str().unwrap();
            FILES.contains(&first)
        })
        .collect()
}

fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for e in fs::read_dir(from).unwrap().flatten() {
        let p = e.path();
        let dest = to.join(e.file_name());
        if p.is_dir() {
            copy_dir(&p, &dest)
        } else {
            fs::copy(&p, &dest).unwrap();
        }
    }
}

/// Simulates power loss: the chosen step and every later file operation fail
/// without touching the disk, so no in-process rollback can run either.
struct Crash {
    at: usize,
    steps: AtomicUsize,
    dead: AtomicBool,
}
impl Crash {
    fn new(at: usize) -> Self {
        Self {
            at,
            steps: AtomicUsize::new(0),
            dead: AtomicBool::new(false),
        }
    }
    fn step(&self) -> io::Result<()> {
        let i = self.steps.fetch_add(1, Ordering::SeqCst);
        if self.dead.load(Ordering::SeqCst) || i == self.at {
            self.dead.store(true, Ordering::SeqCst);
            return Err(io::Error::other("power lost"));
        }
        Ok(())
    }
    fn crashed(&self) -> bool {
        self.dead.load(Ordering::SeqCst)
    }
}
impl JournalFs for Crash {
    fn rename<'a>(&'a self, from: &'a Path, to: &'a Path) -> Moving<'a> {
        match self.step() {
            Ok(()) => OsJournal.rename(from, to),
            Err(e) => Box::pin(async move { Err(e) }),
        }
    }
    fn create_dir(&self, path: &Path) -> io::Result<()> {
        self.step()?;
        OsJournal.create_dir(path)
    }
    fn mark(&self, path: &Path) -> io::Result<()> {
        self.step()?;
        OsJournal.mark(path)
    }
    fn transient(&self, _: &io::Error) -> bool {
        false
    }
}

/// Every rename meets a Windows sharing violation on its first attempts.
struct Busy {
    failures: usize,
    seen: std::sync::Mutex<BTreeMap<(PathBuf, PathBuf), usize>>,
}
impl JournalFs for Busy {
    fn rename<'a>(&'a self, from: &'a Path, to: &'a Path) -> Moving<'a> {
        let mut seen = self.seen.lock().unwrap();
        let n = seen.entry((from.into(), to.into())).or_default();
        *n += 1;
        if *n <= self.failures {
            return Box::pin(async { Err(io::Error::from_raw_os_error(32)) });
        }
        OsJournal.rename(from, to)
    }
    fn create_dir(&self, path: &Path) -> io::Result<()> {
        OsJournal.create_dir(path)
    }
    fn mark(&self, path: &Path) -> io::Result<()> {
        OsJournal.mark(path)
    }
    fn transient(&self, e: &io::Error) -> bool {
        backup::sharing_conflict(e.raw_os_error())
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Outcome {
    Original,
    Restored,
}

struct Expect {
    files: Tree,
    label: &'static str,
    other_label: &'static str,
    open_sessions: i64,
    audits: i64,
    documents: usize,
    /// Compare the database files byte for byte (never opened since copied).
    exact: bool,
    /// The staged database is deliberately unreadable or keyed for another clinic.
    damaged: bool,
}

struct Fixture {
    _dir: tempfile::TempDir,
    ctx: Config,
    source_key: String,
    /// Destination clinic with committed rows still in its WAL.
    with_sidecars: PathBuf,
    /// Destination clinic after a clean close, without WAL or SHM files.
    without_sidecars: PathBuf,
    staged: PathBuf,
    original_wal: Expect,
    original_plain: Expect,
    restored: Expect,
}

async fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().to_owned();
    let recovery: [u8; 32] = rand::random();
    let source_key = "a1".repeat(32);
    let dest_key = "d4".repeat(32);
    // Source clinic and its archive on a drive.
    let src = clinic(&base.join("source"), &source_key, "Source Clinic", 4).await;
    let src_ctx = Config {
        root: base.join("source"),
        db_key: source_key.clone(),
        recovery,
    };
    let path = base.join("drive").join("manual.thalas");
    fs::create_dir(base.join("drive")).unwrap();
    archive::create(&src.pool, &src_ctx, path.clone())
        .await
        .unwrap();
    db::close(src.pool.clone()).await;
    // Destination clinic, copied while its last commit is only in the WAL.
    let dest_root = base.join("dest");
    let dest = clinic(&dest_root, &dest_key, "Destination Clinic", 3).await;
    let mut conn = dest.pool.acquire().await.unwrap();
    sqlx::query("PRAGMA wal_autocheckpoint=0")
        .execute(&mut *conn)
        .await
        .unwrap();
    sqlx::query("INSERT INTO districts(id,created_at,updated_at,created_by,name) VALUES(?1,?2,?2,?3,'Destination WAL row')")
        .bind(thalas::core::id()).bind(thalas::core::now()).bind(&dest.admin)
        .execute(&mut *conn).await.unwrap();
    let with_sidecars = base.join("tpl-sidecars");
    fs::create_dir(&with_sidecars).unwrap();
    for name in FILES {
        let p = dest_root.join(name);
        if p.is_dir() {
            copy_dir(&p, &with_sidecars.join(name))
        } else {
            fs::copy(&p, with_sidecars.join(name)).unwrap();
        }
    }
    assert!(
        fs::metadata(with_sidecars.join("clinic.db-wal"))
            .unwrap()
            .len()
            > 0
    );
    drop(conn);
    db::close(dest.pool.clone()).await;
    for sidecar in ["clinic.db-wal", "clinic.db-shm"] {
        // A clean close checkpoints the WAL, so any leftover is empty history.
        let _ = fs::remove_file(dest_root.join(sidecar));
    }
    let without_sidecars = base.join("tpl-plain");
    copy_dir(&dest_root, &without_sidecars);
    // The archive staged for the destination key, as restore verification leaves it.
    let ctx = Config {
        root: base.join("scratch"),
        db_key: dest_key,
        recovery,
    };
    fs::create_dir(&ctx.root).unwrap();
    let staged = archive::stage(path, recovery, &ctx).await.unwrap().keep();
    let original = |files: Tree| Expect {
        files,
        label: "Destination Clinic",
        other_label: "Source Clinic",
        open_sessions: 1,
        audits: dest.audits,
        documents: 3,
        exact: true,
        damaged: false,
    };
    Fixture {
        original_wal: original(live(&with_sidecars)),
        original_plain: original(live(&without_sidecars)),
        restored: Expect {
            files: live(&staged),
            label: "Source Clinic",
            other_label: "Destination Clinic",
            open_sessions: 0,
            audits: src.audits,
            documents: 4,
            exact: false,
            damaged: false,
        },
        _dir: dir,
        ctx,
        source_key,
        with_sidecars,
        without_sidecars,
        staged,
    }
}

impl Fixture {
    /// A fresh clinic root with the staged restore waiting at `pending-restore`.
    fn prepare(&self, template: &Path, staged: &Path) -> Config {
        let root = self._dir.path().join(format!("run-{}", thalas::core::id()));
        copy_dir(template, &root);
        copy_dir(staged, &root.join("pending-restore"));
        Config {
            root,
            ..self.ctx.clone()
        }
    }
    fn expect(&self, template: &Path, outcome: Outcome) -> (&Expect, &Expect) {
        let original = if template == self.with_sidecars {
            &self.original_wal
        } else {
            &self.original_plain
        };
        match outcome {
            Outcome::Original => (original, &self.restored),
            Outcome::Restored => (&self.restored, original),
        }
    }
}

/// Exactly one complete clinic is live. The other copy survives byte for byte
/// in recovery evidence, and nothing is left half applied.
async fn verify(ctx: &Config, live_copy: &Expect, evidence: &Expect, source_key: &str, note: &str) {
    let root = &ctx.root;
    assert!(!root.join("pending-restore").exists(), "{note}");
    assert!(!root.join("restore-journal").exists(), "{note}");
    // A copy that was never opened stays byte for byte, sidecars included. The
    // staged copy is opened for verification after the swap, which folds its
    // WAL into the database, so its database is checked by content instead.
    let now = live(root);
    let wanted = |t: &Tree| -> Tree {
        t.iter()
            .filter(|(p, _)| live_copy.exact || p.starts_with("media"))
            .map(|(p, b)| (p.clone(), b.clone()))
            .collect()
    };
    assert_eq!(
        wanted(&now).keys().collect::<Vec<_>>(),
        wanted(&live_copy.files).keys().collect::<Vec<_>>(),
        "{note}"
    );
    assert!(
        wanted(&now) == wanted(&live_copy.files),
        "{note}: live bytes differ"
    );
    let prefix = if live_copy.label == "Source Clinic" {
        "before-restore-"
    } else {
        "rejected-"
    };
    let mut places = vec![];
    for e in fs::read_dir(root).unwrap().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with(prefix) {
            places.push(e.path().join("staged"));
            places.push(e.path());
        }
    }
    for (rel, bytes) in &evidence.files {
        if !evidence.exact && !rel.starts_with("media") {
            continue;
        }
        assert!(
            places
                .iter()
                .any(|p| fs::read(p.join(rel)).is_ok_and(|b| &b == bytes)),
            "{note}: evidence {rel:?} missing"
        );
    }
    if !evidence.exact {
        let mut found = false;
        for place in &places {
            let copy = place.join("clinic.db");
            if copy.exists() && db::inspect(&copy, &ctx.db_key).await.is_ok() {
                let pool = db::open(&copy, &ctx.db_key).await.unwrap();
                let sql = format!(
                    "SELECT count(*) FROM districts WHERE name='{}'",
                    evidence.label
                );
                found |= count(&pool, &sql).await == 1;
                db::close(pool).await;
            }
        }
        assert!(
            found || evidence.damaged,
            "{note}: staged database evidence missing"
        );
    }
    let dbfile = root.join("clinic.db");
    assert!(db::inspect(&dbfile, source_key).await.is_err(), "{note}");
    let rows = db::inspect(&dbfile, &ctx.db_key)
        .await
        .unwrap_or_else(|e| panic!("{note}: {e}"));
    assert_eq!(rows.len(), live_copy.documents, "{note}");
    let pool = db::open(&dbfile, &ctx.db_key).await.unwrap();
    for (sql, value) in [
        (
            format!(
                "SELECT count(*) FROM districts WHERE name='{}'",
                live_copy.label
            ),
            1,
        ),
        (
            format!(
                "SELECT count(*) FROM districts WHERE name='{}'",
                evidence.label
            ),
            0,
        ),
        (
            "SELECT count(*) FROM sessions WHERE revoked_at IS NULL".into(),
            live_copy.open_sessions,
        ),
        ("SELECT count(*) FROM audit_logs".into(), live_copy.audits),
    ] {
        assert_eq!(count(&pool, &sql).await, value, "{note}: {sql}");
    }
    assert_ne!(live_copy.label, live_copy.other_label);
    if live_copy.label == "Destination Clinic" {
        assert_eq!(
            count(
                &pool,
                "SELECT count(*) FROM districts WHERE name='Destination WAL row'"
            )
            .await,
            1,
            "{note}: WAL rows travel with their database"
        );
    }
    verify_manifest(&pool, root.join("media"), &ctx.db_key)
        .await
        .unwrap();
    db::close(pool).await;
    let store = LocalFsStorage::new(root.join("media"), &ctx.db_key).unwrap();
    for row in rows {
        let obj = row.object().unwrap();
        store.open(obj.owner, &obj).unwrap();
    }
}

fn expected_after_crash(root: &Path) -> Outcome {
    let journal = root.join("restore-journal");
    if journal.exists() && !journal.join("applied").exists() {
        Outcome::Original
    } else {
        Outcome::Restored
    }
}

#[tokio::test]
async fn interrupted_restore_recovers_twice_at_every_journal_step() {
    let f = fixture().await;
    let mut runs = 0;
    for template in [&f.with_sidecars, &f.without_sidecars] {
        let mut at = 0;
        loop {
            let ctx = f.prepare(template, &f.staged);
            let crash = Crash::new(at);
            let first = backup::recover_with(&ctx, &crash).await;
            if !crash.crashed() {
                // Past the last step: the uninterrupted run applies the restore.
                first.unwrap();
                let (a, b) = f.expect(template, Outcome::Restored);
                verify(&ctx, a, b, &f.source_key, "uninterrupted").await;
                break;
            }
            assert!(first.is_err());
            let outcome = expected_after_crash(&ctx.root);
            // Interrupt the next startup's recovery as well, at each of its steps.
            if ctx.root.join("restore-journal").exists() {
                let mut again = 0;
                loop {
                    let nested = Config {
                        root: f._dir.path().join(format!("nested-{}", thalas::core::id())),
                        ..ctx.clone()
                    };
                    copy_dir(&ctx.root, &nested.root);
                    let crash = Crash::new(again);
                    let second = backup::recover_with(&nested, &crash).await;
                    let interrupted = crash.crashed();
                    assert_eq!(second.is_err(), interrupted);
                    for _ in 0..2 {
                        backup::recover(&nested).await.unwrap();
                    }
                    let (a, b) = f.expect(template, outcome);
                    verify(
                        &nested,
                        a,
                        b,
                        &f.source_key,
                        &format!("step {at} then {again}"),
                    )
                    .await;
                    runs += 1;
                    if !interrupted {
                        break;
                    }
                    again += 1;
                }
            }
            for _ in 0..2 {
                backup::recover(&ctx).await.unwrap();
            }
            let (a, b) = f.expect(template, outcome);
            verify(&ctx, a, b, &f.source_key, &format!("step {at} {outcome:?}")).await;
            runs += 1;
            at += 1;
        }
        // Journal creation, four moves out, four moves in, commit and finish.
        assert!(at >= 10, "{at} steps");
    }
    assert!(runs > 40, "{runs} runs");
}

#[tokio::test]
async fn restore_completes_through_temporary_sharing_violations() {
    let f = fixture().await;
    for template in [&f.with_sidecars, &f.without_sidecars] {
        let ctx = f.prepare(template, &f.staged);
        let busy = Busy {
            failures: 3,
            seen: Default::default(),
        };
        backup::recover_with(&ctx, &busy).await.unwrap();
        assert!(busy.seen.lock().unwrap().values().all(|n| *n > 3));
        let (a, b) = f.expect(template, Outcome::Restored);
        verify(&ctx, a, b, &f.source_key, "contention").await;
    }
}

#[tokio::test]
async fn unsafe_staged_data_rolls_back_and_keeps_both_copies() {
    let f = fixture().await;
    let media_file = |root: &Path| {
        tree(&root.join("media"))
            .into_keys()
            .next()
            .map(|rel| root.join("media").join(rel))
            .unwrap()
    };
    // Staged for another destination key, damaged media, missing media.
    let foreign = {
        let ctx = Config {
            db_key: "e7".repeat(32),
            ..f.ctx.clone()
        };
        let path = f._dir.path().join("drive").join("manual.thalas");
        archive::stage(path, ctx.recovery, &ctx)
            .await
            .unwrap()
            .keep()
    };
    let damaged = f._dir.path().join("damaged");
    copy_dir(&f.staged, &damaged);
    let file = media_file(&damaged);
    let mut bytes = fs::read(&file).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    fs::write(&file, bytes).unwrap();
    let missing = f._dir.path().join("missing");
    copy_dir(&f.staged, &missing);
    fs::remove_file(media_file(&missing)).unwrap();
    let broken_db = f._dir.path().join("broken-db");
    copy_dir(&f.staged, &broken_db);
    fs::write(broken_db.join("clinic.db"), b"not a database").unwrap();
    for (name, staged) in [
        ("foreign key", &foreign),
        ("damaged media", &damaged),
        ("missing media", &missing),
        ("damaged database", &broken_db),
    ] {
        for template in [&f.with_sidecars, &f.without_sidecars] {
            let ctx = f.prepare(template, staged);
            assert!(backup::recover(&ctx).await.is_err(), "{name}");
            backup::recover(&ctx).await.unwrap();
            let (original, _) = f.expect(template, Outcome::Original);
            let mut evidence = f.expect(template, Outcome::Restored).0.clone_shape();
            evidence.files = live(staged);
            evidence.damaged = matches!(name, "foreign key" | "damaged database");
            if evidence.damaged {
                // Never opened: the whole staged copy must survive unchanged.
                evidence.exact = true;
            }
            verify(&ctx, original, &evidence, &f.source_key, name).await;
        }
    }
}

impl Expect {
    fn clone_shape(&self) -> Expect {
        Expect {
            files: Tree::new(),
            label: self.label,
            other_label: self.other_label,
            open_sessions: self.open_sessions,
            audits: self.audits,
            documents: self.documents,
            exact: self.exact,
            damaged: self.damaged,
        }
    }
}

/// Open file handles of this process below `dir`, where the platform lists them.
fn handles(dir: &Path) -> Option<usize> {
    let fds = fs::read_dir("/proc/self/fd").ok()?;
    Some(
        fds.flatten()
            .filter_map(|e| fs::read_link(e.path()).ok())
            .filter(|l| l.starts_with(dir))
            .count(),
    )
}

#[tokio::test]
async fn closing_a_pool_releases_every_file_before_a_journal_move() {
    let dir = tempfile::tempdir().unwrap();
    let key = "d4".repeat(32);
    let path = dir.path().join("live").join("clinic.db");
    fs::create_dir(path.parent().unwrap()).unwrap();
    db::close(db::open(&path, &key).await.unwrap()).await;
    for i in 0..20 {
        // Reopening an existing clinic hands connections back to the pool
        // concurrently with the close that follows.
        let pool = db::open(&path, &key).await.unwrap();
        db::close(pool.clone()).await;
        assert_eq!(pool.size(), 0, "round {i}");
        if let Some(open) = handles(dir.path()) {
            assert_eq!(open, 0, "round {i}");
        }
        db::inspect(&path, &key).await.unwrap();
        if let Some(open) = handles(dir.path()) {
            assert_eq!(open, 0, "round {i}");
        }
        // Windows refuses to rename a folder holding an open file.
        let moved = dir.path().join(format!("moved-{i}"));
        std::fs::rename(path.parent().unwrap(), &moved).unwrap();
        std::fs::rename(&moved, path.parent().unwrap()).unwrap();
        drop(pool);
    }
    if let Some(open) = handles(dir.path()) {
        assert_eq!(open, 0);
    }
    // A connection that fails while connecting is dropped by the driver and
    // released on its own thread shortly after the error. The bounded journal
    // retry exists for exactly this window.
    assert!(db::open(&path, &"e7".repeat(32)).await.is_err());
    assert!(db::inspect(&path, &"e7".repeat(32)).await.is_err());
    let start = std::time::Instant::now();
    while handles(dir.path()).is_some_and(|n| n > 0) {
        assert!(start.elapsed() < backup::MOVE_RETRY / 3);
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
}

/// Every path below `dir` with its size and modification time, links included
/// as links and never followed.
fn listing(dir: &Path) -> BTreeMap<PathBuf, (bool, u64, std::time::SystemTime)> {
    let mut out = BTreeMap::new();
    let mut stack = vec![dir.to_owned()];
    while let Some(d) = stack.pop() {
        for e in fs::read_dir(&d).unwrap().flatten() {
            let m = fs::symlink_metadata(e.path()).unwrap();
            if m.is_dir() {
                stack.push(e.path());
            }
            out.insert(
                e.path(),
                (m.file_type().is_symlink(), m.len(), m.modified().unwrap()),
            );
        }
    }
    out
}
fn backdate(path: &Path, days: u64) {
    let when = std::time::SystemTime::now() - std::time::Duration::from_secs(days * 86_400);
    let mut options = fs::File::options();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_WRITE_ATTRIBUTES plus FILE_FLAG_BACKUP_SEMANTICS for directories.
        options.access_mode(0x100).custom_flags(0x02000000);
    }
    #[cfg(not(windows))]
    options.read(true);
    options.open(path).unwrap().set_modified(when).unwrap();
}

#[tokio::test]
async fn inventory_is_read_only_and_legacy_media_converts_only_after_a_verified_archive() {
    use backup::inventory::inventory;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("clinic");
    let key = "b5".repeat(32);
    let c = clinic(&root, &key, "Inventory Clinic", 3).await;
    let store = LocalFsStorage::new(root.join("media"), &key).unwrap();
    let owner: uuid::Uuid = c.admin.parse().unwrap();
    let patient: String = sqlx::query_scalar("SELECT id FROM patients LIMIT 1")
        .fetch_one(&c.pool)
        .await
        .unwrap();
    let owner_dir = root.join("media").join(owner.to_string());
    // A document stored by an earlier version without encryption.
    let legacy = [b"%PDF-legacy-".as_slice(), &rand::random::<[u8; 32]>()].concat();
    let legacy_id = uuid::Uuid::new_v4();
    let legacy_file = owner_dir.join(format!("{legacy_id}.media"));
    fs::write(&legacy_file, &legacy).unwrap();
    let digest = format!("{:x}", <sha2::Sha256 as sha2::Digest>::digest(&legacy));
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,patient_id) VALUES(?1,?2,?2,?3,?4,?5,'application/pdf',?6,'identity',?7)")
        .bind(legacy_id.to_string()).bind(thalas::core::now()).bind(&c.admin)
        .bind(format!("{owner}/{legacy_id}.media")).bind(&digest).bind(legacy.len() as i64).bind(&patient)
        .execute(&c.pool).await.unwrap();
    // An interrupted conversion, a staged upload never committed and a stray file.
    fs::write(owner_dir.join(".tmpconvert"), &legacy[..10]).unwrap();
    store
        .stage(owner, "application/pdf", b"%PDF-staged")
        .unwrap();
    fs::write(owner_dir.join("stray.bin"), b"stray").unwrap();
    // An upload that was never linked to a record.
    let unlinked = store
        .stage(owner, "application/pdf", b"%PDF-unlinked")
        .unwrap();
    store.commit(owner, &unlinked).unwrap();
    sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,'identity')")
        .bind(unlinked.id.to_string()).bind(thalas::core::now()).bind(&c.admin)
        .bind(format!("{owner}/{}.media", unlinked.id)).bind(&unlinked.sha256)
        .bind(&unlinked.mime).bind(unlinked.bytes as i64)
        .execute(&c.pool).await.unwrap();
    // One linked document whose file went missing.
    let rows = db::inspect(&root.join("clinic.db"), &key).await.unwrap();
    // A file whose content no other record shares: with a shared content the archive still
    // holds the object from the other record, so nothing would be missing. Rows come back in
    // id order (random), so the choice must not depend on it.
    let unique = |r: &&thalas::core::storage::Stored| {
        rows.iter().filter(|o| o.sha256 == r.sha256).count() == 1
    };
    let encrypted_row = rows
        .iter()
        .filter(unique)
        .find(|r| r.id != legacy_id.to_string())
        .unwrap();
    let gone = root.join("media").join(&encrypted_row.relative_key);
    let gone_bytes = fs::read(&gone).unwrap();
    fs::remove_file(&gone).unwrap();
    // Recovery evidence, pre-migration copies, leftovers and a browser profile.
    let evidence = root.join(format!("before-restore-{}", thalas::core::id()));
    fs::create_dir(&evidence).unwrap();
    for target in [
        evidence.join("clinic.db"),
        root.join("pre-migration-20260101T000000Z-a.db"),
    ] {
        sqlx::query("VACUUM INTO ?")
            .bind(target.to_str().unwrap())
            .execute(&c.pool)
            .await
            .unwrap();
    }
    let rejected = root.join(format!("rejected-{}", thalas::core::id()));
    fs::create_dir_all(rejected.join("journal")).unwrap();
    fs::write(rejected.join("clinic.db"), b"not a database").unwrap();
    fs::write(root.join("pre-migration-20250101T000000Z-b.db"), b"damaged").unwrap();
    fs::create_dir(root.join(".tmpstage")).unwrap();
    fs::write(root.join(".tmpstage").join("clinic.db"), b"partial").unwrap();
    let backups = root.join("backups");
    fs::create_dir_all(backups.join("objects")).unwrap();
    fs::write(backups.join(".tmpArchive"), b"partial").unwrap();
    fs::write(backups.join("objects").join(".tmpObject"), b"partial").unwrap();
    fs::create_dir_all(root.join("EBWebView").join("Default")).unwrap();
    fs::write(root.join("EBWebView").join("Default").join("state"), b"x").unwrap();
    backdate(&rejected, 40);
    backdate(&root.join("pre-migration-20250101T000000Z-b.db"), 200);
    backdate(&root.join("EBWebView"), 10);
    // Links pointing outside the clinic folder are never followed.
    let outside = dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("big.bin"), vec![7u8; 100_000]).unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, root.join("before-restore-link")).unwrap();
        std::os::unix::fs::symlink(outside.join("big.bin"), owner_dir.join("link.media")).unwrap();
        std::os::unix::fs::symlink(&outside, evidence.join("media")).unwrap();
    }
    let before = (listing(&root), listing(&outside));
    let inv = inventory(&root, &backups, &key, &c.pool, std::time::SystemTime::now())
        .await
        .unwrap();
    assert_eq!(
        before,
        (listing(&root), listing(&outside)),
        "inventory changed files"
    );
    assert_eq!(
        (
            inv.restore_evidence.count,
            inv.restore_evidence.verified,
            inv.restore_evidence.unreadable
        ),
        (2, 1, 1)
    );
    assert_eq!(inv.restore_evidence.ages.under_7_days, 1);
    assert_eq!(inv.restore_evidence.ages.under_180_days, 1);
    assert!(
        inv.restore_evidence.bytes
            < 100_000 + fs::metadata(evidence.join("clinic.db")).unwrap().len()
    );
    assert_eq!(
        (
            inv.pre_migration_copies.count,
            inv.pre_migration_copies.verified,
            inv.pre_migration_copies.ages.older
        ),
        (2, 1, 1)
    );
    assert_eq!(inv.staging_leftovers.count, 3);
    assert_eq!(inv.orphan_media.count, 3, "{inv:?}");
    assert_eq!(inv.unlinked_media.count, 1);
    assert_eq!(inv.webview_profiles.count, 1);
    assert_eq!(inv.webview_profiles.ages.under_30_days, 1);
    assert_eq!(inv.interrupted_restore.count, 0);
    let live_media = &inv.live_media;
    assert_eq!(
        (
            live_media.referenced,
            live_media.verified,
            live_media.missing,
            live_media.damaged,
            live_media.legacy_plaintext
        ),
        (4, 3, 1, 0, 1)
    );
    if cfg!(unix) {
        assert_eq!(inv.links_skipped, 3);
    }
    // A backup with a missing live file still writes and verifies everything else and names the
    // missing record. Nothing is repaired. The legacy file is converted only now that a verified
    // archive holds it.
    let ctx = Config {
        root: root.clone(),
        db_key: key.clone(),
        recovery: rand::random(),
    };
    assert_eq!(fs::read(&legacy_file).unwrap(), legacy);
    let first = backups.join("manual-1.thalas");
    let missing = archive::create_with(&c.pool, &ctx, first.clone(), Default::default())
        .await
        .unwrap();
    assert_eq!(missing, vec![encrypted_row.id.clone()]);
    assert!(first.exists() && !gone.exists());
    assert!(store.encrypted(&legacy_file));
    // Once the file is back, the next archive holds every attachment.
    fs::write(&gone, &gone_bytes).unwrap();
    let second = backups.join("manual-2.thalas");
    archive::create(&c.pool, &ctx, second.clone())
        .await
        .unwrap();
    assert!(store.encrypted(&legacy_file));
    let rows = db::inspect(&root.join("clinic.db"), &key).await.unwrap();
    let legacy_row = rows.iter().find(|r| r.id == legacy_id.to_string()).unwrap();
    let obj = legacy_row.object().unwrap();
    assert_eq!(store.open(owner, &obj).unwrap(), legacy);
    assert_eq!(
        fs::read(owner_dir.join(".tmpconvert")).unwrap(),
        &legacy[..10]
    );
    // The archive restores the same bytes the legacy file held.
    let scratch = Config {
        root: dir.path().join("scratch"),
        db_key: "c6".repeat(32),
        recovery: ctx.recovery,
    };
    fs::create_dir(&scratch.root).unwrap();
    let staged = archive::stage(second, ctx.recovery, &scratch)
        .await
        .unwrap();
    let restored = LocalFsStorage::new(staged.path().join("media"), &scratch.db_key).unwrap();
    assert_eq!(restored.open(owner, &obj).unwrap(), legacy);
    let after = inventory(&root, &backups, &key, &c.pool, std::time::SystemTime::now())
        .await
        .unwrap();
    assert_eq!(
        (
            after.live_media.verified,
            after.live_media.missing,
            after.live_media.legacy_plaintext
        ),
        (4, 0, 0)
    );
    // Acknowledging records an audit entry and still removes nothing.
    let listed = listing(&root);
    let mut app = App::new(
        c.pool.clone(),
        LocalFsStorage::new(root.join("media"), &key).unwrap(),
    );
    app.backup = std::sync::Arc::new(backup::Runtime::configured(ctx, Default::default(), None));
    let record = backup::acknowledge(&app, &c.admin, &after).await.unwrap();
    let reason: String = sqlx::query_scalar("SELECT reason FROM audit_logs WHERE record_id=?")
        .bind(&record)
        .fetch_one(&c.pool)
        .await
        .unwrap();
    assert!(reason.starts_with("Recovery inventory acknowledged: 2 restore evidence"));
    assert_eq!(
        listing(&root).keys().collect::<Vec<_>>(),
        listed.keys().collect::<Vec<_>>()
    );
    db::close(c.pool).await;
}

#[tokio::test]
async fn inventory_never_resolves_media_keys_outside_the_media_folder() {
    use backup::inventory::inventory;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("clinic");
    let key = "c3".repeat(32);
    let c = clinic(&root, &key, "Key Clinic", 1).await;
    let outside = dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("big.bin"), vec![7u8; 100_000]).unwrap();
    let patient: String = sqlx::query_scalar("SELECT id FROM patients LIMIT 1")
        .fetch_one(&c.pool)
        .await
        .unwrap();
    // Records whose stored keys point outside the media folder.
    for (key_text, linked) in [("../../outside", false), ("../outside/big.bin", true)] {
        sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,patient_id) VALUES(?1,?2,?2,?3,?4,?5,'application/pdf',100000,'identity',?6)")
            .bind(uuid::Uuid::new_v4().to_string()).bind(thalas::core::now()).bind(&c.admin)
            .bind(key_text).bind("0".repeat(64)).bind(linked.then_some(&patient))
            .execute(&c.pool).await.unwrap();
    }
    let before = (listing(&root), listing(&outside));
    let backups = root.join("backups");
    let inv = inventory(&root, &backups, &key, &c.pool, std::time::SystemTime::now())
        .await
        .unwrap();
    assert_eq!(before, (listing(&root), listing(&outside)));
    assert_eq!(
        (
            inv.unlinked_media.count,
            inv.unlinked_media.unreadable,
            inv.unlinked_media.bytes
        ),
        (1, 1, 0)
    );
    assert_eq!(
        (
            inv.live_media.referenced,
            inv.live_media.verified,
            inv.live_media.damaged
        ),
        (2, 1, 1)
    );
    db::close(c.pool).await;
}

#[tokio::test]
async fn repeated_snapshots_reuse_verified_objects_and_rewrite_damaged_ones() {
    use std::sync::Arc;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("clinic");
    let key = "f8".repeat(32);
    let c = clinic(&root, &key, "Snapshot Clinic", 4).await;
    let ctx = Config {
        root: root.clone(),
        db_key: key.clone(),
        recovery: rand::random(),
    };
    let backups = root.join("backups");
    let sealed = Arc::new(archive::Sealed::default());
    let first = backups.join("daily-1.thalas");
    archive::create_with(&c.pool, &ctx, first.clone(), sealed.clone())
        .await
        .unwrap();
    let objects = archive::dependencies(&first, &ctx.recovery).unwrap();
    assert_eq!(objects.len(), 3, "repeated bytes share one object");
    // A damaged object of a different size is detected and written again.
    let damaged = &objects[0];
    let good = fs::read(damaged).unwrap();
    fs::write(damaged, &good[..good.len() / 2]).unwrap();
    // Preserve length and timestamp while changing the authenticated bytes.
    let same_size = &objects[1];
    let modified = fs::metadata(same_size).unwrap().modified().unwrap();
    let mut corrupt = fs::read(same_size).unwrap();
    corrupt[0] ^= 1;
    fs::write(same_size, &corrupt).unwrap();
    fs::File::options()
        .write(true)
        .open(same_size)
        .unwrap()
        .set_modified(modified)
        .unwrap();
    assert_eq!(
        fs::metadata(same_size).unwrap().modified().unwrap(),
        modified
    );
    let untouched = fs::read(&objects[2]).unwrap();
    let second = backups.join("daily-2.thalas");
    archive::create_with(&c.pool, &ctx, second.clone(), sealed.clone())
        .await
        .unwrap();
    // Sealed again under a fresh nonce: same length, different bytes, verified on restore below.
    let rewritten = fs::read(damaged).unwrap();
    assert_eq!(rewritten.len(), good.len());
    assert_ne!(rewritten, good[..good.len() / 2]);
    assert_ne!(fs::read(same_size).unwrap(), corrupt);
    assert_eq!(fs::read(&objects[2]).unwrap(), untouched);
    // Live media are still verified on every snapshot.
    let rows = db::inspect(&root.join("clinic.db"), &key).await.unwrap();
    // A record whose content no other record shares (see the inventory test): rows come back
    // in random id order.
    let live = rows
        .iter()
        .find(|r| rows.iter().filter(|o| o.sha256 == r.sha256).count() == 1)
        .unwrap();
    let live_file = root.join("media").join(&live.relative_key);
    let live_bytes = fs::read(&live_file).unwrap();
    let mut broken = live_bytes.clone();
    let last = broken.len() - 1;
    broken[last] ^= 1;
    fs::write(&live_file, &broken).unwrap();
    // A damaged live file is found and left out of the archive, which still holds the rest.
    let missing = archive::create_with(
        &c.pool,
        &ctx,
        backups.join("daily-3.thalas"),
        sealed.clone(),
    )
    .await
    .unwrap();
    assert_eq!(missing, vec![live.id.clone()]);
    fs::write(&live_file, &live_bytes).unwrap();
    // Both archives restore with every object verified.
    for path in [first, second] {
        let scratch = Config {
            root: dir.path().join(format!("scratch-{}", thalas::core::id())),
            ..ctx.clone()
        };
        fs::create_dir(&scratch.root).unwrap();
        archive::stage(path, ctx.recovery, &scratch).await.unwrap();
    }
    db::close(c.pool).await;
}
