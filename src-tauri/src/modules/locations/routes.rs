use super::{models::*, repo, service};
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
        .route("/locations/counts", get(counts))
        .route("/locations/map-summary", get(map_summary))
        .route("/locations/villages/merge", post(merge))
        .route("/{table}", get(list).post(add))
        .route("/{table}/{id}", get(one).patch(edit))
        .route("/{table}/{id}/retire", post(retire))
}
async fn counts(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<Vec<Counts>>>> {
    Ok(ok(service::counts(&s, &h).await?))
}
async fn map_summary(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<MapSummary>>> {
    Ok(ok(service::map_summary(&s, &h).await?))
}
async fn merge(
    State(s): State<App>,
    h: HeaderMap,
    Json(m): Json<MergeInput>,
) -> Result<Json<Envelope<MergeResult>>> {
    Ok(ok(service::merge(&s, &h, m).await?))
}
async fn list(
    State(s): State<App>,
    h: HeaderMap,
    Path(t): Path<String>,
    Query(f): Query<Filter>,
) -> Result<Json<Envelope<Vec<Location>>>> {
    let (mut tx, _) = service::access(&s, &h, false).await?;
    Ok(page(repo::rows(&mut tx, &t, &f, None).await?, &f))
}
async fn one(
    State(s): State<App>,
    h: HeaderMap,
    Path((t, id)): Path<(String, String)>,
) -> Result<Json<Envelope<Location>>> {
    let (mut tx, _) = service::access(&s, &h, false).await?;
    Ok(ok(repo::one(&mut tx, &t, &id).await?))
}
async fn add(
    State(s): State<App>,
    h: HeaderMap,
    Path(t): Path<String>,
    Json(p): Json<PlaceInput>,
) -> Result<Response> {
    let row = service::save(&s, &h, &t, None, p, false).await?;
    let path = format!("/api/v1/{t}/{}", row.id);
    Ok(created(row, &path))
}
async fn edit(
    State(s): State<App>,
    h: HeaderMap,
    Path((t, id)): Path<(String, String)>,
    Json(p): Json<PlaceInput>,
) -> Result<Json<Envelope<Location>>> {
    Ok(ok(service::save(&s, &h, &t, Some(id), p, false).await?))
}
async fn retire(
    State(s): State<App>,
    h: HeaderMap,
    Path((t, id)): Path<(String, String)>,
    Json(p): Json<PlaceInput>,
) -> Result<Json<Envelope<Location>>> {
    Ok(ok(service::save(&s, &h, &t, Some(id), p, true).await?))
}
