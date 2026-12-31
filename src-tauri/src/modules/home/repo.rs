use super::models::*;
use crate::modules::locations::models::VILLAGE_TEHSIL;
use crate::core::{error::*, Tx};

const PHOTO: &str = "(SELECT m.id FROM media m WHERE m.patient_id=p.id AND m.purpose='photo' AND m.deleted_at IS NULL ORDER BY m.created_at DESC,m.id LIMIT 1)";
fn ids(list: &[&str]) -> Result<String> {
    serde_json::to_string(list).map_err(|_| INTERNAL)
}
/// Open bookings of active children due from `since` to `today`, and every visit performed today.
/// Two arms so each reads by its own index: the open one by `ix_transfusions_open_due`.
/// Open bookings due from `from` to `to`, both included, of active children, by due date then
/// registration number: the children who may walk in early.
pub async fn early(tx: &mut Tx<'_>, from: &str, to: &str) -> Result<Vec<QueueRow>> {
    let cols = queue_cols();
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT {cols}
        WHERE t.performed_on IS NULL AND t.deleted_at IS NULL AND t.cancelled_at IS NULL AND t.due_on>=?1 AND t.due_on<=?2
          AND p.deleted_at IS NULL AND p.lifecycle_status='active'
        ORDER BY t.due_on,p.reg_no,t.id")))
        .bind(from).bind(to).fetch_all(&mut **tx).await?)
}
fn queue_cols() -> String {
    format!("t.id transfusion_id,p.id patient_id,p.full_name name,p.reg_no,v.name||CASE WHEN lower(trim(tt.name))=lower(trim(v.name)) THEN '' ELSE ', '||tt.name END place,p.blood_group,
        t.due_on,t.arrived_at,t.started_at,t.performed_on,t.arrangement_status,
        (SELECT b.name FROM blood_donors b WHERE b.id=t.assigned_donor_id) assigned_donor_name,t.donor_arrived_at,t.updated_at,{PHOTO} photo_id,p.phone
        FROM transfusions t JOIN patients p ON p.id=t.patient_id JOIN villages v ON v.id=p.village_id JOIN tehsils tt ON tt.id=v.tehsil_id")
}
pub async fn queue(tx: &mut Tx<'_>, today: &str, since: &str) -> Result<Vec<QueueRow>> {
    let cols = queue_cols();
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT {cols}
        WHERE t.performed_on IS NULL AND t.deleted_at IS NULL AND t.cancelled_at IS NULL AND t.due_on<=?1 AND t.due_on>=?2
          AND p.deleted_at IS NULL AND p.lifecycle_status='active'
        UNION ALL SELECT {cols} WHERE t.performed_on=?1 AND t.deleted_at IS NULL AND p.deleted_at IS NULL
        ORDER BY reg_no,transfusion_id")))
        .bind(today).bind(since).fetch_all(&mut **tx).await?)
}
/// The last `limit` pre-transfusion Hb values of each listed child, oldest first.
pub async fn hb_recent(
    tx: &mut Tx<'_>,
    patients: &[&str],
    limit: i64,
) -> Result<std::collections::HashMap<String, Vec<f64>>> {
    let rows: Vec<(String, f64)> = sqlx::query_as("SELECT patient_id,pre_hb FROM (SELECT patient_id,pre_hb,ROW_NUMBER() OVER (PARTITION BY patient_id ORDER BY performed_on DESC,created_at DESC,id) n
        FROM transfusions WHERE deleted_at IS NULL AND performed_on IS NOT NULL AND pre_hb IS NOT NULL AND patient_id IN (SELECT value FROM json_each(?1)))
        WHERE n<=?2 ORDER BY patient_id,n DESC")
        .bind(ids(patients)?).bind(limit).fetch_all(&mut **tx).await?;
    let mut out = std::collections::HashMap::<String, Vec<f64>>::new();
    for (p, hb) in rows {
        out.entry(p).or_default().push(hb);
    }
    Ok(out)
}
/// The arrangement status of each listed booking.
pub async fn arrangements(
    tx: &mut Tx<'_>,
    bookings: &[&str],
) -> Result<std::collections::HashMap<String, String>> {
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT id,arrangement_status FROM transfusions WHERE id IN (SELECT value FROM json_each(?1))")
        .bind(ids(bookings)?).fetch_all(&mut **tx).await?;
    Ok(rows.into_iter().collect())
}
/// The first day after `today` with open bookings of active children, and how many.
pub async fn next_booking(tx: &mut Tx<'_>, today: &str) -> Result<Option<NextBooking>> {
    let row: Option<(String, u32)> = sqlx::query_as("SELECT t.due_on,count(*) FROM transfusions t JOIN patients p ON p.id=t.patient_id
        WHERE t.deleted_at IS NULL AND t.performed_on IS NULL AND t.cancelled_at IS NULL AND p.deleted_at IS NULL AND p.lifecycle_status='active' AND t.due_on>?1
        GROUP BY t.due_on ORDER BY t.due_on LIMIT 1")
        .bind(today).fetch_optional(&mut **tx).await?;
    Ok(row.map(|(date, count)| NextBooking { date, count }))
}
#[derive(sqlx::FromRow)]
pub struct Child {
    pub id: String,
    pub name: String,
    pub reg_no: String,
    pub blood_group: String,
    pub place: String,
    pub phone: String,
    pub photo_id: Option<String>,
    pub updated_at: String,
    pub registered_on: String,
}
/// Active children with what a follow-up row shows of them.
pub async fn children(tx: &mut Tx<'_>) -> Result<Vec<Child>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT p.id,p.full_name name,p.reg_no,p.blood_group,{VILLAGE_TEHSIL} place,p.phone,{PHOTO} photo_id,p.updated_at,
        date(p.created_at,'+5 hours') registered_on
        FROM patients p JOIN villages v ON v.id=p.village_id JOIN tehsils t ON t.id=v.tehsil_id WHERE p.deleted_at IS NULL AND p.lifecycle_status='active'")))
        .fetch_all(&mut **tx).await?)
}
#[derive(sqlx::FromRow)]
pub struct Issue {
    pub id: String,
    pub patient_id: String,
    pub medicine_id: String,
    pub name: String,
    pub strength: String,
    pub issued_on: String,
    pub duration_days: i64,
    pub updated_at: String,
    /// The child's first issue of this medicine name, ignoring dates that are not YYYY-MM-DD.
    pub first_on: Option<String>,
}
/// The newest live issue of each medicine name (in any case) to each active child, for names that
/// contain one of `names` (lower case), newest first. The chelator medicines are found first and
/// only their issues read, so the name match runs once per medicine, not once per issue.
pub async fn issues(tx: &mut Tx<'_>, names: &[&str]) -> Result<Vec<Issue>> {
    Ok(sqlx::query_as("SELECT id,patient_id,medicine_id,name,strength,issued_on,duration_days,updated_at,first_on FROM (
        SELECT i.id,i.patient_id,m.id medicine_id,m.name,m.strength,i.issued_on,i.duration_days,i.updated_at,
          MIN(CASE WHEN i.issued_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' THEN i.issued_on END) OVER (PARTITION BY i.patient_id,lower(m.name)) first_on,
          ROW_NUMBER() OVER (PARTITION BY i.patient_id,lower(m.name) ORDER BY i.issued_on DESC,i.created_at DESC,i.id) n
        FROM (SELECT id,name,strength FROM medicines WHERE EXISTS(SELECT 1 FROM json_each(?1) c WHERE instr(lower(name),c.value)>0)) m
          JOIN medicine_stock_batches b ON b.medicine_id=m.id JOIN medicine_issuances i ON i.batch_id=b.id JOIN patients p ON p.id=i.patient_id
        WHERE i.deleted_at IS NULL AND p.deleted_at IS NULL AND p.lifecycle_status='active')
        WHERE n=1 ORDER BY issued_on DESC,id")
        .bind(ids(names)?).fetch_all(&mut **tx).await?)
}
#[derive(sqlx::FromRow)]
pub struct Ferritin {
    pub patient_id: String,
    pub last_on: Option<String>,
    pub last_value: Option<f64>,
    pub ordered: bool,
}
/// For each active child: the day of the last ferritin result (a report of a test type, or holding
/// a reading, whose name holds "ferritin"), its value, and whether a ferritin test is already
/// ordered (an open order of such a test type, or of one that records a ferritin reading).
pub async fn ferritin(tx: &mut Tx<'_>) -> Result<Vec<Ferritin>> {
    Ok(sqlx::query_as("WITH f AS (SELECT r.patient_id,r.test_date,r.created_at,
          (SELECT v.value FROM lab_report_values v JOIN lab_metrics mt ON mt.id=v.metric_id WHERE v.report_id=r.id AND v.deleted_at IS NULL AND lower(mt.name) LIKE '%ferritin%' LIMIT 1) value,
          lower(y.name) LIKE '%ferritin%' named
        FROM lab_reports r JOIN lab_test_types y ON y.id=r.test_type_id WHERE r.deleted_at IS NULL),
        last AS (SELECT patient_id,test_date,value,ROW_NUMBER() OVER (PARTITION BY patient_id ORDER BY test_date DESC,created_at DESC) n FROM f WHERE named OR value IS NOT NULL)
        SELECT p.id patient_id,l.test_date last_on,
        (SELECT f.value FROM f WHERE f.patient_id=p.id AND f.value IS NOT NULL ORDER BY f.test_date DESC,f.created_at DESC LIMIT 1) last_value,
        EXISTS(SELECT 1 FROM lab_orders o JOIN lab_test_types y ON y.id=o.test_type_id WHERE o.patient_id=p.id AND o.report_id IS NULL AND o.deleted_at IS NULL
          AND (lower(y.name) LIKE '%ferritin%' OR EXISTS(SELECT 1 FROM lab_metrics mt WHERE mt.test_type_id=y.id AND mt.deleted_at IS NULL AND lower(mt.name) LIKE '%ferritin%'))) ordered
        FROM patients p LEFT JOIN last l ON l.patient_id=p.id AND l.n=1 WHERE p.deleted_at IS NULL AND p.lifecycle_status='active'")
        .fetch_all(&mut **tx).await?)
}
/// Dates of visits performed from `since` to `until`, inclusive.
pub async fn visits(tx: &mut Tx<'_>, since: &str, until: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("SELECT performed_on FROM transfusions WHERE deleted_at IS NULL AND performed_on>=?1 AND performed_on<=?2")
        .bind(since).bind(until).fetch_all(&mut **tx).await?)
}
/// The latest pre-transfusion Hb of every active child that has one.
pub async fn latest_hb(tx: &mut Tx<'_>) -> Result<Vec<f64>> {
    Ok(sqlx::query_scalar("SELECT pre_hb FROM (SELECT t.pre_hb,ROW_NUMBER() OVER (PARTITION BY t.patient_id ORDER BY t.performed_on DESC,t.created_at DESC,t.id) n
        FROM transfusions t JOIN patients p ON p.id=t.patient_id WHERE t.deleted_at IS NULL AND t.performed_on IS NOT NULL AND t.pre_hb IS NOT NULL
        AND p.deleted_at IS NULL AND p.lifecycle_status='active') WHERE n=1")
        .fetch_all(&mut **tx).await?)
}
pub async fn count(tx: &mut Tx<'_>, sql: &'static str, from: &str, to: &str) -> Result<u32> {
    Ok(sqlx::query_scalar(sql)
        .bind(from)
        .bind(to)
        .fetch_one(&mut **tx)
        .await?)
}
pub const ACTIVE: &str = "SELECT count(*) FROM patients WHERE deleted_at IS NULL AND lifecycle_status='active' AND ?1<=?2";
pub const REGISTERED: &str = "SELECT count(*) FROM patients WHERE deleted_at IS NULL AND date(created_at,'+5 hours') BETWEEN ?1 AND ?2";
pub const CHECKUPS: &str = "SELECT count(*) FROM doctor_consultations WHERE deleted_at IS NULL AND status='completed' AND coalesce(completed_on,scheduled_on) BETWEEN ?1 AND ?2";
pub const LAB_TESTS: &str =
    "SELECT count(*) FROM lab_reports WHERE deleted_at IS NULL AND test_date BETWEEN ?1 AND ?2";
/// Money in from donations and money spent, from `from` to `to`, leaving out voided vouchers.
pub async fn money(tx: &mut Tx<'_>, from: &str, to: &str) -> Result<(i64, i64)> {
    Ok(sqlx::query_as("SELECT coalesce(sum(CASE WHEN v.kind='income' AND v.donation_id IS NOT NULL THEN v.amount_paisa END),0),
        coalesce(sum(CASE WHEN v.kind='expense' THEN v.amount_paisa END),0)
        FROM accounting_vouchers v LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE z.id IS NULL AND v.posted_on BETWEEN ?1 AND ?2")
        .bind(from).bind(to).fetch_one(&mut **tx).await?)
}
pub async fn spend(tx: &mut Tx<'_>, from: &str, to: &str) -> Result<Vec<CategorySpend>> {
    Ok(sqlx::query_as("SELECT c.name category,sum(v.amount_paisa) amount_paisa FROM accounting_vouchers v JOIN expense_categories c ON c.id=v.category_id
        LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE z.id IS NULL AND v.kind='expense' AND v.posted_on BETWEEN ?1 AND ?2
        GROUP BY c.id ORDER BY amount_paisa DESC,c.name")
        .bind(from).bind(to).fetch_all(&mut **tx).await?)
}
/// Facts behind the setup checklist: (admin, staff, medicine with a low mark, child, backup).
pub async fn setup(tx: &mut Tx<'_>, system: &str) -> Result<(bool, bool, bool, bool, bool)> {
    Ok(sqlx::query_as("SELECT
        EXISTS(SELECT 1 FROM users WHERE id<>?1 AND role='super_admin' AND active=1 AND deleted_at IS NULL),
        (SELECT count(*) FROM users WHERE id<>?1 AND active=1 AND deleted_at IS NULL)>1,
        EXISTS(SELECT 1 FROM medicines WHERE deleted_at IS NULL AND low_threshold>0),
        EXISTS(SELECT 1 FROM patients WHERE deleted_at IS NULL),
        EXISTS(SELECT 1 FROM backup_logs WHERE deleted_at IS NULL AND status='verified')")
        .bind(system).fetch_one(&mut **tx).await?)
}
