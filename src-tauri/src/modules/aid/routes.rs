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
async fn aid(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ResourceFilter>,
) -> Result<Json<Envelope<Vec<Aid>>>> {
    let (mut tx, a) = auth::access(&s, &h, "aid", false).await?;

    let rows = service::aid(&mut tx, &a, None, q.patient_id.as_deref()).await?;
    q.select(rows, "aid", |x| (&x.id, &x.created_at, &x.paid_on))
}
async fn one_aid(State(s): State<App>, h: HeaderMap, Path(key): Path<String>) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "aid", false).await?;
    let r = service::one_aid(&mut tx, &a, &key).await?;
    record(&r, &r.updated_at, None)
}
async fn create_aid(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<AidInput>,
) -> Result<Response> {
    let r = service::create_aid(&s, &h, v).await?;
    record(&r, &r.updated_at, Some(format!("/api/v1/aid/{}", r.id)))
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/aid", get(aid).post(create_aid))
        .route("/aid/{id}", get(one_aid))
}
