use super::models::*;
use crate::core::{error::*, http::Filter, Tx};
pub async fn user(tx: &mut Tx<'_>, id: &str) -> Result<User> {
    Ok(
        sqlx::query_as("SELECT * FROM users WHERE id=? AND deleted_at IS NULL")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn list(tx: &mut Tx<'_>, f: &Filter) -> Result<Vec<User>> {
    Ok(sqlx::query_as("SELECT * FROM users WHERE deleted_at IS NULL AND username LIKE ? ORDER BY created_at DESC,id LIMIT ? OFFSET ?").bind(format!("%{}%",f.q.as_deref().unwrap_or(""))).bind(f.limit()+1).bind(f.start()).fetch_all(&mut **tx).await?)
}
pub async fn audit(tx: &mut Tx<'_>, f: &Filter) -> Result<Vec<AuditLog>> {
    Ok(sqlx::query_as("SELECT * FROM audit_logs WHERE module=coalesce(?,module) AND action=coalesce(?,action) AND record_id=coalesce(?,record_id) AND created_by=coalesce(?,created_by) ORDER BY created_at DESC,id LIMIT ? OFFSET ?").bind(&f.module).bind(&f.action).bind(&f.record_id).bind(&f.created_by).bind(f.limit()+1).bind(f.start()).fetch_all(&mut **tx).await?)
}
pub async fn password(db: &sqlx::SqlitePool, key: &str) -> Result<String> {
    Ok(sqlx::query_scalar(
        "SELECT password_hash FROM users WHERE id=? AND active=1 AND deleted_at IS NULL",
    )
    .bind(key)
    .fetch_one(db)
    .await?)
}

pub async fn extend_session(tx: &mut Tx<'_>, sid: &str, expiry: &str, updated: &str) -> Result<()> {
    sqlx::query("UPDATE sessions SET expires_at=?, updated_at=? WHERE id=? AND revoked_at IS NULL AND deleted_at IS NULL")
        .bind(expiry).bind(updated).bind(sid).execute(&mut **tx).await?;
    Ok(())
}
