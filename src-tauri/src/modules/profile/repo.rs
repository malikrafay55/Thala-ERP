pub(super) use crate::modules::registration::service::{family, history, hits, patient, today};

use super::models::Activity;
use crate::core::{error::Result, Tx};
pub async fn timeline(tx: &mut Tx<'_>, id: &str) -> Result<Vec<Activity>> {
    Ok(sqlx::query_as("SELECT date(l.created_at,'+5 hours') date, CASE WHEN l.action='CREATE' THEN 'Registered' WHEN l.action='STATUS_CHANGE' THEN 'Status: '||l.reason WHEN l.action='SOFT_DELETE' THEN 'Archived: '||l.reason WHEN l.action='RESTORE' THEN 'Restored: '||l.reason WHEN l.reason LIKE 'Village merged:%' THEN l.reason WHEN l.reason='support package' THEN 'Support updated' WHEN l.reason='documents' THEN 'documents' ELSE 'Patient details updated' END event,u.username actor FROM audit_logs l JOIN users u ON u.id=l.created_by WHERE l.module='registration' AND l.record_id=? ORDER BY l.created_at DESC").bind(id).fetch_all(&mut **tx).await?)
}
pub async fn area(tx: &mut Tx<'_>, id: &str) -> Result<String> {
    use crate::modules::locations::models::AREA_LABEL;
    Ok(sqlx::query_scalar(&format!("SELECT {AREA_LABEL} FROM villages v JOIN tehsils t ON t.id=v.tehsil_id JOIN districts d ON d.id=t.district_id WHERE v.id=?")).bind(id).fetch_one(&mut **tx).await?)
}
pub async fn actor_name(tx: &mut Tx<'_>, key: &str) -> Result<String> {
    Ok(sqlx::query_scalar("SELECT username FROM users WHERE id=?")
        .bind(key)
        .fetch_one(&mut **tx)
        .await?)
}
