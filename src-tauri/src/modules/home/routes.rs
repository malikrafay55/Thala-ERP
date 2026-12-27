use super::{models::*, service};
use crate::{
    core::{error::*, http::*},
    App,
};
use axum::{extract::State, http::HeaderMap, routing::get, Json, Router};
pub fn router() -> Router<App> {
    Router::new()
        .route("/home/today", get(today))
        .route("/home/follow-up", get(follow_up))
        .route("/home/month", get(month))
        .route("/home/setup", get(setup))
        .route("/home/early", get(early))
}
async fn early(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<Vec<QueueRow>>>> {
    Ok(ok(service::early(&s, &h).await?))
}
async fn today(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<HomeToday>>> {
    Ok(ok(service::today(&s, &h).await?))
}
async fn follow_up(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<FollowUp>>> {
    Ok(ok(service::follow_up(&s, &h).await?))
}
async fn month(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<MonthSoFar>>> {
    Ok(ok(service::month(&s, &h).await?))
}
async fn setup(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<Vec<SetupStep>>>> {
    Ok(ok(service::setup(&s, &h).await?))
}
