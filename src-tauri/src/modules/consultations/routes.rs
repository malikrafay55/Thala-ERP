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
        .route("/consultations/{id}/status", post(status))
        .route("/patients/{id}/growth", get(growth))
        .route(
            "/consultations",
            get(doctor_consultations).post(create_doctor_consultation),
        )
        .route(
            "/consultations/{id}",
            get(doctor_consultation).patch(patch_doctor_consultation),
        )
}
async fn doctor_consultations(
    State(s): State<App>,
    h: HeaderMap,
    Query(q): Query<ClinicalFilter>,
) -> Result<Json<Envelope<Vec<Consultation>>>> {
    let (mut tx, a) = auth::access(&s, &h, "consultations", false).await?;
    let rows = service::doctor_consultations(&mut tx, &a, q.patient_id.as_deref(), None).await?;
    q.list(
        rows,
        |r| r.completed_on.as_deref().unwrap_or(&r.scheduled_on),
        |r| &r.status,
        true,
    )
}
async fn doctor_consultation(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Response> {
    let (mut tx, a) = auth::access(&s, &h, "consultations", false).await?;
    let row = service::get_doctor_consultation(&mut tx, &a, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn create_doctor_consultation(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<ConsultationInput>,
) -> Result<Response> {
    let row = service::create_doctor_consultation(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/consultations/{}", row.id)),
    )
}

async fn status(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<VisitStatus>,
) -> Result<Response> {
    let r = service::status(&s, &h, &key, v).await?;
    record(&r, &r.updated_at, None)
}
async fn growth(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
) -> Result<Json<Envelope<Vec<Growth>>>> {
    Ok(ok(service::growth(&s, &h, &key).await?))
}
async fn patch_doctor_consultation(
    State(s): State<App>,
    h: HeaderMap,
    Path(key): Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<Response> {
    let row = service::patch_doctor_consultation(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
