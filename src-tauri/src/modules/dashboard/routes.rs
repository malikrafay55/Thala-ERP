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
pub fn router() -> Router<App> {
    Router::new()
        .route("/reports/{key}", get(report))
        .route("/dashboard", axum::routing::get(overview))
}
use axum::routing::get;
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
