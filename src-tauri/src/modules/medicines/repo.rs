use super::models::*;
use crate::core::{error::*, *};
pub async fn medicines(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<Medicine>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT m.* FROM medicines m WHERE m.deleted_at IS NULL AND {}  ORDER BY m.name,m.strength,m.id", only("m.id", 1, key)))).bind(key).fetch_all(&mut **tx).await?)
}
pub async fn insert_medicines(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &MedicineInput,
) -> Result<()> {
    sqlx::query("INSERT INTO medicines(id,created_at,updated_at,created_by,name,strength,unit,low_threshold) VALUES(?1,?2,?2,?3,?4,?5,?6,?7)").bind(key).bind(now()).bind(actor).bind(&v.name).bind(&v.strength).bind(&v.unit).bind(v.low_threshold).execute(&mut **tx).await?;
    Ok(())
}
pub async fn update_medicines(tx: &mut Tx<'_>, key: &str, v: &MedicineInput) -> Result<()> {
    sqlx::query(
        "UPDATE medicines SET updated_at=?,name=?,strength=?,unit=?,low_threshold=? WHERE id=?",
    )
    .bind(now())
    .bind(&v.name)
    .bind(&v.strength)
    .bind(&v.unit)
    .bind(v.low_threshold)
    .bind(key)
    .execute(&mut **tx)
    .await?;
    Ok(())
}
pub async fn retire_medicines(tx: &mut Tx<'_>, key: &str) -> Result<Medicine> {
    Ok(
        sqlx::query_as("UPDATE medicines SET deleted_at=?1,updated_at=?1 WHERE id=?2 RETURNING *")
            .bind(now())
            .bind(key)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn stock_batches(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<Batch>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT m.* FROM medicine_stock_batches m WHERE m.deleted_at IS NULL AND {}  ORDER BY m.expires_on,m.id", only("m.id", 1, key)))).bind(key).fetch_all(&mut **tx).await?)
}
/// Units issued per medicine on days from `since` to `until`, both included.
/// For each medicine ever issued up to `until`: units issued from `since` to `until`, and the day
/// of its first issue; a legacy date that is not YYYY-MM-DD does not count as the first issue.
pub async fn usage(
    tx: &mut Tx<'_>,
    since: &str,
    until: &str,
) -> Result<Vec<(String, i64, Option<String>)>> {
    Ok(sqlx::query_as("SELECT b.medicine_id,coalesce(sum(CASE WHEN m.issued_on>=?1 THEN m.quantity END),0),min(CASE WHEN m.issued_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' THEN m.issued_on END) FROM medicine_issuances m JOIN medicine_stock_batches b ON b.id=m.batch_id WHERE m.deleted_at IS NULL AND m.issued_on<=?2 GROUP BY b.medicine_id").bind(since).bind(until).fetch_all(&mut **tx).await?)
}
pub async fn insert_stock_batches(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &BatchInput,
) -> Result<()> {
    sqlx::query("INSERT INTO medicine_stock_batches(id,created_at,updated_at,created_by,medicine_id,batch_no,expires_on,received_on,source,received,remaining) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?9)").bind(key).bind(now()).bind(actor).bind(&v.medicine_id).bind(&v.batch_no).bind(&v.expires_on).bind(&v.received_on).bind(&v.source).bind(v.received).execute(&mut **tx).await?;
    Ok(())
}
/// The newest `limit` rows in the order the screens list them; a negative limit reads them all.
pub async fn issues_latest(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
    limit: i64,
) -> Result<Vec<Issue>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT m.*,b.medicine_id,b.batch_no,d.name,d.strength,d.unit,u.username issuer FROM medicine_issuances m JOIN medicine_stock_batches b ON b.id=m.batch_id JOIN medicines d ON d.id=b.medicine_id JOIN users u ON u.id=m.issued_by WHERE m.deleted_at IS NULL AND {} AND {} ORDER BY m.issued_on DESC,m.created_at DESC,m.id LIMIT ?3", only("m.id", 1, key), only("m.patient_id", 2, patient)))).bind(key).bind(patient).bind(limit).fetch_all(&mut **tx).await?)
}
pub async fn insert_issues(tx: &mut Tx<'_>, key: &str, actor: &str, v: &IssueInput) -> Result<()> {
    sqlx::query("INSERT INTO medicine_issuances(id,created_at,updated_at,created_by,patient_id,batch_id,issued_on,dosage,quantity,duration_days,funding,issued_by) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?3)").bind(key).bind(now()).bind(actor).bind(&v.patient_id).bind(&v.batch_id).bind(&v.issued_on).bind(&v.dosage).bind(v.quantity).bind(v.duration_days).bind(&v.funding).execute(&mut **tx).await?;
    Ok(())
}
pub async fn dependencies(tx: &mut Tx<'_>, key: &str, open: bool) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM medicine_stock_batches WHERE medicine_id=? AND deleted_at IS NULL AND (?=0 OR remaining>0))").bind(key).bind(open).fetch_one(&mut **tx).await?)
}
pub async fn deduct(tx: &mut Tx<'_>, v: &IssueInput, today: &str) -> Result<bool> {
    Ok(sqlx::query("UPDATE medicine_stock_batches SET remaining=remaining-?1,updated_at=?2 WHERE id=?3 AND remaining>=?1 AND received_on<=?4 AND expires_on>=?5 AND deleted_at IS NULL AND EXISTS(SELECT 1 FROM medicines m WHERE m.id=medicine_id AND m.deleted_at IS NULL)").bind(v.quantity).bind(now()).bind(&v.batch_id).bind(&v.issued_on).bind(today).execute(&mut **tx).await?.rows_affected()==1)
}
pub async fn repeat_keys(tx: &mut Tx<'_>, key: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("SELECT record_id FROM audit_logs WHERE module='medicines' AND action='CREATE' AND (record_id=? OR reason=?) ORDER BY rowid").bind(key).bind(format!("repeat:{key}")).fetch_all(&mut **tx).await?)
}
/// A retired medicine with the same name, strength and unit is brought back with the new low
/// stock threshold (AG 1.4): its batches and issues stay on it. Returns its id.
pub async fn revive_medicines(tx: &mut Tx<'_>, v: &MedicineInput) -> Result<Option<String>> {
    Ok(sqlx::query_scalar("UPDATE medicines SET deleted_at=NULL,updated_at=?,low_threshold=? WHERE name=? AND strength=? AND unit=? AND deleted_at IS NOT NULL RETURNING id")
        .bind(now()).bind(v.low_threshold).bind(&v.name).bind(&v.strength).bind(&v.unit).fetch_optional(&mut **tx).await?)
}
