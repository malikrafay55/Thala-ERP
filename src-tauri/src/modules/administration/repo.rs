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
    let area = match &f.area {
        Some(a) => Some(
            serde_json::to_string(crate::core::audit::area_modules(a).ok_or(INVALID)?)
                .map_err(|_| INTERNAL)?,
        ),
        None => None,
    };
    // Only the requested page is labelled. Without a search the newest entries are paged
    // directly. A search first finds the records whose label holds the text (each table read
    // once), then pages the entries by actor, reason or those records, and labels that page.
    // Only a text with a space, or one that a label not taken from a record could hold
    // ("Record", "Sign-in session"), still labels every entry the filters allow before paging.
    let sql = audit_query(search_mode(f.q.as_deref()));
    let mut rows: Vec<AuditLog> = sqlx::query_as(&sql)
        .bind(&f.module)
        .bind(&f.action)
        .bind(&f.record_id)
        .bind(&f.created_by)
        .bind(admin)
        .bind(&f.q)
        .bind(f.limit() + 1)
        .bind(f.start())
        .bind(area)
        .fetch_all(&mut **tx)
        .await?;
    for r in &mut rows {
        crate::core::audit::describe(r);
    }
    Ok(rows)
}
/// How an audit search is answered.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Search {
    /// No search text: page the newest entries.
    None,
    /// Page the entries whose actor, reason or record label holds the text, then label the page.
    Candidates,
    /// Label every entry the filters allow, then match and page.
    Full,
}
/// Labels the audit list gives entries whose record has no label of its own.
const FALLBACK_LABELS: [&str; 4] = [
    "support session",
    "sign-in session",
    "number sequence",
    "record",
];
pub(super) fn search_mode(q: Option<&str>) -> Search {
    match q.map(str::to_lowercase) {
        None => Search::None,
        Some(q) if q.is_empty() => Search::None,
        // Actor, label and reason are matched as one text joined by spaces, so a text with a
        // space may span two of them.
        Some(q) if q.contains(' ') || FALLBACK_LABELS.iter().any(|l| l.contains(&q)) => {
            Search::Full
        }
        Some(_) => Search::Candidates,
    }
}
/// The audit list query with or without a search (see [`audit_query`]).
#[cfg(test)]
pub(super) fn audit_sql(search: bool) -> String {
    audit_query(if search { Search::Full } else { Search::None })
}
/// Records whose label holds ?6 (Super Admin view only, ?5), one read of each table.
const LABEL_CANDIDATES: &str = "SELECT id FROM accounting_vouchers WHERE instr(lower(voucher_no),lower(?6))>0
          UNION ALL SELECT id FROM transfers WHERE instr(lower(voucher_no),lower(?6))>0
          UNION ALL SELECT id FROM payroll_runs WHERE instr(lower('Salary '||month),lower(?6))>0
          UNION ALL SELECT i.id FROM payroll_items i JOIN staff s ON s.id=i.staff_id JOIN payroll_runs r ON r.id=i.run_id WHERE instr(lower('Salary '||r.month||', '||s.staff_code),lower(?6))>0
          UNION ALL SELECT t.id FROM transfusions t JOIN patients p ON p.id=t.patient_id WHERE instr(lower('Transfusion for '||p.full_name||' ('||p.reg_no||') due '||coalesce(t.due_on,t.performed_on)),lower(?6))>0
          UNION ALL SELECT id FROM blood_donors WHERE instr(lower(name||' ('||blood_group||')'),lower(?6))>0
          UNION ALL SELECT d.id FROM blood_donations d JOIN blood_donors b ON b.id=d.donor_id WHERE instr(lower('Blood donation by '||b.name||' on '||d.donated_on),lower(?6))>0
          UNION ALL SELECT z.id FROM sessions z JOIN users x ON x.id=z.user_id WHERE instr(lower('Sign-in session of '||x.username),lower(?6))>0
          UNION ALL SELECT 'license-mode' WHERE instr('licence',lower(?6))>0
          UNION ALL SELECT 'clinic-settings' WHERE instr('clinic settings',lower(?6))>0
          UNION ALL SELECT g.id FROM user_permissions g JOIN users x ON x.id=g.user_id WHERE instr(lower('Permissions of '||x.username),lower(?6))>0
          UNION ALL SELECT id FROM staff WHERE instr(lower(name||' ('||staff_code||')'),lower(?6))>0
          UNION ALL SELECT id FROM patients WHERE instr(lower(full_name||' ('||reg_no||')'),lower(?6))>0
          UNION ALL SELECT id FROM families WHERE instr(lower(family_code),lower(?6))>0
          UNION ALL SELECT id FROM users WHERE instr(lower(username),lower(?6))>0
          UNION ALL SELECT id FROM donations WHERE instr(lower(receipt_no),lower(?6))>0
          UNION ALL SELECT id FROM lab_metrics WHERE instr(lower(name),lower(?6))>0
          UNION ALL SELECT id FROM lab_test_types WHERE instr(lower(name),lower(?6))>0
          UNION ALL SELECT id FROM medicines WHERE instr(lower(name),lower(?6))>0
          UNION ALL SELECT id FROM villages WHERE instr(lower(name),lower(?6))>0
          UNION ALL SELECT id FROM districts WHERE instr(lower(name),lower(?6))>0
          UNION ALL SELECT id FROM tehsils WHERE instr(lower(name),lower(?6))>0";
/// The audit list query. The page is read through index audit_recent (migration 016) and only
/// the page is labelled, except in [`Search::Full`].
pub(super) fn audit_query(search: Search) -> String {
    let candidates = format!(
        "AND (instr(lower(coalesce(l.reason,'')),lower(?6))>0
          OR instr(lower(u.username||CASE u.role WHEN 'super_admin' THEN ' (Super Admin)' ELSE ' (Manager)' END),lower(?6))>0
          OR (?5 AND l.record_id IN ({LABEL_CANDIDATES})))"
    );
    let (filter, inner_page, outer_page) = match search {
        Search::None => ("", "ORDER BY l.created_at DESC,l.id LIMIT ?7 OFFSET ?8", ""),
        Search::Candidates => (
            candidates.as_str(),
            "ORDER BY l.created_at DESC,l.id LIMIT ?7 OFFSET ?8",
            "",
        ),
        Search::Full => ("", "", "LIMIT ?7 OFFSET ?8"),
    };
    format!("WITH chosen AS (
        SELECT l.* FROM audit_logs l JOIN users u ON l.created_by=u.id
        WHERE l.module=coalesce(?1,l.module) AND l.action=coalesce(?2,l.action)
          AND (?9 IS NULL OR l.module IN (SELECT value FROM json_each(?9)))
          AND l.record_id=coalesce(?3,l.record_id) AND l.created_by=coalesce(?4,l.created_by)
        {filter}
        {inner_page}),
        entries AS (
        SELECT l.*, u.username || CASE u.role WHEN 'super_admin' THEN ' (Super Admin)' ELSE ' (Manager)' END actor_label,
        coalesce(CASE WHEN ?5 THEN coalesce(
          (SELECT voucher_no FROM accounting_vouchers WHERE id=l.record_id),
          (SELECT voucher_no FROM transfers WHERE id=l.record_id),
          (SELECT 'Salary '||month FROM payroll_runs WHERE id=l.record_id),
          (SELECT 'Salary '||r.month||', '||s.staff_code FROM payroll_items i JOIN staff s ON s.id=i.staff_id JOIN payroll_runs r ON r.id=i.run_id WHERE i.id=l.record_id),
          (SELECT 'Transfusion for '||p.full_name||' ('||p.reg_no||') due '||coalesce(t.due_on,t.performed_on) FROM transfusions t JOIN patients p ON p.id=t.patient_id WHERE t.id=l.record_id AND ?5),
          (SELECT name||' ('||blood_group||')' FROM blood_donors WHERE id=l.record_id),
          (SELECT 'Blood donation by '||b.name||' on '||d.donated_on FROM blood_donations d JOIN blood_donors b ON b.id=d.donor_id WHERE d.id=l.record_id),
          (SELECT 'Sign-in session of '||x.username FROM sessions z JOIN users x ON x.id=z.user_id WHERE z.id=l.record_id),
          (SELECT 'Licence' WHERE l.record_id='license-mode'),
          (SELECT 'Clinic settings' WHERE l.record_id='clinic-settings'),
          (SELECT 'Permissions of '||x.username FROM user_permissions g JOIN users x ON x.id=g.user_id WHERE g.id=l.record_id),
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
          CASE WHEN l.action='VENDOR_SUPPORT' THEN 'Support session' END,
          CASE WHEN l.module='auth' THEN 'Sign-in session' END,
          CASE WHEN EXISTS(SELECT 1 FROM code_counters WHERE id=l.record_id) THEN 'Number sequence' END,
          'Record') record_label,
        b.target backup_target,b.operation backup_operation
        FROM chosen l JOIN users u ON l.created_by=u.id LEFT JOIN backup_logs b ON b.id=l.record_id)
        SELECT * FROM entries WHERE instr(lower(actor_label||' '||record_label||' '||coalesce(reason,'')),lower(coalesce(?6,'')))>0
        ORDER BY created_at DESC,id {outer_page}")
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
