pub mod audit;
pub mod auth;
pub mod db;
pub mod error;
pub mod export_name;
pub mod http;
pub mod rbac;
pub mod storage;
pub mod text;
pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Micros, true)
}
pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
/// Designated system actor created by migration 003. Owns seeded reference data and never signs in.
pub const SYSTEM_ACTOR: &str = "00000000-0000-4000-8000-000000000000";
pub type Tx<'a> = sqlx::Transaction<'a, sqlx::Sqlite>;
pub mod backup;
pub mod licensing;
pub mod startup;
pub mod update;
