use super::{models::*, service};
use crate::{
    core::{auth, error::*, http::*},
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
        .route("/patients/{id}/transfusion-suggestion", get(suggest))
        .route("/transfusions/{id}/complete", post(complete))
        .route("/transfusions/{id}/cancel", post(cancel))
        .route("/transfusions/{id}/arrive", post(arrive))
        .route("/transfusions/{id}/start", post(start))
        .route("/transfusions/{id}/donor-arrived", post(donor_arrived))
        .route("/transfusion-cancel-reasons", get(reasons))
        .route("/patients/{id}/open-booking", get(open_booking))
        .route("/transfusions", get(transfusions).post(create_transfusion))
        .route(
            "/transfusions/{id}",
            get(transfusion).patch(patch_transfusion),
        )
}
async fn transfusions(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ClinicalFilter>,
) -> Result<Json<Envelope<Vec<Transfusion>>>> {
    service::clinical_page(&s, &h, q).await
}
async fn transfusion(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "transfusions", false).await?;
    let row = service::get_transfusion(&mut tx, &a, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn create_transfusion(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<TransfusionInput>,
) -> Result<Response> {
    let row = service::create_transfusion(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/transfusions/{}", row.id)),
    )
}

async fn suggest(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Query(v): Query<Performed>,
) -> Result<Json<Envelope<Suggestion>>> {
    Ok(ok(service::suggestion(&s, &h, &key, &v.performed_on).await?))
}
async fn complete(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<TransfusionInput>,
) -> Result<Response> {
    let r = service::complete(&s, &h, &key, v).await?;
    record(&r, &r.updated_at, None)
}
async fn patch_transfusion(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let row = service::patch_transfusion(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn cancel(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<CancelBooking>,
) -> Result<Response> {
    let r = service::cancel(&s, &h, &key, v).await?;
    record(&r, &r.updated_at, None)
}
async fn reasons(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<Vec<CancelReason>>>> {
    drop(auth::access(&s, &h, "transfusions", false).await?);
    Ok(ok(service::cancel_reasons()))
}
async fn open_booking(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Json<Envelope<Option<Transfusion>>>> {
    Ok(ok(service::open_booking(&s, &h, &key).await?))
}
async fn arrive(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<Stage>,
) -> Result<Response> {
    let r = service::stage(&s, &h, &key, service::Step::Arrive, v).await?;
    record(&r, &r.updated_at, None)
}
async fn start(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<Stage>,
) -> Result<Response> {
    let r = service::stage(&s, &h, &key, service::Step::Start, v).await?;
    record(&r, &r.updated_at, None)
}
async fn donor_arrived(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<Stage>,
) -> Result<Response> {
    let r = service::stage(&s, &h, &key, service::Step::Donor, v).await?;
    record(&r, &r.updated_at, None)
}
