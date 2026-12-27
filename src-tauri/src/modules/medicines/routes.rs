use super::{models::*, service};
use crate::{
    core::{auth, error::*, http::*},
    App,
};
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Response,
    routing::get,
    Json, Router,
};
async fn medicines(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ResourceFilter>,
) -> Result<Json<Envelope<Vec<Medicine>>>> {
    let (mut tx, a) = auth::access(&s, &h, "medicines", false).await?;

    let rows = service::medicines(&mut tx, &a, None).await?;
    q.select(rows, "medicines", |x| (&x.id, &x.created_at, &x.name))
}
async fn one_medicines(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "medicines", false).await?;
    let r = service::one_medicines(&mut tx, &a, &key).await?;
    record(&r, &r.updated_at, None)
}
async fn create_medicines(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<MedicineInput>,
) -> Result<Response> {
    let r = service::create_medicines(&s, &h, v).await?;
    record(
        &r,
        &r.updated_at,
        Some(format!("/api/v1/medicines/{}", r.id)),
    )
}
async fn edit_medicines(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let r = service::edit_medicines(&s, &h, &key, v, false).await?;
    record(&r, &r.updated_at, None)
}
async fn retire_medicines(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let r = service::edit_medicines(&s, &h, &key, v, true).await?;
    record(&r, &r.updated_at, None)
}
async fn stock_batches(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ResourceFilter>,
) -> Result<Json<Envelope<Vec<Batch>>>> {
    let (mut tx, a) = auth::access(&s, &h, "medicines", false).await?;
    if q.patient_id.is_some() {
        return Err(INVALID);
    }
    let rows = service::stock_batches(&mut tx, &a, None).await?;
    q.select(rows, "stock-batches", |x| {
        (&x.id, &x.created_at, &x.received_on)
    })
}
async fn one_stock_batches(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "medicines", false).await?;
    let r = service::one_stock_batches(&mut tx, &a, &key).await?;
    record(&r, &r.updated_at, None)
}
async fn create_stock_batches(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<BatchInput>,
) -> Result<Response> {
    let r = service::create_stock_batches(&s, &h, v).await?;
    record(
        &r,
        &r.updated_at,
        Some(format!("/api/v1/stock-batches/{}", r.id)),
    )
}
async fn issues(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ResourceFilter>,
) -> Result<Json<Envelope<Vec<Issue>>>> {
    let (mut tx, a) = auth::access(&s, &h, "medicines", false).await?;

    let rows = service::issues(&mut tx, &a, None, q.patient_id.as_deref()).await?;
    q.select(rows, "issues", |x| (&x.id, &x.created_at, &x.issued_on))
}
async fn one_issues(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "medicines", false).await?;
    let r = service::one_issues(&mut tx, &a, &key).await?;
    record(&r, &r.updated_at, None)
}
async fn create_issues(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<IssueInput>,
) -> Result<Response> {
    let r = service::create_issues(&s, &h, v).await?;
    record(&r, &r.updated_at, Some(format!("/api/v1/issues/{}", r.id)))
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/stock", get(stock))
        .route("/patients/{id}/repeat-preview", get(preview))
        .route("/patients/{id}/repeat", axum::routing::post(repeat))
        .route(
            "/patients/{id}/usual-medicines",
            get(usual).post(issue_usual),
        )
        .route("/medicines", get(medicines).post(create_medicines))
        .route("/medicines/{id}", get(one_medicines).patch(edit_medicines))
        .route(
            "/medicines/{id}/retire",
            axum::routing::post(retire_medicines),
        )
        .route(
            "/stock-batches",
            get(stock_batches).post(create_stock_batches),
        )
        .route("/stock-batches/{id}", get(one_stock_batches))
        .route("/issues", get(issues).post(create_issues))
        .route("/issues/{id}", get(one_issues))
}
async fn stock(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<StockFilter>,
) -> Result<Json<Envelope<Vec<Stock>>>> {
    Ok(ok(service::stock(&s, &h, q).await?))
}
async fn preview(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Query(q): Query<Period>,
) -> Result<Json<Envelope<Vec<IssueInput>>>> {
    Ok(ok(service::preview(&s, &h, &id, &q.month).await?))
}
async fn usual(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Envelope<Vec<UsualMedicine>>>> {
    Ok(ok(service::usual(&s, &h, &id).await?))
}
async fn issue_usual(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<IssueUsual>,
) -> Result<Json<Envelope<Vec<Issue>>>> {
    Ok(ok(service::issue_usual(&s, &h, &id, v).await?))
}
async fn repeat(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Repeat>,
) -> Result<Json<Envelope<Vec<Issue>>>> {
    Ok(ok(service::repeat(&s, &h, &id, v).await?))
}
