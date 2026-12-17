pub mod audit;
pub mod auth;
pub mod db;
pub mod error;
pub mod http;
pub mod rbac;
pub mod storage;
pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Micros, true)
}
pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub type Tx<'a> = sqlx::Transaction<'a, sqlx::Sqlite>;
pub mod backup;
pub mod licensing;
pub mod update;
