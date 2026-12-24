use super::models::*;
use crate::core::{error::*, *};
/// The newest `limit` rows in the order the screens list them; a negative limit reads them all.
pub async fn aid_latest(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
    limit: i64,
) -> Result<Vec<Aid>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT m.* FROM patient_financial_assistance m WHERE m.deleted_at IS NULL AND {} AND {} ORDER BY m.paid_on DESC,m.created_at DESC,m.id LIMIT ?3", only("m.id", 1, key), only("m.patient_id", 2, patient)))).bind(key).bind(patient).bind(limit).fetch_all(&mut **tx).await?)
}
pub async fn page(tx: &mut Tx<'_>, f: &http::Filters, page: &http::SeekPage) -> Result<Vec<Aid>> {
    let stamp = if page.date_order {
        "paid_on"
    } else {
        "created_at"
    };
    let patient = only("patient_id", 1, f.patient_id.as_deref());
    let sql = format!(
        "SELECT * FROM patient_financial_assistance WHERE deleted_at IS NULL
        AND {patient} AND (?2 IS NULL OR paid_on>=?2) AND (?3 IS NULL OR paid_on<=?3)
        AND (?4 IS NULL OR {stamp}<?4 OR ({stamp}=?4 AND id>?5)) ORDER BY {stamp} DESC,id LIMIT ?6"
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(&f.patient_id)
        .bind(&f.from)
        .bind(&f.to)
        .bind(page.after.as_ref().map(|x| &x.0))
        .bind(page.after.as_ref().map(|x| &x.1))
        .bind((page.limit + 1) as i64)
        .fetch_all(&mut **tx)
        .await?)
}
pub async fn insert_aid(tx: &mut Tx<'_>, key: &str, actor: &str, v: &AidInput) -> Result<()> {
    sqlx::query("INSERT INTO patient_financial_assistance(id,created_at,updated_at,created_by,patient_id,paid_on,kind,amount_paisa,fund,method,account_id,recipient,notes,auto_post) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)").bind(key).bind(now()).bind(actor).bind(&v.patient_id).bind(&v.paid_on).bind(&v.kind).bind(v.amount_paisa).bind(&v.fund).bind(&v.method).bind(&v.account_id).bind(&v.recipient).bind(&v.notes).bind(v.auto_post).execute(&mut **tx).await?;
    Ok(())
}
