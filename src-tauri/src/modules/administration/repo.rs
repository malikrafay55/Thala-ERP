use super::models::*;
use crate::core::{error::*, http::Filter, Tx};
pub async fn branding(tx: &mut Tx<'_>) -> Result<Option<(String, String, bool, String)>> {
    Ok(sqlx::query_as("SELECT id,organization,logo IS NOT NULL,updated_at FROM clinic_branding WHERE deleted_at IS NULL").fetch_optional(&mut **tx).await?)
}
pub async fn logo(tx: &mut Tx<'_>) -> Result<Option<Option<Vec<u8>>>> {
    Ok(
        sqlx::query_scalar("SELECT logo FROM clinic_branding WHERE deleted_at IS NULL")
            .fetch_optional(&mut **tx)
            .await?,
    )
}
pub async fn save_branding(
    tx: &mut Tx<'_>,
    id: &str,
    actor: &str,
    name: &str,
    logo: Option<&[u8]>,
) -> Result<()> {
    sqlx::query("INSERT INTO clinic_branding(id,created_at,updated_at,created_by,updated_by,organization,logo) VALUES(?1,?2,?2,?3,?3,?4,?5) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,updated_by=excluded.updated_by,organization=excluded.organization,logo=excluded.logo")
        .bind(id).bind(crate::core::now()).bind(actor).bind(name).bind(logo).execute(&mut **tx).await?;
    Ok(())
}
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
    // directly. A one-word search first finds the records whose label holds the text (each table
    // read once), then pages the entries by actor, reason or those records, and labels that
    // page. A search of several words keeps only the entries in which every word is found in the
    // actor, the reason or the record label (each word's records found the same way), and labels
    // just those before matching the whole text; a word that a label not taken from a record
    // could hold ("Sign-in session") also keeps the entries that get that label.
    let search = search_mode(f.q.as_deref());
    let words = match search {
        Search::Words(_) => search_words(f.q.as_deref().unwrap_or_default()),
        _ => vec![],
    };
    let sql = audit_query(search, &words);
    let mut query = sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(&f.module)
        .bind(&f.action)
        .bind(&f.record_id)
        .bind(&f.created_by)
        .bind(admin)
        .bind(&f.q)
        .bind(f.limit() + 1)
        .bind(f.start())
        .bind(area);
    for w in &words {
        query = query.bind(*w);
    }
    let mut rows: Vec<AuditLog> = query.fetch_all(&mut **tx).await?;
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
    /// Keep the entries in which each of these many words (see [`search_words`]) is in the
    /// actor, the reason or the record label, then match the whole text on those only, newest
    /// first until the page is full.
    Words(usize),
    /// Label every entry the filters allow, then match and page. Only the tests use it, as the
    /// reference the other searches must equal.
    #[cfg_attr(not(test), allow(dead_code))]
    Full,
}
/// Labels the audit list gives entries whose record has no label of its own.
const FALLBACK_LABELS: [&str; 4] = [
    "support session",
    "sign-in session",
    "number sequence",
    "record",
];
/// Most words of one search used to narrow the entries; the whole text is still matched.
pub(super) const SEARCH_WORDS: usize = 8;
/// Whether a label the list gives entries without a record label of their own holds `word`.
fn fallback_word(word: &str) -> bool {
    let w = word.to_lowercase();
    FALLBACK_LABELS.iter().any(|l| l.contains(&w))
}
/// Entries that get each fallback label when their record has no label of its own: the
/// condition for "support session", "sign-in session" and "number sequence". "Record" can be
/// any entry, so a word it holds narrows nothing.
const FALLBACK_WHEN: [(&str, &str); 3] = [
    ("support session", "l.action='VENDOR_SUPPORT'"),
    ("sign-in session", "l.module='auth'"),
    (
        "number sequence",
        "l.record_id IN (SELECT id FROM code_counters)",
    ),
];
/// The words of a search that narrow the entries: split at white space, without the ones the
/// fallback label "record" holds (those can match any entry), at most [`SEARCH_WORDS`].
///
/// Actor, label and reason are matched as one text joined by single spaces. A word has no
/// space in it, so wherever the whole text matches, each of its words lies inside the actor,
/// the label or the reason. Keeping only those entries therefore never drops a match.
pub(super) fn search_words(q: &str) -> Vec<&str> {
    q.split_whitespace()
        .filter(|w| !"record".contains(&w.to_lowercase()))
        .take(SEARCH_WORDS)
        .collect()
}
pub(super) fn search_mode(q: Option<&str>) -> Search {
    let Some(q) = q.filter(|q| !q.is_empty()) else {
        return Search::None;
    };
    // Spaces alone: the joined text always holds a space, so every entry matches.
    if q.chars().all(|c| c == ' ') {
        return Search::None;
    }
    if !q.contains(' ') && q.split_whitespace().count() == 1 && !fallback_word(q) {
        Search::Candidates
    } else {
        Search::Words(search_words(q).len())
    }
}
/// The audit list query with or without a search (see [`audit_query`]).
#[cfg(test)]
pub(super) fn audit_sql(search: bool) -> String {
    audit_query(if search { Search::Full } else { Search::None }, &[])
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
/// The label the list shows for the record of audit entry `l` (Super Admin view only, ?5).
const RECORD_LABEL: &str = "coalesce(CASE WHEN ?5 THEN coalesce(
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
          'Record')";
/// The actor label of audit entry `l` written by user `u`.
const ACTOR_LABEL: &str =
    "u.username||CASE u.role WHEN 'super_admin' THEN ' (Super Admin)' ELSE ' (Manager)' END";
/// The entries whose actor, reason or record holds the search word bound as `?{n}`, and, when
/// `word` is that word and a fallback label holds it, the entries that may get that label.
fn word_filter(n: usize, word: &str) -> String {
    let labels = LABEL_CANDIDATES.replace("?6", &format!("?{n}"));
    let w = word.to_lowercase();
    let fallback: String = FALLBACK_WHEN
        .iter()
        .filter(|(label, _)| !w.is_empty() && label.contains(&w))
        .map(|(_, when)| format!(" OR {when}"))
        .collect();
    format!(
        "AND (instr(lower(coalesce(l.reason,'')),lower(?{n}))>0
          OR instr(lower({ACTOR_LABEL}),lower(?{n}))>0
          OR (?5 AND l.record_id IN ({labels})){fallback})"
    )
}
/// The audit list query. The entries are read newest first through index audit_recent
/// (migration 016) and the scan stops when the page is full, except in [`Search::Full`], which
/// labels every entry the filters allow (kept to check the others against). [`Search::Words`]
/// labels only the entries holding every one of `words` (see [`search_words`]), to match the
/// whole text; the words are bound after the nine common parameters, as ?10, ?11 and so on.
pub(super) fn audit_query(search: Search, words: &[&str]) -> String {
    let filter = match search {
        Search::None | Search::Full => String::new(),
        Search::Candidates => word_filter(6, ""),
        // Each word narrows the entries first; the whole text is then matched on the label of
        // only the entries left, newest first, so the scan stops once the page is full.
        Search::Words(n) => format!(
            "{}\nAND instr(lower({ACTOR_LABEL}||' '||{RECORD_LABEL}||' '||coalesce(l.reason,'')),lower(coalesce(?6,'')))>0",
            words
                .iter()
                .take(n)
                .enumerate()
                .map(|(i, w)| word_filter(10 + i, w))
                .collect::<Vec<_>>()
                .join("\n")
        ),
    };
    let (inner_page, outer_page) = match search {
        Search::None | Search::Candidates | Search::Words(_) => {
            ("ORDER BY l.created_at DESC,l.id LIMIT ?7 OFFSET ?8", "")
        }
        Search::Full => ("", "LIMIT ?7 OFFSET ?8"),
    };
    format!("WITH chosen AS (
        SELECT l.* FROM audit_logs l JOIN users u ON l.created_by=u.id
        WHERE l.module=coalesce(?1,l.module) AND l.action=coalesce(?2,l.action)
          AND (?9 IS NULL OR l.module IN (SELECT value FROM json_each(?9)))
          AND l.record_id=coalesce(?3,l.record_id) AND l.created_by=coalesce(?4,l.created_by)
        {filter}
        {inner_page}),
        entries AS (
        SELECT l.*, {ACTOR_LABEL} actor_label,
        {RECORD_LABEL} record_label,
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

pub async fn recovery_account(
    db: &sqlx::SqlitePool,
    name: &str,
) -> Result<Option<(String, String)>> {
    Ok(sqlx::query_as("SELECT id,password_hash FROM users WHERE username=? AND active=1 AND deleted_at IS NULL AND role='super_admin'").bind(name).fetch_optional(db).await?)
}
// Hashing runs outside the write transaction. Recheck every eligibility condition here.
pub async fn reset_password(
    tx: &mut Tx<'_>,
    name: &str,
    id: &str,
    prior: &str,
    hash: &str,
) -> Result<bool> {
    Ok(sqlx::query("UPDATE users SET password_hash=?1,updated_at=?2 WHERE id=?3 AND password_hash=?4 AND username=?5 AND active=1 AND role='super_admin' AND deleted_at IS NULL")
 .bind(hash).bind(crate::core::now()).bind(id).bind(prior).bind(name).execute(&mut **tx).await?.rows_affected()==1)
}

#[cfg(test)]
mod recovery_tests {
    use super::*;
    #[tokio::test]
    async fn reset_rechecks_account_after_hashing() {
        let db = crate::core::db::memory().await.unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,?2,?2,?1,'example','prior','super_admin',1)").bind(&id).bind(crate::core::now()).execute(&db).await.unwrap();
        let (_, prior) = recovery_account(&db, "example").await.unwrap().unwrap();
        for change in [
            "active=0",
            "role='manager'",
            "deleted_at=updated_at",
            "username='renamed'",
            "password_hash='changed'",
        ] {
            let mut tx = db.begin().await.unwrap();
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "UPDATE users SET {change} WHERE id=?"
            )))
            .bind(&id)
            .execute(&mut *tx)
            .await
            .unwrap();
            assert!(!reset_password(&mut tx, "example", &id, &prior, "new")
                .await
                .unwrap());
            tx.rollback().await.unwrap();
        }
    }
}
