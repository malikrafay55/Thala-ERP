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
pub const BUSY: Error = Error(503, "BUSY");
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        match e {
            sqlx::Error::Database(ref d)
                if d.is_unique_violation() || d.is_foreign_key_violation() =>
            {
                CONFLICT
            }
            sqlx::Error::RowNotFound => MISSING,
            sqlx::Error::PoolTimedOut => BUSY,
            // SQLITE_BUSY or SQLITE_LOCKED (any extended code): another save held the database
            // past the busy timeout. Nothing was written; the caller may try again.
            sqlx::Error::Database(ref d)
                if d.code()
                    .and_then(|c| c.parse::<i32>().ok())
                    .is_some_and(|c| matches!(c & 0xff, 5 | 6)) =>
            {
                BUSY
            }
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

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::{sqlite::SqliteConnectOptions, Connection, Executor};
    /// A save that cannot get the write lock in time answers 503 BUSY (try again), not 500.
    #[tokio::test]
    async fn a_locked_database_is_busy_not_internal() {
        let dir = tempfile::tempdir().unwrap();
        let opts = SqliteConnectOptions::new()
            .filename(dir.path().join("busy.db"))
            .create_if_missing(true);
        let mut holder = sqlx::SqliteConnection::connect_with(&opts).await.unwrap();
        holder.execute("CREATE TABLE t(x)").await.unwrap();
        holder.execute("BEGIN IMMEDIATE").await.unwrap();
        let mut other =
            sqlx::SqliteConnection::connect_with(&opts.busy_timeout(std::time::Duration::ZERO))
                .await
                .unwrap();
        let e: Error = other.execute("BEGIN IMMEDIATE").await.unwrap_err().into();
        assert_eq!((e.0, e.1), (503, "BUSY"));
        holder.execute("ROLLBACK").await.unwrap();
        // Other database errors stay as they were.
        let e: Error = other
            .execute("INSERT INTO missing VALUES(1)")
            .await
            .unwrap_err()
            .into();
        assert_eq!((e.0, e.1), (500, "INTERNAL"));
    }
}
