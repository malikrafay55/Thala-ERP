use super::{models::*, service};
use crate::{
    core::{error::*, http::*},
    App,
};
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Response,
    routing::{get, post},
    Json, Router,
};
pub fn router() -> Router<App> {
    Router::new()
        .route("/patients", post(add))
        .route("/patients/matches", get(matches))
        .route(
            "/patients/{id}",
            axum::routing::patch(correct).delete(archive),
        )
        .route("/patients/{id}/restore", post(restore))
        .route(
            "/media",
            post(upload).layer(axum::extract::DefaultBodyLimit::max(17 * 1024 * 1024)),
        )
        .route("/media/{id}", get(download))
        .route("/media/{id}/save", post(save_media))
        .route("/patients/{id}/documents", post(attach))
        .route("/families", get(list))
        .route("/families/{id}", get(one).patch(edit))
        .route("/patients/{id}/support", post(support))
        .route("/patients/{id}/lifecycle", post(status))
}
async fn add(State(s): State<App>, h: HeaderMap, Json(i): Json<Intake>) -> Result<Response> {
    let p = service::intake(&s, &h, i).await?;
    let url = format!("/api/v1/patients/{}", p.id);
    Ok(created(p, &url))
}
async fn list(
    State(s): State<App>,
    h: HeaderMap,
    Query(f): Query<service::FamilyFilter>,
) -> Result<Json<Envelope<Vec<Family>>>> {
    service::families(&s, &h, f).await
}
async fn one(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Envelope<Family>>> {
    let (mut tx, _) = service::access(&s, &h, false).await?;
    Ok(ok(service::family(&mut tx, &id).await?))
}
async fn edit(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<FamilyChange>,
) -> Result<Json<Envelope<Family>>> {
    Ok(ok(service::edit_family(&s, &h, &id, v).await?))
}
async fn support(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<SupportInput>,
) -> Result<Json<Envelope<Support>>> {
    Ok(ok(service::change_support(&s, &h, &id, v).await?))
}
async fn status(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Lifecycle>,
) -> Result<Json<Envelope<Patient>>> {
    Ok(ok(service::lifecycle(&s, &h, &id, v).await?))
}

async fn upload(
    State(s): State<App>,
    h: HeaderMap,
    mut parts: axum::extract::Multipart,
) -> Result<Response> {
    let mut purpose = None;
    let mut file = None;
    let mut owner = None;
    while let Some(part) = parts.next_field().await.map_err(|_| INVALID)? {
        match part.name() {
            Some("purpose") => purpose = Some(part.text().await.map_err(|_| INVALID)?),
            Some("owner_kind") => owner = Some(part.text().await.map_err(|_| INVALID)?),
            Some("file") if file.is_none() => {
                let mime = part.content_type().ok_or(INVALID)?.to_owned();
                let name = part.file_name().map(str::to_owned);
                file = Some((
                    mime,
                    name,
                    part.bytes().await.map_err(|_| INVALID)?.to_vec(),
                ))
            }
            _ => return Err(INVALID),
        }
    }
    if purpose.as_deref() == Some("receipt") && owner.as_deref() == Some("aid") {
        purpose = Some("aid_receipt".into())
    }
    if owner.as_deref() != Some(service::owner(purpose.as_deref().ok_or(INVALID)?)?.1) {
        return Err(INVALID);
    }
    let (mime, name, data) = file.ok_or(INVALID)?;
    let row = service::upload(&s, &h, purpose.ok_or(INVALID)?, mime, name, data).await?;
    let url = format!("/api/v1/media/{}", row.id);
    Ok(created(row, &url))
}
async fn download(State(s): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Response> {
    use axum::response::IntoResponse;
    let (mime, bytes) = service::download(&s, &h, &id).await?;
    Ok((
        [
            ("content-type", mime.as_str()),
            ("x-content-type-options", "nosniff"),
            ("content-disposition", "inline"),
        ],
        bytes,
    )
        .into_response())
}
async fn save_media(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Envelope<String>>> {
    Ok(ok(service::save_media(&s, &h, &id).await?))
}
async fn attach(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Links>,
) -> Result<Json<Envelope<Vec<String>>>> {
    Ok(ok(service::add_documents(&s, &h, &id, v.media_ids).await?))
}

async fn correct(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Json<Envelope<Patient>>> {
    Ok(ok(service::correct(&s, &h, &id, v).await?))
}

async fn archive(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<crate::core::audit::ArchiveInput>,
) -> Result<Json<Envelope<crate::core::audit::Archived>>> {
    Ok(ok(service::archive(&s, &h, &id, &v.reason).await?))
}
async fn restore(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<crate::core::audit::ArchiveInput>,
) -> Result<Json<Envelope<Patient>>> {
    Ok(ok(service::restore(&s, &h, &id, &v.reason).await?))
}
async fn matches(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<MatchQuery>,
) -> Result<Json<Envelope<Vec<PatientMatch>>>> {
    Ok(ok(service::matches(&s, &h, q).await?))
}
