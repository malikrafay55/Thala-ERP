use super::{models::*, service};
use crate::{
    core::{error::*, http::*},
    App,
};
use axum::{extract::State, http::HeaderMap, response::IntoResponse, Json, Router};
async fn members(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Json<Envelope<Vec<Staff>>> = service::members(&s, &h, v).await?;
    Ok(row.into_response())
}
async fn member(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: Staff = service::member(&s, &h, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn add_member(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<StaffInput>,
) -> Result<axum::response::Response> {
    let row: Staff = service::add_member(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/staff/{}", row.id)),
    )
}
async fn edit_member(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<axum::response::Response> {
    let row: Staff = service::edit_member(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn runs(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Json<Envelope<Vec<PayrollRun>>> = service::runs(&s, &h, v).await?;
    Ok(row.into_response())
}
async fn run(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: PayrollRun = service::run(&s, &h, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn add_run(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<PayrollRunInput>,
) -> Result<axum::response::Response> {
    let row: PayrollRun = service::add_run(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/payroll-runs/{}", row.id)),
    )
}
async fn attendance(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Vec<Attendance> = service::attendance(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn mark(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<AttendanceBatch>,
) -> Result<axum::response::Response> {
    let month = v.month.clone();
    match service::mark(&s, &h, v).await {
        Ok(row) => Ok(ok(row).into_response()),
        Err(e) if e.1 == "ATTENDANCE_LOCKED" => Ok(worded(e, service::lock_message(&month))),
        Err(e) => Err(e),
    }
}
async fn summary(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    Ok(ok(service::summary(&s, &h, v).await?).into_response())
}
async fn undo(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<PayrollUndo>,
) -> Result<axum::response::Response> {
    let row: PayrollRun = service::undo(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn items(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: Vec<PayrollItem> = service::items(&s, &h, &key).await?;
    Ok(ok(row).into_response())
}
async fn adjust(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<Adjustment>,
) -> Result<axum::response::Response> {
    let row: PayrollItem = service::adjust(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn approve(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<Approval>,
) -> Result<axum::response::Response> {
    let row: PayrollRun = service::approve(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/staff", axum::routing::get(members))
        .route("/staff/{id}", axum::routing::get(member))
        .route("/staff", axum::routing::post(add_member))
        .route("/staff/{id}", axum::routing::patch(edit_member))
        .route("/payroll-runs", axum::routing::get(runs))
        .route("/payroll-runs/{id}", axum::routing::get(run))
        .route("/payroll-runs", axum::routing::post(add_run))
        .route("/attendance", axum::routing::get(attendance))
        .route("/attendance", axum::routing::put(mark))
        .route("/payroll-runs/{id}/items", axum::routing::get(items))
        .route("/payroll-items/{id}", axum::routing::patch(adjust))
        .route("/payroll-runs/{id}/approve", axum::routing::post(approve))
        .route("/payroll-runs/{id}/undo", axum::routing::post(undo))
        .route("/attendance/summary", axum::routing::get(summary))
}
