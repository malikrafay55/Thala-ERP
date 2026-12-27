use super::models::*;
use crate::core::{error::*, Tx};
use crate::core::{now, only};
use crate::modules::locations::models::VILLAGE_TEHSIL;
#[derive(sqlx::FromRow)]
pub struct Due {
    pub id: String,
    pub patient_id: String,
    pub due_on: String,
    pub updated_at: String,
    pub summary: String,
    pub village_id: String,
    pub tehsil_id: String,
    pub district_id: String,
    pub blood: bool,
    pub labs: bool,
    pub aid: bool,
    pub medicines: bool,
    pub missed: bool,
    pub name: String,
    pub reg_no: String,
    pub label: String,
    pub blood_group: String,
    pub place: String,
    pub phone: String,
    pub photo_id: Option<String>,
}
/// Open items of one queue for active children. `until` keeps items due on or before that
/// date (the worklists only show a week ahead, so the rest is never read); `key` reads one item.
pub async fn due(
    tx: &mut Tx<'_>,
    kind: &str,
    today: &str,
    until: Option<&str>,
    key: Option<&str>,
) -> Result<Vec<Due>> {
    let query=match kind{
"transfusion"=>"SELECT id,updated_at,patient_id,due_on,'Transfusion' label,0 missed FROM transfusions WHERE performed_on IS NULL AND deleted_at IS NULL AND cancelled_at IS NULL",
"consultation"=>"SELECT id,updated_at,patient_id,scheduled_on due_on,CASE WHEN status='missed' THEN 'Missed checkup with ' ELSE 'Checkup with ' END||doctor label,status='missed' missed FROM doctor_consultations c WHERE deleted_at IS NULL AND (status='scheduled' OR (status='missed' AND NOT EXISTS(SELECT 1 FROM doctor_consultations x WHERE x.previous_id=c.id AND x.deleted_at IS NULL)))",
"lab"=>"SELECT o.id,o.updated_at,o.patient_id,o.due_on,'Lab test: '||l.name label,0 missed FROM lab_orders o JOIN lab_test_types l ON l.id=o.test_type_id WHERE o.report_id IS NULL AND o.deleted_at IS NULL",_=>return Err(INVALID)};
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("WITH events AS ({query}) SELECT e.*,p.full_name||' ('||p.reg_no||'): '||e.label||', '||p.blood_group||', '||{VILLAGE_TEHSIL} summary,p.full_name name,p.reg_no,p.blood_group,{VILLAGE_TEHSIL} place,p.phone,(SELECT m.id FROM media m WHERE m.patient_id=p.id AND m.purpose='photo' AND m.deleted_at IS NULL ORDER BY m.created_at DESC,m.id LIMIT 1) photo_id,p.village_id,v.tehsil_id,t.district_id,coalesce(s.free_medicines,0) medicines,coalesce(s.free_lab_tests,0) labs,coalesce(s.blood_transfusion_support,0) blood,coalesce(s.financial_assistance,0) aid FROM events e JOIN patients p ON p.id=e.patient_id JOIN villages v ON v.id=p.village_id JOIN tehsils t ON t.id=v.tehsil_id LEFT JOIN patient_support_history s ON s.id=(SELECT id FROM patient_support_history WHERE patient_id=p.id AND effective_on<=?1 ORDER BY effective_on DESC,sequence_no DESC LIMIT 1) WHERE p.lifecycle_status='active' AND p.deleted_at IS NULL AND (?2 IS NULL OR e.due_on<=?2) AND {} ORDER BY e.due_on,e.id", only("e.id", 3, key)))).bind(today).bind(until).bind(key).fetch_all(&mut **tx).await?)
}
/// Every live parent contact, newest first, with each rescheduled checkup's earlier visit,
/// so a worklist finds the contacts of all its rows in two reads instead of one per row.
pub async fn all_contacts(
    tx: &mut Tx<'_>,
) -> Result<(Vec<Reminder>, std::collections::HashMap<String, String>)> {
    let rows: Vec<Reminder> = sqlx::query_as(
        "SELECT * FROM reminders WHERE deleted_at IS NULL ORDER BY contacted_at DESC",
    )
    .fetch_all(&mut **tx)
    .await?;
    if rows.is_empty() {
        return Ok((rows, Default::default()));
    }
    let earlier: Vec<(String, String)> = sqlx::query_as(
        "SELECT id,previous_id FROM doctor_consultations WHERE previous_id IS NOT NULL",
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok((rows, earlier.into_iter().collect()))
}
pub async fn add(tx: &mut Tx<'_>, key: &str, actor: &str, v: &Contact) -> Result<()> {
    let link = |k: &str| (k == v.source.kind).then_some(&v.source.id);
    sqlx::query("INSERT INTO reminders(id,created_by,created_at,updated_at,contacted_at,transfusion_id,consultation_id,lab_order_id,notes) VALUES(?1,?2,?3,?3,?3,?4,?5,?6,?7)").bind(key).bind(actor).bind(now()).bind(link("transfusion")).bind(link("consultation")).bind(link("lab_order")).bind(&v.notes).execute(&mut **tx).await?;
    Ok(())
}
pub async fn find(tx: &mut Tx<'_>, key: &str) -> Result<Reminder> {
    Ok(sqlx::query_as("SELECT * FROM reminders WHERE id=?")
        .bind(key)
        .fetch_one(&mut **tx)
        .await?)
}
pub async fn reschedule(tx: &mut Tx<'_>, v: &Reschedule) -> Result<()> {
    let sql = match v.source.kind.as_str() {
        "transfusion" => "UPDATE transfusions SET due_on=?,updated_at=? WHERE id=?",
        "lab_order" => "UPDATE lab_orders SET due_on=?,updated_at=? WHERE id=?",
        _ => return Err(INVALID),
    };
    sqlx::query(sql)
        .bind(&v.due_on)
        .bind(now())
        .bind(&v.source.id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
