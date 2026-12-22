use super::{models::*, service};
use crate::{
    core::{error::*, http::*},
    App,
};
use axum::{extract::State, http::HeaderMap, response::IntoResponse, Json, Router};
async fn list(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Json<Envelope<Vec<BloodDonor>>> = service::list(&s, &h, v).await?;
    Ok(row.into_response())
}
async fn one(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: BloodDonor = service::one(&s, &h, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn create(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<BloodDonorInput>,
) -> Result<axum::response::Response> {
    let row: BloodDonor = service::create(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/blood-donors/{}", row.id)),
    )
}
async fn edit(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<axum::response::Response> {
    let row: BloodDonor = service::edit(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn status(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<Deferral>,
) -> Result<axum::response::Response> {
    let row: BloodDonor = service::status(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn history(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Json<Envelope<Vec<BloodDonation>>> = service::history(&s, &h, v).await?;
    Ok(row.into_response())
}
async fn event(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: BloodDonation = service::event(&s, &h, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn donate(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<BloodDonationInput>,
) -> Result<axum::response::Response> {
    let row: BloodDonation = service::donate(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/blood-donations/{}", row.id)),
    )
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/blood-donors", axum::routing::get(list))
        .route("/blood-donors/{id}", axum::routing::get(one))
        .route("/blood-donors", axum::routing::post(create))
        .route(
            "/blood-donors/{id}",
            axum::routing::patch(edit).delete(archive),
        )
        .route("/blood-donors/{id}/restore", axum::routing::post(restore))
        .route("/blood-donors/{id}/status", axum::routing::post(status))
        .route("/blood-donations", axum::routing::get(history))
        .route("/blood-donations/{id}", axum::routing::get(event))
        .route("/blood-donations", axum::routing::post(donate))
        .route(
            "/blood-donations/{id}/replace",
            axum::routing::post(replace),
        )
}
async fn archive(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<crate::core::audit::ArchiveInput>,
) -> Result<axum::response::Response> {
    Ok(ok(service::archive(&s, &h, &key, &v.reason).await?).into_response())
}
async fn restore(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<crate::core::audit::ArchiveInput>,
) -> Result<axum::response::Response> {
    let row: BloodDonor = service::restore(&s, &h, &key, &v.reason).await?;
    record(&row, &row.updated_at, None)
}
async fn replace(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<DonationReplace>,
) -> Result<axum::response::Response> {
    let row: BloodDonation = service::replace(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
