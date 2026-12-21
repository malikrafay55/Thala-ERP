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
pub async fn audit(tx: &mut Tx<'_>, f: &Filter, admin: bool) -> Result<Vec<AuditLog>> {
    Ok(sqlx::query_as("WITH entries AS (
        SELECT l.*, u.username || CASE u.role WHEN 'super_admin' THEN ' (Super Admin)' ELSE ' (Manager)' END actor_label,
        coalesce(CASE WHEN ?5 THEN coalesce(
          (SELECT voucher_no FROM accounting_vouchers WHERE id=l.record_id),
          (SELECT voucher_no FROM transfers WHERE id=l.record_id),
          (SELECT 'Payroll '||month FROM payroll_runs WHERE id=l.record_id),
          (SELECT 'Payroll '||r.month||', '||s.staff_code FROM payroll_items i JOIN staff s ON s.id=i.staff_id JOIN payroll_runs r ON r.id=i.run_id WHERE i.id=l.record_id),
          (SELECT name||' ('||staff_code||')' FROM staff WHERE id=l.record_id),
          (SELECT full_name||' ('||reg_no||')' FROM patients WHERE id=l.record_id AND ?5),
          (SELECT family_code FROM families WHERE id=l.record_id AND ?5),
          (SELECT username FROM users WHERE id=l.record_id),
          (SELECT receipt_no FROM donations WHERE id=l.record_id),
          (SELECT name FROM lab_metrics WHERE id=l.record_id),
          (SELECT name FROM lab_test_types WHERE id=l.record_id),
          (SELECT name FROM medicines WHERE id=l.record_id),
          (SELECT name FROM villages WHERE id=l.record_id),
          (SELECT name FROM districts WHERE id=l.record_id),
          (SELECT name FROM tehsils WHERE id=l.record_id)) END,
          replace(l.module,'_',' ')||' #'||substr(l.record_id,1,8)) record_label
        FROM audit_logs l JOIN users u ON l.created_by=u.id
        WHERE l.module=coalesce(?1,l.module) AND l.action=coalesce(?2,l.action)
          AND l.record_id=coalesce(?3,l.record_id) AND l.created_by=coalesce(?4,l.created_by))
        SELECT * FROM entries WHERE instr(lower(actor_label||' '||record_label||' '||coalesce(reason,'')),lower(coalesce(?6,'')))>0
        ORDER BY created_at DESC,id LIMIT ?7 OFFSET ?8")
        .bind(&f.module).bind(&f.action).bind(&f.record_id).bind(&f.created_by).bind(admin).bind(&f.q)
        .bind(f.limit()+1).bind(f.start()).fetch_all(&mut **tx).await?)
}
pub async fn password(db: &sqlx::SqlitePool, key: &str) -> Result<String> {
    Ok(sqlx::query_scalar(
        "SELECT password_hash FROM users WHERE id=? AND active=1 AND deleted_at IS NULL",
    )
    .bind(key)
    .fetch_one(db)
    .await?)
}

pub async fn session_start(tx: &mut Tx<'_>, sid: &str) -> Result<String> {
    Ok(sqlx::query_scalar(
        "SELECT created_at FROM sessions WHERE id=? AND revoked_at IS NULL AND deleted_at IS NULL",
    )
    .bind(sid)
    .fetch_one(&mut **tx)
    .await?)
}
pub async fn extend_session(tx: &mut Tx<'_>, sid: &str, expiry: &str, updated: &str) -> Result<()> {
    sqlx::query("UPDATE sessions SET expires_at=?, updated_at=? WHERE id=? AND revoked_at IS NULL AND deleted_at IS NULL")
        .bind(expiry).bind(updated).bind(sid).execute(&mut **tx).await?;
    Ok(())
}
