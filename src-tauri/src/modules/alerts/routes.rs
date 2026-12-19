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
    let row: Vec<AlertRow> = service::list(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn contact(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Contact>,
) -> Result<axum::response::Response> {
    let row: Reminder = service::contact(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/alerts/contact/{}", row.id)),
    )
}
async fn reschedule(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Reschedule>,
) -> Result<axum::response::Response> {
    let row: serde_json::Value = service::reschedule(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/alerts/summary", axum::routing::get(summary))
        .route("/alerts", axum::routing::get(list))
        .route("/alerts/contact", axum::routing::post(contact))
        .route("/alerts/reschedule", axum::routing::post(reschedule))
}

async fn summary(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<AlertSummary>>> {
    Ok(ok(service::summary(&s, &h).await?))
}
