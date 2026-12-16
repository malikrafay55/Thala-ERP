use super::{models::*, service};
use crate::{
    core::{error::*, http::*},
    App,
};
use axum::{extract::State, http::HeaderMap, response::IntoResponse, Json, Router};
async fn board(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Vec<DemandRow> = service::board(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn children(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Vec<DemandChild> = service::children(&s, &h, &key, v).await?;
    Ok(ok(row).into_response())
}
async fn nearby(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Vec<BloodDonor> = service::nearby(&s, &h, &key, v).await?;
    Ok(ok(row).into_response())
}
async fn arrange(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<Arrangement>,
) -> Result<axum::response::Response> {
    let row: Transfusion = service::arrange(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/demand", axum::routing::get(board))
        .route("/demand/{group}/children", axum::routing::get(children))
        .route("/demand/{group}/donors", axum::routing::get(nearby))
        .route("/demand/{id}/arrangement", axum::routing::post(arrange))
}
