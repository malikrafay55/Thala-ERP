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
/// SQL condition "`column` equals bound parameter `?n`" for an optional filter, written so
/// SQLite can answer it from an index. `(?n IS NULL OR column=?n)` never uses one, so a
/// lookup by id scanned the whole table. Both forms still name `?n`, so the caller binds the
/// same parameters either way; with no value the condition is `?n IS NULL` (always true).
pub fn only(column: &str, n: u8, value: Option<&str>) -> String {
    if value.is_some() {
        format!("{column}=?{n}")
    } else {
        format!("?{n} IS NULL")
    }
}
pub mod backup;
pub mod licensing;
pub mod startup;
pub mod update;
#[cfg(test)]
mod tests {
    use super::only;
    async fn plan(db: &sqlx::SqlitePool, sql: &str, value: Option<&str>) -> String {
        let rows: Vec<(i64, i64, i64, String)> =
            sqlx::query_as(sqlx::AssertSqlSafe(format!("EXPLAIN QUERY PLAN {sql}")))
                .bind(value)
                .fetch_all(db)
                .await
                .unwrap();
        rows.into_iter().map(|r| r.3).collect::<Vec<_>>().join("; ")
    }
    #[tokio::test]
    async fn only_lets_a_lookup_use_its_index_and_keeps_every_row_without_a_value() {
        let db = super::db::memory().await.unwrap();
        let old = "SELECT * FROM transfusions WHERE (?1 IS NULL OR patient_id=?1)";
        // The old form scans the whole table even when a child is given.
        assert!(plan(&db, old, Some("p"))
            .await
            .contains("SCAN transfusions"));
        for (column, index) in [
            ("id", "sqlite_autoindex_transfusions_1"),
            ("patient_id", "ix_transfusions_patient_id"),
        ] {
            let sql = format!(
                "SELECT * FROM transfusions WHERE {}",
                only(column, 1, Some("x"))
            );
            let p = plan(&db, &sql, Some("x")).await;
            assert!(p.contains(&format!("USING INDEX {index}")), "{column}: {p}");
        }
        // Without a value the condition is always true and still names ?1.
        assert_eq!(only("patient_id", 1, None), "?1 IS NULL");
        assert_eq!(only("m.id", 2, Some("k")), "m.id=?2");
        let total: i64 = sqlx::query_scalar("SELECT count(*) FROM districts")
            .fetch_one(&db)
            .await
            .unwrap();
        let all: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT count(*) FROM districts WHERE {}",
            only("id", 1, None)
        )))
        .bind(Option::<&str>::None)
        .fetch_one(&db)
        .await
        .unwrap();
        assert!(total > 0);
        assert_eq!(all, total);
    }
}
