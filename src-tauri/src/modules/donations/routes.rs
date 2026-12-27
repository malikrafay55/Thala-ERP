use super::{models::*, service};
use crate::{
    core::{error::*, http::*},
    App,
};
use axum::{extract::State, http::HeaderMap, response::IntoResponse, Json, Router};
async fn donors(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Json<Envelope<Vec<FinancialDonor>>> = service::donors(&s, &h, v).await?;
    Ok(row.into_response())
}
async fn donor(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: FinancialDonor = service::donor(&s, &h, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn add_donor(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<FinancialDonorInput>,
) -> Result<axum::response::Response> {
    let row: FinancialDonor = service::add_donor(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/financial-donors/{}", row.id)),
    )
}
async fn edit_donor(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<serde_json::Value>,
) -> Result<axum::response::Response> {
    let row: FinancialDonor = service::edit_donor(&s, &h, &key, v).await?;
    record(&row, &row.updated_at, None)
}
async fn donations(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Json<Envelope<Vec<Donation>>> = service::donations(&s, &h, v).await?;
    Ok(row.into_response())
}
async fn donation(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: Donation = service::donation(&s, &h, &key).await?;
    record(&row, &row.updated_at, None)
}
async fn add_donation(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<DonationInput>,
) -> Result<axum::response::Response> {
    let row: Donation = service::add_donation(&s, &h, v).await?;
    record(
        &row,
        &row.updated_at,
        Some(format!("/api/v1/donations/{}", row.id)),
    )
}
async fn overdue(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Vec<Pledge> = service::overdue(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn due(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Query(v): axum::extract::Query<DueWindow>,
) -> Result<axum::response::Response> {
    let row: Vec<PledgeDue> = service::due(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn statement(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    axum::extract::Query(v): axum::extract::Query<Filters>,
) -> Result<axum::response::Response> {
    let row: Statement = service::statement(&s, &h, &key, v).await?;
    Ok(ok(row).into_response())
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/financial-donors", axum::routing::get(donors))
        .route("/financial-donors/{id}", axum::routing::get(donor))
        .route("/financial-donors", axum::routing::post(add_donor))
        .route(
            "/financial-donors/{id}",
            axum::routing::patch(edit_donor).delete(archive),
        )
        .route(
            "/financial-donors/{id}/restore",
            axum::routing::post(restore),
        )
        .route("/donations", axum::routing::get(donations))
        .route("/donations/{id}", axum::routing::get(donation))
        .route("/donations", axum::routing::post(add_donation))
        .route("/pledges/overdue", axum::routing::get(overdue))
        .route("/pledges/due", axum::routing::get(due))
        .route(
            "/financial-donors/{id}/statement",
            axum::routing::get(statement),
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
    let row: FinancialDonor = service::restore(&s, &h, &key, &v.reason).await?;
    record(&row, &row.updated_at, None)
}
