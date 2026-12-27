use super::{models::*, service};
use crate::{
    core::{error::*, http::*},
    App,
};
use axum::{extract::State, http::HeaderMap, response::IntoResponse, Router};
async fn overview(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Overview = service::overview(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn money(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Overview = service::money(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/csv/{module}", axum::routing::post(save_table))
        .route("/reports/{key}/save", axum::routing::post(save))
        .route("/reports/{key}", get(report))
        .route("/dashboard", axum::routing::get(overview))
        .route("/dashboard/money", axum::routing::get(money))
}
use axum::routing::get;
async fn save_table(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(module): axum::extract::Path<String>,
    axum::Json(r): axum::Json<Report>,
) -> Result<impl IntoResponse> {
    Ok(ok(service::save_table(&s, &h, &module, r).await?))
}
async fn save(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    axum::extract::Query(f): axum::extract::Query<Filters>,
) -> Result<impl IntoResponse> {
    Ok(ok(service::save_csv(&s, &h, &key, &f).await?))
}
async fn report(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    axum::extract::Query(f): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let r = service::report(&s, &h, &key, &f).await?;
    match f.format.as_deref() {
        Some("csv") => Ok((
            [("content-type", "text/csv; charset=utf-8")],
            service::csv(&r),
        )
            .into_response()),
        None | Some("a4" | "json") => Ok(ok(r).into_response()),
        _ => Err(INVALID),
    }
}
