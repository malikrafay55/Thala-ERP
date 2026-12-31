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
    let mut app = App::new(
        pool,
        LocalFsStorage::new(root.path().join("media"), &key).unwrap(),
    );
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
    db::close(f.app.db.clone()).await;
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
    db::close(f.app.db.clone()).await;
}

#[tokio::test]
async fn failed_snapshot_reopens_the_api_and_blocks_install() {
    let f = fixture(false).await;
    let actor = update::authorize(&f.app, &f.admin).await.unwrap();
    assert!(update::prepare(&f.app, &actor, "0.1.4").await.is_err());
    assert!(!f.app.backup.stopping.load(Ordering::Acquire));
    let (code, _) = call(&f.router, "", &f.admin, "GET", "auth/me", Value::Null).await;
    assert_eq!(code, 200);
    db::close(f.app.db.clone()).await;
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
    db::close(f.app.db.clone()).await;
}

async fn user_id(app: &App, name: &str) -> String {
    sqlx::query_scalar("SELECT id FROM users WHERE username=?")
        .bind(name)
        .fetch_one(&app.db)
        .await
        .unwrap()
}

/// Moves the start (and optionally the expiry) of a user's live sessions.
async fn age_sessions(app: &App, user: &str, started: chrono::Duration, expires: Option<i64>) {
    let at =
        |d: chrono::DateTime<chrono::Utc>| d.to_rfc3339_opts(chrono::SecondsFormat::Micros, true);
    let now = chrono::Utc::now();
    sqlx::query("UPDATE sessions SET created_at=?, expires_at=coalesce(?, expires_at) WHERE user_id=? AND revoked_at IS NULL")
        .bind(at(now - started))
        .bind(expires.map(|s| at(now + chrono::Duration::seconds(s))))
        .bind(user)
        .execute(&app.db)
        .await
        .unwrap();
}

fn expiry(v: &Value) -> chrono::DateTime<chrono::Utc> {
    chrono::DateTime::parse_from_rfc3339(v["data"]["expires_at"].as_str().unwrap())
        .unwrap()
        .to_utc()
}

#[tokio::test]
async fn sessions_renew_for_at_most_a_day_and_end_on_revocation_or_password_change() {
    let f = fixture(true).await;
    let admin = user_id(&f.app, "updateadmin").await;
    let me = |token: &str| {
        let router = f.router.clone();
        let token = token.to_owned();
        async move {
            call(&router, "", &token, "GET", "auth/me", Value::Null)
                .await
                .0
        }
    };

    // Renewal slides twelve hours ahead of now...
    let (code, v) = call(&f.router, "", &f.admin, "POST", "auth/refresh", Value::Null).await;
    assert_eq!(code, 200);
    let left = expiry(&v) - chrono::Utc::now();
    assert!(left <= chrono::Duration::hours(12) && left > chrono::Duration::hours(11));
    let renewed = v["data"]["token"].as_str().unwrap().to_owned();

    // ...but never past one day after sign-in.
    age_sessions(&f.app, &admin, chrono::Duration::hours(23), None).await;
    let (code, v) = call(&f.router, "", &renewed, "POST", "auth/refresh", Value::Null).await;
    assert_eq!(code, 200);
    let left = expiry(&v) - chrono::Utc::now();
    assert!(left <= chrono::Duration::hours(1) && left > chrono::Duration::minutes(58));
    let capped = v["data"]["token"].as_str().unwrap().to_owned();
    age_sessions(
        &f.app,
        &admin,
        chrono::Duration::hours(24) + chrono::Duration::seconds(1),
        None,
    )
    .await;
    let (code, _) = call(&f.router, "", &capped, "POST", "auth/refresh", Value::Null).await;
    assert_eq!(code, 401, "no renewal after 24 hours");
    // Once the last expiry passes the session is over.
    age_sessions(&f.app, &admin, chrono::Duration::hours(25), Some(-1)).await;
    assert_eq!(me(&capped).await, 401);

    // A second user's session is independent of the first user's.
    assert_eq!(me(&f.manager).await, 200);
    let fresh_admin = login(&f.router, "updateadmin", "synthetic-update-1").await;
    assert_eq!(me(&fresh_admin).await, 200);
    let (code, _) = call(
        &f.router,
        "",
        &fresh_admin,
        "POST",
        "auth/logout",
        Value::Null,
    )
    .await;
    assert!(code < 300);
    for path in ["auth/me", "auth/refresh"] {
        let method = if path == "auth/me" { "GET" } else { "POST" };
        let (code, _) = call(&f.router, "", &fresh_admin, method, path, Value::Null).await;
        assert_eq!(code, 401, "{path} after sign-out");
    }
    assert_eq!(me(&f.manager).await, 200);

    // Revocation by an administrator ends every session of that user at once.
    let second = login(&f.router, "updatemanager", "synthetic-update-2").await;
    let other_admin = login(&f.router, "updateadmin", "synthetic-update-1").await;
    let manager = user_id(&f.app, "updatemanager").await;
    let set_active = |active: bool| {
        let (router, app, token, id) = (
            f.router.clone(),
            f.app.clone(),
            other_admin.clone(),
            manager.clone(),
        );
        async move {
            let revision: String = sqlx::query_scalar("SELECT updated_at FROM users WHERE id=?")
                .bind(&id)
                .fetch_one(&app.db)
                .await
                .unwrap();
            let req = Request::builder()
                .uri(format!("/api/v1/users/{id}"))
                .method("PATCH")
                .header("host", "localhost")
                .header("authorization", format!("Bearer {token}"))
                .header("if-match", revision)
                .header("content-type", "application/json")
                .body(Body::from(json!({ "active": active }).to_string()))
                .unwrap();
            router.oneshot(req).await.unwrap().status().as_u16()
        }
    };
    assert_eq!(set_active(false).await, 200);
    assert_eq!(me(&f.manager).await, 401);
    assert_eq!(me(&second).await, 401);
    assert_eq!(set_active(true).await, 200);
    assert_eq!(
        me(&second).await,
        401,
        "reactivation does not revive old sessions"
    );

    // A password change signs the user out everywhere; only the new password works.
    let a = login(&f.router, "updatemanager", "synthetic-update-2").await;
    let b = login(&f.router, "updatemanager", "synthetic-update-2").await;
    let (code, _) = call(
        &f.router,
        "",
        &a,
        "POST",
        "auth/password",
        json!({"current_password":"wrong-password-1","new_password":"synthetic-update-3"}),
    )
    .await;
    assert_eq!(code, 401);
    assert_eq!(me(&a).await, 200, "a failed change keeps the session");
    let (code, v) = call(
        &f.router,
        "",
        &a,
        "POST",
        "auth/password",
        json!({"current_password":"synthetic-update-2","new_password":"synthetic-update-3"}),
    )
    .await;
    assert_eq!(code, 200, "{v}");
    assert_eq!(me(&a).await, 401);
    assert_eq!(me(&b).await, 401);
    let (code, _) = call(
        &f.router,
        "",
        "",
        "POST",
        "auth/login",
        json!({"username":"updatemanager","password":"synthetic-update-2"}),
    )
    .await;
    assert_eq!(code, 401);
    let new = login(&f.router, "updatemanager", "synthetic-update-3").await;
    assert_eq!(me(&new).await, 200);
    assert_eq!(me(&other_admin).await, 200, "other users stay signed in");
    db::close(f.app.db.clone()).await;
}

#[tokio::test]
async fn failed_safety_snapshot_on_a_configured_clinic_reopens_the_api_without_approval() {
    let f = fixture(true).await;
    let actor = update::authorize(&f.app, &f.admin).await.unwrap();
    // The backup folder path is taken by a regular file, so the snapshot fails.
    let folder = f.root.path().join("backups");
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::write(&folder, b"synthetic").unwrap();
    assert!(update::prepare(&f.app, &actor, "0.1.6").await.is_err());
    assert!(!f.app.backup.stopping.load(Ordering::Acquire));
    let approvals: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_logs WHERE action='UPDATE' AND reason LIKE 'desktop update%'",
    )
    .fetch_one(&f.app.db)
    .await
    .unwrap();
    assert_eq!(
        approvals, 0,
        "no approval is recorded without a verified snapshot"
    );
    let (code, _) = call(&f.router, "", &f.admin, "GET", "auth/me", Value::Null).await;
    assert_eq!(code, 200);
    // A retry after the folder is fixed succeeds.
    std::fs::remove_file(&folder).unwrap();
    let job = update::prepare(&f.app, &actor, "0.1.6").await.unwrap();
    assert_eq!(job.status, "verified");
    update::reopen(&f.app);
    db::close(f.app.db.clone()).await;
}
