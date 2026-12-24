pub(super) use crate::modules::registration::service::{family, history, hits, patient, today};

use super::models::Activity;
use crate::core::{error::Result, Tx};
pub async fn timeline(tx: &mut Tx<'_>, id: &str) -> Result<Vec<Activity>> {
    Ok(sqlx::query_as("SELECT date(l.created_at,'+5 hours') date, CASE WHEN l.action='CREATE' THEN 'Registered' WHEN l.action='STATUS_CHANGE' THEN 'Status: '||l.reason WHEN l.action='SOFT_DELETE' THEN 'Archived: '||l.reason WHEN l.action='RESTORE' THEN 'Restored: '||l.reason WHEN l.reason LIKE 'Village merged:%' THEN l.reason WHEN l.reason='support package' THEN 'Support updated' WHEN l.reason='documents' THEN 'documents' ELSE 'Patient details updated' END event,u.username actor FROM audit_logs l JOIN users u ON u.id=l.created_by WHERE l.module='registration' AND l.record_id=? ORDER BY l.created_at DESC").bind(id).fetch_all(&mut **tx).await?)
}
pub async fn area(tx: &mut Tx<'_>, id: &str) -> Result<String> {
    use crate::modules::locations::models::AREA_LABEL;
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT {AREA_LABEL} FROM villages v JOIN tehsils t ON t.id=v.tehsil_id JOIN districts d ON d.id=t.district_id WHERE v.id=?"))).bind(id).fetch_one(&mut **tx).await?)
}
pub async fn actor_name(tx: &mut Tx<'_>, key: &str) -> Result<String> {
    Ok(sqlx::query_scalar("SELECT username FROM users WHERE id=?")
        .bind(key)
        .fetch_one(&mut **tx)
        .await?)
}
/// Full history totals for one child's profile summary, read in SQL so the lists themselves can
/// stop at the most recent rows. Each count matches what the full file would hold: live rows,
/// live attachments of live rows, and the rows that make a timeline entry.
#[derive(sqlx::FromRow)]
pub struct Totals {
    pub transfusions: i64,
    /// Transfusions done, booked or cancelled: each one is a timeline entry.
    pub transfusion_events: i64,
    pub transfusion_files: i64,
    pub consultations: i64,
    pub consultation_files: i64,
    pub reports: i64,
    pub report_files: i64,
    pub orders: i64,
    pub issues: i64,
    pub assistance: i64,
    pub assistance_files: i64,
    /// The oldest booking still waiting, as the full list gives it.
    pub next_due: Option<String>,
    /// The pre-transfusion Hb of the latest transfusion that recorded one.
    pub last_hb: Option<f64>,
    /// The oldest checkup still scheduled.
    pub next_checkup: Option<String>,
}
pub async fn totals(tx: &mut Tx<'_>, id: &str) -> Result<Totals> {
    const LIVE: &str = "deleted_at IS NULL AND patient_id=?1";
    let files = |column: &str, table: &str| {
        format!("(SELECT count(*) FROM media WHERE deleted_at IS NULL AND {column} IN (SELECT id FROM {table} WHERE {LIVE}))")
    };
    let sql = format!(
        "SELECT
          (SELECT count(*) FROM transfusions WHERE {LIVE}) transfusions,
          (SELECT count(*) FROM transfusions WHERE {LIVE} AND coalesce(performed_on,due_on) IS NOT NULL) transfusion_events,
          {} transfusion_files,
          (SELECT count(*) FROM doctor_consultations WHERE {LIVE}) consultations,
          {} consultation_files,
          (SELECT count(*) FROM lab_reports WHERE {LIVE}) reports,
          {} report_files,
          (SELECT count(*) FROM lab_orders WHERE {LIVE}) orders,
          (SELECT count(*) FROM medicine_issuances m JOIN medicine_stock_batches b ON b.id=m.batch_id
            JOIN medicines d ON d.id=b.medicine_id JOIN users u ON u.id=m.issued_by
            WHERE m.deleted_at IS NULL AND m.patient_id=?1) issues,
          (SELECT count(*) FROM patient_financial_assistance WHERE {LIVE}) assistance,
          {} assistance_files,
          (SELECT due_on FROM transfusions WHERE {LIVE} AND performed_on IS NULL AND due_on IS NOT NULL
            AND cancel_reason IS NULL ORDER BY due_on,created_at,id DESC LIMIT 1) next_due,
          (SELECT pre_hb FROM transfusions WHERE {LIVE} AND performed_on IS NOT NULL AND pre_hb IS NOT NULL
            ORDER BY performed_on DESC,created_at DESC,id LIMIT 1) last_hb,
          (SELECT scheduled_on FROM doctor_consultations WHERE {LIVE} AND status='scheduled'
            ORDER BY coalesce(completed_on,scheduled_on),created_at,id DESC LIMIT 1) next_checkup",
        files("transfusion_id", "transfusions"),
        files("consultation_id", "doctor_consultations"),
        files("report_id", "lab_reports"),
        files("aid_id", "patient_financial_assistance"),
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(id)
        .fetch_one(&mut **tx)
        .await?)
}
