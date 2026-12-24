use super::models::*;
use crate::core::now;
use crate::core::{error::*, Tx};
pub async fn active(tx: &mut Tx<'_>, today: &str) -> Result<Vec<DemandChild>> {
    use crate::modules::locations::models::AREA_LABEL;
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(r#"SELECT p.id patient_id,p.reg_no,p.full_name name,p.blood_group,p.village_id,v.tehsil_id,t.district_id,
{AREA_LABEL} area,
coalesce((SELECT blood_transfusion_support FROM patient_support_history s WHERE s.patient_id=p.id AND s.effective_on<=? ORDER BY effective_on DESC,sequence_no DESC LIMIT 1),0) supported,
r.due_on,last.pre_hb last_hb,CASE WHEN last.unit='units' THEN cast(last.quantity AS INTEGER)+(last.quantity>cast(last.quantity AS INTEGER)) WHEN last.unit='ml' AND last.quantity>0 THEN cast(last.quantity/300.0 AS INTEGER)+(last.quantity/300.0>cast(last.quantity/300.0 AS INTEGER)) ELSE 1 END bags,
last.unit IS NOT 'units' estimated,coalesce(r.arrangement_status,'pending') arrangement_status,r.id transfusion_id,r.assigned_donor_id,(SELECT b.name FROM blood_donors b WHERE b.id=r.assigned_donor_id) assigned_donor_name,r.updated_at
FROM patients p JOIN villages v ON v.id=p.village_id JOIN tehsils t ON t.id=v.tehsil_id JOIN districts d ON d.id=t.district_id
LEFT JOIN transfusions r ON r.patient_id=p.id AND r.performed_on IS NULL AND r.deleted_at IS NULL AND r.cancelled_at IS NULL
LEFT JOIN transfusions last ON last.id=(SELECT id FROM transfusions WHERE patient_id=p.id AND performed_on IS NOT NULL AND deleted_at IS NULL ORDER BY performed_on DESC,created_at DESC,id LIMIT 1)
WHERE p.deleted_at IS NULL AND p.lifecycle_status='active' ORDER BY r.due_on,p.id"#))).bind(today).fetch_all(&mut **tx).await?)
}
pub async fn set(
    tx: &mut Tx<'_>,
    key: &str,
    status: &str,
    assigned: Option<&str>,
) -> Result<Transfusion> {
    Ok(sqlx::query_as("UPDATE transfusions SET updated_at=?,arrangement_status=?,assigned_donor_id=? WHERE id=? AND deleted_at IS NULL AND performed_on IS NULL AND cancelled_at IS NULL RETURNING *").bind(now()).bind(status).bind(assigned).bind(key).fetch_one(&mut **tx).await?)
}
pub async fn links(tx: &mut Tx<'_>, key: &str, patient: bool) -> Result<Vec<Transfusion>> {
    Ok(sqlx::query_as("SELECT * FROM transfusions WHERE performed_on IS NULL AND deleted_at IS NULL AND cancelled_at IS NULL AND arrangement_status!='pending' AND CASE WHEN ? THEN patient_id ELSE assigned_donor_id END=?").bind(patient).bind(key).fetch_all(&mut **tx).await?)
}
