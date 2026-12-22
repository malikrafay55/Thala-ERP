use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
#[derive(Debug)]
pub struct Error(pub u16, pub &'static str);
pub type Result<T> = std::result::Result<T, Error>;
pub const DENIED: Error = Error(403, "FORBIDDEN");
pub const AUTH: Error = Error(401, "UNAUTHENTICATED");
pub const INVALID: Error = Error(400, "INVALID_INPUT");
pub const MISSING: Error = Error(404, "NOT_FOUND");
pub const CONFLICT: Error = Error(409, "CONFLICT");
pub const INTERNAL: Error = Error(500, "INTERNAL");
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        match e {
            sqlx::Error::Database(ref d)
                if d.is_unique_violation() || d.is_foreign_key_violation() =>
            {
                CONFLICT
            }
            sqlx::Error::RowNotFound => MISSING,
            sqlx::Error::PoolTimedOut => Error(503, "BUSY"),
            _ => INTERNAL,
        }
    }
}
/// An error whose message is worded for staff by the server (for example with the month in it).
/// The code stays machine-readable; the client shows the message as given.
pub fn worded(e: Error, message: String) -> Response {
    (
        StatusCode::from_u16(e.0).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        Json(json!({"error":{"code":e.1,"message":message,"request_id":super::id()}})),
    )
        .into_response()
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (
            StatusCode::from_u16(self.0).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            Json(json!({"error":{"code":self.1,"message":self.1,"request_id":super::id()}})),
        )
            .into_response()
    }
}
