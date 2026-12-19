//! Desktop update gate: authorization, API freeze and the pre-update safety snapshot.
use axum::{
    body::{to_bytes, Body},
    http::Request,
    Router,
};
use serde_json::{json, Value};
use std::sync::{atomic::Ordering, Arc};
use thalas::{
    core::{
        backup::{Config, Runtime},
        db,
        error::Error,
        id,
        storage::LocalFsStorage,
        update,
    },
    App,
};
use tower::ServiceExt;

async fn call(
    router: &Router,
    setup: &str,
    token: &str,
    method: &str,
    path: &str,
    data: Value,
) -> (u16, Value) {
    let req = Request::builder()
        .uri(format!("/api/v1/{path}"))
        .method(method)
        .header("host", "localhost")
        .header("x-setup", setup)
        .header("authorization", format!("Bearer {token}"))
        .header("idempotency-key", id())
        .header("content-type", "application/json")
        .body(Body::from(data.to_string()))
        .unwrap();
    let r = router.clone().oneshot(req).await.unwrap();
    let code = r.status().as_u16();
    let body = to_bytes(r.into_body(), 1_000_000).await.unwrap();
    (code, serde_json::from_slice(&body).unwrap_or(Value::Null))
}

async fn login(router: &Router, username: &str, password: &str) -> String {
    let (code, v) = call(
        router,
        "",
        "",
        "POST",
        "auth/login",
        json!({"username":username,"password":password}),
    )
    .await;
    assert_eq!(code, 200, "{v}");
    v["data"]["token"].as_str().unwrap().into()
}

/// Status code of an expected error.
fn err_code<T>(result: Result<T, Error>) -> u16 {
    match result {
        Ok(_) => panic!("expected an error"),
        Err(e) => e.0,
    }
}

struct Fixture {
    app: App,
    router: Router,
    admin: String,
    manager: String,
    root: tempfile::TempDir,
}

async fn fixture(configured: bool) -> Fixture {
    let root = tempfile::tempdir().unwrap();
    let key = "ab".repeat(32);
    std::fs::create_dir(root.path().join("media")).unwrap();
    let pool = db::open(&root.path().join("clinic.db"), &key)
        .await
        .unwrap();
    let mut app = App::new(pool, LocalFsStorage(root.path().join("media")));
    if configured {
        let ctx = Config {
            root: root.path().into(),
            db_key: key,
            recovery: rand::random(),
        };
        app.backup = Arc::new(Runtime::configured(ctx, Default::default(), None));
    }
    let router = thalas::router(app.clone(), "localhost".into(), "http://localhost:5173");
    let (code, _) = call(
        &router,
        &app.setup,
        "",
        "POST",
        "setup",
        json!({"username":"updateadmin","password":"synthetic-update-1","role":"super_admin"}),
    )
    .await;
    assert_eq!(code, 201);
    let admin = login(&router, "updateadmin", "synthetic-update-1").await;
    let (code, _) = call(
        &router,
        "",
        &admin,
        "POST",
        "users",
        json!({"username":"updatemanager","password":"synthetic-update-2","role":"manager"}),
    )
    .await;
    assert_eq!(code, 201);
    let manager = login(&router, "updatemanager", "synthetic-update-2").await;
    Fixture {
        app,
        router,
        admin,
        manager,
        root,
    }
}

#[tokio::test]
async fn update_requires_an_active_super_admin_session() {
    let f = fixture(true).await;
    assert_eq!(update::authorize(&f.app, "").await.unwrap_err().0, 401);
    assert_eq!(
        update::authorize(&f.app, "not-a-token")
            .await
            .unwrap_err()
            .0,
        401
    );
    assert_eq!(
        update::authorize(&f.app, "line\nbreak")
            .await
            .unwrap_err()
            .0,
        401
    );
    assert_eq!(
        update::authorize(&f.app, &f.manager).await.unwrap_err().0,
        403
    );
    let actor = update::authorize(&f.app, &f.admin).await.unwrap();
    let expected: String = sqlx::query_scalar("SELECT id FROM users WHERE username='updateadmin'")
        .fetch_one(&f.app.db)
        .await
        .unwrap();
    assert_eq!(actor, expected);
    let (code, _) = call(&f.router, "", &f.admin, "POST", "auth/logout", Value::Null).await;
    assert!(code < 300);
    assert_eq!(
        update::authorize(&f.app, &f.admin).await.unwrap_err().0,
        401
    );
}

#[tokio::test]
async fn prepare_freezes_the_api_after_a_verified_safety_snapshot() {
    let f = fixture(true).await;
    let actor = update::authorize(&f.app, &f.admin).await.unwrap();
    assert_eq!(err_code(update::prepare(&f.app, &actor, "").await), 400);
    assert!(!f.app.backup.stopping.load(Ordering::Acquire));

    let job = update::prepare(&f.app, &actor, "0.1.4").await.unwrap();
    assert_eq!(job.status, "verified");
    assert_eq!(job.operation, "safety");
    assert_eq!(job.target, "local");
    let archives: Vec<_> = std::fs::read_dir(f.root.path().join("backups"))
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.starts_with("safety-") && name.contains(&job.id) && name.ends_with(".thalas")
        })
        .collect();
    assert_eq!(archives.len(), 1);
    let reason: String = sqlx::query_scalar(
        "SELECT reason FROM audit_logs WHERE record_id=? AND action='UPDATE' AND created_by=?",
    )
    .bind(&job.id)
    .bind(&actor)
    .fetch_one(&f.app.db)
    .await
    .unwrap();
    assert_eq!(reason, "desktop update to 0.1.4 approved");

    // The API refuses work until the installer takes over or the shell reopens it.
    let (code, v) = call(&f.router, "", &f.admin, "GET", "auth/me", Value::Null).await;
    assert_eq!(
        (code, v["error"]["code"].as_str()),
        (503, Some("RESTARTING"))
    );
    assert_eq!(
        err_code(update::prepare(&f.app, &actor, "0.1.4").await),
        503
    );

    update::reopen(&f.app);
    let (code, _) = call(&f.router, "", &f.admin, "GET", "auth/me", Value::Null).await;
    assert_eq!(code, 200);
}

#[tokio::test]
async fn failed_snapshot_reopens_the_api_and_blocks_install() {
    let f = fixture(false).await;
    let actor = update::authorize(&f.app, &f.admin).await.unwrap();
    assert!(update::prepare(&f.app, &actor, "0.1.4").await.is_err());
    assert!(!f.app.backup.stopping.load(Ordering::Acquire));
    let (code, _) = call(&f.router, "", &f.admin, "GET", "auth/me", Value::Null).await;
    assert_eq!(code, 200);
}

#[tokio::test]
async fn refresh_requires_an_active_session() {
    let f = fixture(true).await;
    let (code, _) = call(&f.router, "", "", "POST", "auth/refresh", Value::Null).await;
    assert_eq!(code, 401);
    let (code, v) = call(&f.router, "", &f.admin, "POST", "auth/refresh", Value::Null).await;
    assert_eq!(code, 200);
    let token = v["data"]["token"].as_str().unwrap();
    let (code, _) = call(&f.router, "", token, "GET", "auth/me", Value::Null).await;
    assert_eq!(code, 200);
}
