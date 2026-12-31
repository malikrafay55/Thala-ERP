use super::{models::Profile, repo, service};
use crate::{
    core::{error::*, http::*},
    modules::registration::models::{PatientHit, Support},
    App,
};
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::get,
    Json, Router,
};
pub fn router() -> Router<App> {
    Router::new()
        .route("/patients", get(search))
        .route("/patients/{id}/documents", get(documents))
        .route("/patients/{id}/timeline", get(timeline))
        .route("/outputs/{template}", axum::routing::post(output))
        .route("/patients/{id}", get(one))
        .route("/patients/{id}/support", get(history))
        .route("/patients/{id}/print", get(print))
}
async fn search(
    State(s): State<App>,
    h: HeaderMap,
    Query(f): Query<DirectoryFilter>,
) -> Result<Json<Envelope<Vec<PatientHit>>>> {
    let (mut tx, a) = service::access(&s, &h).await?;
    let seek = f.seek(&s, &a)?;
    let after = seek.after(0).zip(seek.after(1));
    let mut rows = repo::hits(
        &mut tx,
        &f.query()?,
        None,
        seek.fetch(),
        after,
        (f.lifecycle.as_deref(), f.village_id.as_deref()),
    )
    .await?;
    service::redact(&a, &mut rows);
    seek.finish(rows, |r| vec![r.reg_no.clone(), r.id.clone()])
}
async fn one(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Envelope<Profile>>> {
    Ok(ok(service::summary(&s, &h, &id).await?))
}
async fn history(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Envelope<Vec<Support>>>> {
    let (mut tx, _) = service::access(&s, &h).await?;
    Ok(ok(repo::history(&mut tx, &id).await?))
}

use super::models::Activity;
use crate::modules::registration::models::Document;
async fn documents(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Envelope<Vec<Document>>>> {
    let p = service::profile(&s, &h, &id).await?;

    if p.family.is_none() && p.documents.is_empty() {
        return Err(DENIED);
    }
    Ok(ok(p.documents))
}
async fn timeline(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Envelope<Vec<Activity>>>> {
    Ok(ok(service::profile(&s, &h, &id).await?.activity))
}
async fn output(
    State(s): State<App>,
    h: HeaderMap,
    Path(template): Path<String>,
    Json(req): Json<serde_json::Value>,
) -> Result<axum::response::Response> {
    use axum::response::IntoResponse;
    if matches!(
        template.as_str(),
        "patient-file" | "registration-slip" | "transfusion-log"
    ) {
        return Ok(ok(service::output(
            &s,
            &h,
            &template,
            serde_json::from_value(req).map_err(|_| INVALID)?,
        )
        .await?)
        .into_response());
    }
    let mut result = crate::modules::dashboard::service::output(
        &s,
        &h,
        &template,
        serde_json::from_value(req).map_err(|_| INVALID)?,
    )
    .await?;
    result.branding = crate::modules::administration::service::branding(&s).await?.organization;
    Ok(ok(result).into_response())
}
async fn print(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Query(q): Query<super::models::PrintQuery>,
) -> Result<Json<Envelope<super::models::Output>>> {
    Ok(ok(service::output(
        &s,
        &h,
        "patient-file",
        super::models::PrintRequest {
            id,
            from: q.from,
            to: q.to,
            format: "a4".into(),
            copy: q.copy,
        },
    )
    .await?))
}
