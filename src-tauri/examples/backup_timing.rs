//! Times daily, shutdown, manual, safety and restore work on a synthetic clinic.
//!
//! Usage: cargo run --example backup_timing -- DOCUMENTS KIB_PER_DOCUMENT REPEATED_PERCENT
//! Everything lives in a temporary folder that is removed afterwards.
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use thalas::{
    core::{
        backup::{self, archive, Config, Runtime, Settings},
        db, id, now,
        storage::{LocalFsStorage, StorageService},
    },
    App,
};

fn size(path: &Path) -> u64 {
    if path.is_file() {
        return path.metadata().map(|m| m.len()).unwrap_or(0);
    }
    std::fs::read_dir(path)
        .map(|d| d.flatten().map(|e| size(&e.path())).sum())
        .unwrap_or(0)
}
fn mib(bytes: u64) -> String {
    format!("{:.1} MiB", bytes as f64 / 1048576.0)
}
/// Peak resident memory since the last reset, where the platform reports it.
fn peak() -> String {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("VmHWM:"))
                .map(|l| l[6..].trim().to_owned())
        })
        .unwrap_or_else(|| "n/a".into())
}
fn reset_peak() {
    let _ = std::fs::write("/proc/self/clear_refs", "5");
}

/// Small writes every 5 ms while `work` runs; returns the slowest write.
async fn with_writer<F: std::future::Future<Output = T>, T>(
    pool: &sqlx::SqlitePool,
    actor: &str,
    work: F,
) -> (T, Duration, usize) {
    let stop = Arc::new(AtomicBool::new(false));
    let (flag, pool, actor) = (stop.clone(), pool.clone(), actor.to_owned());
    let writer = tokio::spawn(async move {
        let (mut worst, mut writes) = (Duration::ZERO, 0);
        while !flag.load(Ordering::Acquire) {
            let t = Instant::now();
            sqlx::query("INSERT INTO districts(id,created_at,updated_at,created_by,name) VALUES(?1,?2,?2,?3,?1)")
                .bind(id()).bind(now()).bind(&actor)
                .execute(&pool).await.unwrap();
            worst = worst.max(t.elapsed());
            writes += 1;
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        (worst, writes)
    });
    let out = work.await;
    stop.store(true, Ordering::Release);
    let (worst, writes) = writer.await.unwrap();
    (out, worst, writes)
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let args: Vec<usize> = std::env::args()
        .skip(1)
        .map(|a| a.parse().expect("numbers only"))
        .collect();
    let (docs, kib, repeated) = (
        *args.first().unwrap_or(&200),
        *args.get(1).unwrap_or(&64),
        *args.get(2).unwrap_or(&25),
    );
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("clinic");
    std::fs::create_dir(&root).unwrap();
    let key = hex::encode(rand::random::<[u8; 32]>());
    let pool = db::open(&root.join("clinic.db"), &key).await.unwrap();
    let actor = uuid::Uuid::new_v4();
    let user = actor.to_string();
    let (d, t, v, f, p) = (id(), id(), id(), id(), id());
    sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,'t','t',?1,'timing','disabled','super_admin',1)").bind(&user).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO districts(id,created_at,updated_at,created_by,name) VALUES(?1,'t','t',?2,'Timing')").bind(&d).bind(&user).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO tehsils(id,created_at,updated_at,created_by,district_id,name) VALUES(?1,'t','t',?2,?3,'Timing')").bind(&t).bind(&user).bind(&d).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO villages(id,created_at,updated_at,created_by,tehsil_id,name) VALUES(?1,'t','t',?2,?3,'Timing')").bind(&v).bind(&user).bind(&t).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO families(id,created_at,updated_at,created_by,family_code,father_name,father_alive,income_paisa,members,earners,affected_children,housing,tier) VALUES(?1,'t','t',?2,'TF-1','Test Parent',1,0,3,1,1,'rented','partial')").bind(&f).bind(&user).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO patients(id,created_at,updated_at,created_by,reg_no,family_id,full_name,dob,gender,blood_group,village_id,address,phone,lifecycle_status,status_date,diagnosis) VALUES(?1,'t','t',?2,'TEST-1',?3,'Test Child','2019-01-01','female','A+',?4,'Test','00000000000','active','2026-01-01','Test')").bind(&p).bind(&user).bind(&f).bind(&v).execute(&pool).await.unwrap();
    let store = LocalFsStorage::new(root.join("media"), &key).unwrap();
    let document = || {
        let mut b = vec![0u8; kib * 1024 + 5];
        rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut b);
        b[..5].copy_from_slice(b"%PDF-");
        b
    };
    let shared: Vec<Vec<u8>> = (0..8).map(|_| document()).collect();
    let mut unique_bytes = 0u64;
    for i in 0..docs {
        let data = if i * 100 < docs * repeated {
            shared[i % shared.len()].clone()
        } else {
            let b = document();
            unique_bytes += b.len() as u64;
            b
        };
        let obj = store.stage(actor, "application/pdf", &data).unwrap();
        store.commit(actor, &obj).unwrap();
        sqlx::query("INSERT INTO media(id,created_at,updated_at,created_by,relative_key,sha256,mime,bytes,purpose,patient_id) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,'identity',?8)")
            .bind(obj.id.to_string()).bind(now()).bind(&user)
            .bind(format!("{actor}/{}.media", obj.id)).bind(&obj.sha256).bind(&obj.mime)
            .bind(obj.bytes as i64).bind(&p).execute(&pool).await.unwrap();
    }
    let config = Config {
        root: root.clone(),
        db_key: key.clone(),
        recovery: rand::random(),
    };
    let mut app = App::new(
        pool.clone(),
        LocalFsStorage::new(root.join("media"), &key).unwrap(),
    );
    app.backup = Arc::new(Runtime::configured(
        config.clone(),
        Settings::default(),
        None,
    ));
    println!(
        "dataset: {docs} documents of {kib} KiB, {repeated}% repeated, unique media {}, live media {}, database {}",
        mib(unique_bytes),
        mib(size(&root.join("media"))),
        mib(size(&root.join("clinic.db")) + size(&root.join("clinic.db-wal")))
    );
    let folder = root.join("backups");
    let line = |name: &str, took: Duration, worst: Option<(Duration, usize)>| {
        let writer = worst
            .map(|(w, n)| {
                format!(
                    ", slowest concurrent write {:.1} ms over {n} writes",
                    w.as_secs_f64() * 1000.0
                )
            })
            .unwrap_or_default();
        println!(
            "{name}: {:.2} s, peak RSS {}, archives {}, objects {}{writer}",
            took.as_secs_f64(),
            peak(),
            mib(size(&folder) - size(&folder.join("objects"))),
            mib(size(&folder.join("objects")))
        );
    };
    reset_peak();
    let start = Instant::now();
    let (r, worst, writes) = with_writer(&pool, &user, backup::daily(&app, false)).await;
    r.unwrap();
    line("daily, first", start.elapsed(), Some((worst, writes)));
    reset_peak();
    let start = Instant::now();
    let (r, worst, writes) = with_writer(&pool, &user, backup::daily(&app, true)).await;
    r.unwrap();
    // On the desktop the closing backup runs with the API gate held on the event loop,
    // so the window and every request wait for this whole duration.
    line(
        "shutdown (closing daily, nothing changed)",
        start.elapsed(),
        Some((worst, writes)),
    );
    reset_peak();
    let start = Instant::now();
    let job = backup::start(&app, &user, "local", None, "manual")
        .await
        .unwrap();
    loop {
        let row = backup::list(&app, Some(&job.id))
            .await
            .unwrap()
            .pop()
            .unwrap();
        if row.status != "queued" && row.status != "running" {
            assert_eq!(row.status, "verified");
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    line("manual", start.elapsed(), None);
    reset_peak();
    let start = Instant::now();
    backup::safety(&app, &user).await.unwrap();
    line("safety", start.elapsed(), None);
    // A transfer in progress holds the network lock; shutdown must not wait for it.
    let network = app.backup.network.lock().await;
    let start = Instant::now();
    backup::daily(&app, true).await.unwrap();
    line(
        "shutdown while a transfer is in progress",
        start.elapsed(),
        None,
    );
    drop(network);
    // Restore: verify into a disposable destination, then the startup swap.
    let latest = std::fs::read_dir(&folder)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "thalas"))
        .max_by_key(|p| p.metadata().unwrap().modified().unwrap())
        .unwrap();
    let dest = Config {
        root: dir.path().join("dest"),
        db_key: hex::encode(rand::random::<[u8; 32]>()),
        recovery: config.recovery,
    };
    std::fs::create_dir(&dest.root).unwrap();
    db::close(
        db::open(&dest.root.join("clinic.db"), &dest.db_key)
            .await
            .unwrap(),
    )
    .await;
    reset_peak();
    let start = Instant::now();
    let staged = archive::stage(latest, config.recovery, &dest)
        .await
        .unwrap();
    println!(
        "restore verify: {:.2} s, peak RSS {}",
        start.elapsed().as_secs_f64(),
        peak()
    );
    std::fs::rename(staged.keep(), dest.root.join("pending-restore")).unwrap();
    reset_peak();
    let start = Instant::now();
    backup::recover(&dest).await.unwrap();
    println!(
        "restore swap at startup: {:.2} s, peak RSS {}",
        start.elapsed().as_secs_f64(),
        peak()
    );
    db::close(pool).await;
}
