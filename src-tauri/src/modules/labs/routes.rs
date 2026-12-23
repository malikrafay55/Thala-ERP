use super::{models::*, service};
use crate::{
    core::{auth, error::*, http::*},
    App,
};
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Response,
    routing::{get, put},
    Json, Router,
};
pub fn router() -> Router<App> {
    Router::new()
        .route(
            "/lab-test-types/{id}/retire",
            axum::routing::post(retire_lab_test_type),
        )
        .route(
            "/lab-metrics/{id}/retire",
            axum::routing::post(retire_lab_metric),
        )
        .route("/lab-test-types/usage", get(lab_type_usage))
        .route("/patients/{id}/lab-comparison", get(comparison))
        .route("/lab-reports/{id}/values", put(values))
        .route(
            "/lab-test-types",
            get(lab_test_types).post(create_lab_test_type),
        )
        .route(
            "/lab-test-types/{id}",
            get(lab_test_type).patch(patch_lab_test_type),
        )
        .route("/lab-metrics", get(lab_metrics).post(create_lab_metric))
        .route("/lab-metrics/{id}", get(lab_metric).patch(patch_lab_metric))
        .route("/lab-orders", get(lab_orders).post(create_lab_order))
        .route("/lab-orders/{id}", get(lab_order).patch(patch_lab_order))
        .route("/lab-reports", get(lab_reports).post(create_lab_report))
        .route("/lab-reports/{id}", get(lab_report).patch(patch_lab_report))
}
async fn lab_test_types(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ClinicalFilter>,
) -> Result<Json<Envelope<Vec<LabTestType>>>> {
    let (mut tx, a) = auth::access(&s, &h, "labs", false).await?;
    let rows = service::lab_test_types(&mut tx, &a, None).await?;
    q.list(
        &s,
        &a,
        "lab-test-types",
        rows,
        |_| "",
        |_| "",
        false,
        |r| vec![r.id.clone()],
    )
}
/// Reports and orders per live category, so Settings can say why Retire is unavailable.
async fn lab_type_usage(
    State(s): State<App>,
    h: HeaderMap,
) -> Result<Json<Envelope<Vec<LabTypeUsage>>>> {
    let (mut tx, a) = auth::access(&s, &h, "labs", false).await?;
    Ok(ok(service::lab_type_usage(&mut tx, &a).await?))
}
async fn lab_test_type(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "labs", false).await?;
    let row = service::get_lab_test_type(&mut tx, &a, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn create_lab_test_type(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<LabTestTypeInput>,
) -> Result<Response> {
    let row = service::create_lab_test_type(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/lab-test-types/{}", row.id)),
    )
}

async fn lab_metrics(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ClinicalFilter>,
) -> Result<Json<Envelope<Vec<LabMetric>>>> {
    let (mut tx, a) = auth::access(&s, &h, "labs", false).await?;
    let rows = service::lab_metrics(&mut tx, &a, None).await?;
    q.list(
        &s,
        &a,
        "lab-metrics",
        rows,
        |_| "",
        |_| "",
        false,
        |r| vec![r.id.clone()],
    )
}
async fn lab_metric(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "labs", false).await?;
    let row = service::get_lab_metric(&mut tx, &a, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn create_lab_metric(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<LabMetricInput>,
) -> Result<Response> {
    let row = service::create_lab_metric(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/lab-metrics/{}", row.id)),
    )
}

async fn lab_orders(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ClinicalFilter>,
) -> Result<Json<Envelope<Vec<LabOrder>>>> {
    let (mut tx, a) = auth::access(&s, &h, "labs", false).await?;
    let rows = service::lab_orders(&mut tx, &a, q.patient_id.as_deref(), None).await?;
    q.list(
        &s,
        &a,
        "lab-orders",
        rows,
        |r| &r.due_on,
        |_| "",
        true,
        |r| vec![r.due_on.clone(), r.created_at.clone(), r.id.clone()],
    )
}
async fn lab_order(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "labs", false).await?;
    let row = service::get_lab_order(&mut tx, &a, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn create_lab_order(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<LabOrderInput>,
) -> Result<Response> {
    let row = service::create_lab_order(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/lab-orders/{}", row.id)),
    )
}

async fn lab_reports(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ClinicalFilter>,
) -> Result<Json<Envelope<Vec<LabReport>>>> {
    service::clinical_page(&s, &h, q).await
}
async fn lab_report(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "labs", false).await?;
    let row = service::get_lab_report(&mut tx, &a, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn create_lab_report(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<LabReportInput>,
) -> Result<Response> {
    let row = service::create_lab_report(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/lab-reports/{}", row.id)),
    )
}

async fn values(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<Values>,
) -> Result<Response> {
    let r = service::values(&s, &h, &key, v).await?;
    record(&r, &r.updated_at, None)
}
async fn comparison(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Query(v): Query<Selection>,
) -> Result<Json<Envelope<Vec<Comparison>>>> {
    Ok(ok(service::comparison(&s, &h, &key, &v.report_ids).await?))
}
async fn patch_lab_test_type(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let row = service::patch_lab_test_type(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn retire_lab_test_type(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<Reason>,
) -> Result<Response> {
    let row = service::retire_lab_test_type(&s, &h, &key, &v.reason).await?;
    record(&row, &row.updated_at, None)
}
async fn patch_lab_metric(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let row = service::patch_lab_metric(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn retire_lab_metric(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<Reason>,
) -> Result<Response> {
    let row = service::retire_lab_metric(&s, &h, &key, &v.reason).await?;
    record(&row, &row.updated_at, None)
}
async fn patch_lab_order(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let row = service::patch_lab_order(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn patch_lab_report(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let row = service::patch_lab_report(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Reason {
    reason: String,
}
