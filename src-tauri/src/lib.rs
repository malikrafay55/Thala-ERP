//! Portable clinic server.
pub mod core;
pub mod modules;
use axum::{
    extract::Request,
    middleware,
    response::{IntoResponse, Response},
    Router,
};
use core::{
    error::*,
    storage::{LocalFsStorage, StorageService},
};
use std::sync::{Arc, Mutex};
#[derive(Clone)]
pub struct App {
    #[cfg(debug_assertions)]
    pub qa_csv_dir: Option<std::path::PathBuf>,
    pub policy: Arc<core::licensing::Policy>,
    pub backup: Arc<core::backup::Runtime>,
    pub db: sqlx::SqlitePool,
    pub setup: String,
    key: [u8; 32],
    attempts: Arc<Mutex<Vec<(String, std::time::Instant)>>>,
    /// Password recovery and unlock attempts, counted apart from sign-in so fast tries there
    /// never hold up signing in.
    guard_attempts: Arc<Mutex<Vec<(String, std::time::Instant)>>>,
    /// Sessions locked from the lock screen (POST /auth/lock). Kept in memory: a restart signs
    /// every session out anyway, because the token signing key lives only as long as the process.
    pub screen_transition: Arc<tokio::sync::Mutex<()>>,
    pub locked: Arc<Mutex<std::collections::HashSet<String>>>,
    pub storage: Arc<dyn StorageService>,
}
impl App {
    pub fn new(db: sqlx::SqlitePool, storage: LocalFsStorage) -> Self {
        Self {
            #[cfg(debug_assertions)]
            qa_csv_dir: None,
            policy: Arc::new(core::licensing::Policy::demo()),
            backup: Default::default(),
            db,
            setup: core::id(),
            key: rand::random(),
            attempts: Default::default(),
            guard_attempts: Default::default(),
            screen_transition: Default::default(),
            locked: Default::default(),
            storage: Arc::new(storage),
        }
    }
}
pub fn router(s: App, host: String, origin: &'static str) -> Router {
    let routes = modules::administration::router()
        .merge(modules::locations::router())
        .merge(modules::registration::router())
        .merge(modules::transfusions::router())
        .merge(modules::consultations::router())
        .merge(modules::labs::router())
        .merge(modules::medicines::router())
        .merge(modules::accounting::router())
        .merge(modules::aid::router())
        .merge(modules::blood_donors::router())
        .merge(modules::demand::router())
        .merge(modules::alerts::router())
        .merge(modules::dashboard::router())
        .merge(modules::donations::router())
        .merge(modules::home::router())
        .merge(modules::hr::router())
        .merge(modules::profile::router());
    Router::new()
        .nest("/api/v1", routes)
        .with_state(s.clone())
        .layer(
            tower_http::cors::CorsLayer::new()
                .allow_origin(origin.parse::<axum::http::HeaderValue>().unwrap())
                .allow_headers(tower_http::cors::Any)
                .allow_methods(tower_http::cors::Any),
        )
        .layer(middleware::from_fn(
            move |req: Request, next: middleware::Next| {
                let expected = host.clone();
                let app = s.clone();
                async move {
                    if req
                        .headers()
                        .get("host")
                        .is_none_or(|h| h != expected.as_str())
                        || req.headers().get("origin").is_some_and(|o| o != origin)
                    {
                        return Err(DENIED);
                    }
                    let path = req.uri().path();
                    let method = req.method().as_str();
                    let applying =
                        path.starts_with("/api/v1/restores/") && path.ends_with("/apply");
                    let _exclusive = if applying {
                        Some(app.backup.gate.write().await)
                    } else {
                        None
                    };
                    let _normal = if !applying {
                        Some(app.backup.gate.read().await)
                    } else {
                        None
                    };
                    if app
                        .backup
                        .stopping
                        .load(std::sync::atomic::Ordering::Acquire)
                    {
                        return Err(Error(503, "RESTARTING"));
                    }
                    if app.policy.summary().mode == "emergency"
                        && !matches!(method, "OPTIONS")
                        && (path.starts_with("/api/v1/outputs/")
                            || path.starts_with("/api/v1/reports/")
                            || path.starts_with("/api/v1/patients/") && path.ends_with("/print")
                            || !matches!(method, "GET" | "HEAD")
                                && !matches!(
                                    path,
                                    "/api/v1/setup"
                                        | "/api/v1/auth/login"
                                        | "/api/v1/auth/refresh"
                                        | "/api/v1/auth/logout"
                                        | "/api/v1/auth/lock"
                                        | "/api/v1/auth/unlock"
                                        | "/api/v1/auth/recover"
                                        | "/api/v1/license/import"
                                        | "/api/v1/license/refresh"
                                ))
                    {
                        return Err(Error(403, "EMERGENCY_MODE"));
                    }
                    let mut r: Response = next.run(req).await;
                    if r.status().is_client_error()
                        && !r
                            .headers()
                            .get("content-type")
                            .is_some_and(|v| v == "application/json")
                    {
                        r = match r.status().as_u16() {
                            404 => MISSING,
                            405 => Error(405, "METHOD_NOT_ALLOWED"),
                            413 => Error(413, "TOO_LARGE"),
                            415 => Error(415, "UNSUPPORTED_MEDIA"),
                            _ => INVALID,
                        }
                        .into_response();
                    }
                    r.headers_mut()
                        .insert("cache-control", "no-store".parse().unwrap());
                    Ok(r)
                }
            },
        ))
}
