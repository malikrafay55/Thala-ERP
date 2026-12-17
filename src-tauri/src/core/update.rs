//! Desktop update gate.
//!
//! The desktop shell downloads and verifies a signed release itself. Before it
//! hands control to the installer it asks this module to confirm that the
//! request comes from an active super administrator session, to stop the API
//! and to write a verified local safety snapshot. Nothing here depends on
//! Tauri, so the rules are covered by the integration tests.
use crate::{
    core::{audit, auth, backup, error::*},
    App,
};
use axum::http::{header::AUTHORIZATION, HeaderMap, HeaderValue};
use std::sync::atomic::Ordering;

/// Returns the actor ID when `token` belongs to an active super administrator
/// session. The same bearer token the loopback API accepts is required.
pub async fn authorize(app: &App, token: &str) -> Result<String> {
    let value = HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_| AUTH)?;
    let mut headers = HeaderMap::new();
    headers.insert(AUTHORIZATION, value);
    let mut tx = app.db.begin().await?;
    let actor = auth::actor(&mut tx, &headers, app).await?;
    tx.commit().await?;
    actor.require_admin()?;
    Ok(actor.id)
}

/// Stops the API, waits for requests already in progress and writes a
/// verified local safety snapshot before an update is installed.
///
/// New API requests receive `503 RESTARTING` from the moment this starts. On
/// failure the API is reopened and the error is returned, so the caller must
/// not install. On success the caller installs and the process exits; if the
/// installer cannot start, the caller must call [`reopen`].
pub async fn prepare(app: &App, actor: &str, version: &str) -> Result<backup::Job> {
    if version.is_empty() || version.len() > 64 {
        return Err(INVALID);
    }
    if app.backup.stopping.swap(true, Ordering::AcqRel) {
        return Err(Error(503, "RESTARTING"));
    }
    // Requests hold the gate for reading while they run. Taking it for
    // writing once waits for every request that passed the stopping check.
    drop(app.backup.gate.write().await);
    let result: Result<backup::Job> = async {
        let job = backup::safety(app, actor).await?;
        let mut tx = app.db.begin().await?;
        audit::log(
            &mut tx,
            actor,
            "administration",
            &job.id,
            "UPDATE",
            Some(&format!("desktop update to {version} approved")),
        )
        .await?;
        tx.commit().await?;
        Ok(job)
    }
    .await;
    if result.is_err() {
        reopen(app);
    }
    result
}

/// Reopens the API after an update could not be installed.
pub fn reopen(app: &App) {
    app.backup.stopping.store(false, Ordering::Release);
}
