use super::models::*;
use crate::core::{error::*, Tx};
use crate::core::{now, only};
pub async fn directory(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<FinancialDonor>> {
    let sql = format!(
        "SELECT * FROM financial_donors WHERE deleted_at IS NULL AND {} ORDER BY name,id",
        only("id", 1, key)
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(key)
        .fetch_all(&mut **tx)
        .await?)
}
pub async fn insert(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &FinancialDonorInput,
) -> Result<()> {
    sqlx::query("INSERT INTO financial_donors(id,created_at,updated_at,created_by,name,phone,email,city,country,kind,pledge_paisa,pledge_start,pledge_end,district_id,tehsil_id,village_id) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)").bind(key).bind(now()).bind(actor).bind(&v.name).bind(&v.phone).bind(&v.email).bind(&v.city).bind(&v.country).bind(&v.kind).bind(v.pledge_paisa).bind(&v.pledge_start).bind(&v.pledge_end).bind(&v.district_id).bind(&v.tehsil_id).bind(&v.village_id).execute(&mut **tx).await?;
    Ok(())
}
pub async fn update(tx: &mut Tx<'_>, key: &str, v: &FinancialDonorInput) -> Result<()> {
    sqlx::query("UPDATE financial_donors SET updated_at=?,name=?,phone=?,email=?,city=?,country=?,kind=?,pledge_paisa=?,pledge_start=?,pledge_end=?,district_id=?,tehsil_id=?,village_id=? WHERE id=?").bind(now()).bind(&v.name).bind(&v.phone).bind(&v.email).bind(&v.city).bind(&v.country).bind(&v.kind).bind(v.pledge_paisa).bind(&v.pledge_start).bind(&v.pledge_end).bind(&v.district_id).bind(&v.tehsil_id).bind(&v.village_id).bind(key).execute(&mut **tx).await?;
    Ok(())
}
/// A donation with its donor's name and whether its receipt voucher was cancelled.
const GIFTS: &str = "SELECT d.*,CASE WHEN p.deleted_at IS NULL THEN p.name ELSE 'Archived Donor' END donor,z.id IS NOT NULL voided FROM donations d JOIN financial_donors p ON p.id=d.donor_id JOIN accounting_vouchers v ON v.donation_id=d.id LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE d.deleted_at IS NULL";
/// One donation by id, or every donation (newest received first).
pub async fn gifts(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<Donation>> {
    let sql = format!(
        "{GIFTS} AND {} ORDER BY d.received_on DESC,d.id",
        only("d.id", 1, key)
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(key)
        .fetch_all(&mut **tx)
        .await?)
}
/// One donor's donations received from `from` to `to` (both optional, inclusive).
pub async fn gifts_of(
    tx: &mut Tx<'_>,
    donor: &str,
    from: Option<&str>,
    to: Option<&str>,
) -> Result<Vec<Donation>> {
    let sql = format!(
        "{GIFTS} AND d.donor_id=?1 AND (?2 IS NULL OR d.received_on>=?2) AND (?3 IS NULL OR d.received_on<=?3) ORDER BY d.received_on DESC,d.id"
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(donor)
        .bind(from)
        .bind(to)
        .fetch_all(&mut **tx)
        .await?)
}
/// Money given (not in kind, receipt not cancelled) by each pledging donor from the first day of
/// the month their pledge starts through `through`, summed in SQL: what the overdue pledge check
/// needs, without names or notes.
pub async fn pledge_paid(tx: &mut Tx<'_>, through: &str) -> Result<Vec<(String, i64)>> {
    Ok(sqlx::query_as("SELECT f.id,coalesce(sum(d.amount_paisa),0) FROM financial_donors f JOIN donations d ON d.donor_id=f.id AND d.deleted_at IS NULL AND d.method<>'in_kind' AND d.received_on>=substr(f.pledge_start,1,7)||'-01' AND d.received_on<=?1 JOIN accounting_vouchers v ON v.donation_id=d.id LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE f.pledge_start IS NOT NULL AND z.id IS NULL GROUP BY f.id")
        .bind(through).fetch_all(&mut **tx).await?)
}
/// One page of the donation list, read in SQL: received date (or entry time) newest first,
/// id ascending on ties, resuming strictly after the cursor's (stamp, id).
pub async fn gift_page(
    tx: &mut Tx<'_>,
    f: &crate::core::http::Filters,
    page: &crate::core::http::SeekPage,
) -> Result<Vec<Donation>> {
    let stamp = if page.date_order {
        "d.received_on"
    } else {
        "d.created_at"
    };
    let sql = format!(
        "{GIFTS} AND {} AND (?2 IS NULL OR d.received_on>=?2) AND (?3 IS NULL OR d.received_on<=?3)
        AND (?4 IS NULL OR {stamp}<?4 OR ({stamp}=?4 AND d.id>?5)) ORDER BY {stamp} DESC,d.id LIMIT ?6",
        only("d.donor_id", 1, f.donor_id.as_deref())
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(&f.donor_id)
        .bind(&f.from)
        .bind(&f.to)
        .bind(page.after.as_ref().map(|x| &x.0))
        .bind(page.after.as_ref().map(|x| &x.1))
        .bind((page.limit + 1) as i64)
        .fetch_all(&mut **tx)
        .await?)
}
pub async fn gift(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    n: &str,
    v: &DonationInput,
) -> Result<()> {
    sqlx::query("INSERT INTO donations(id,created_at,updated_at,created_by,receipt_no,donor_id,received_on,amount_paisa,fund,method,account_id,reference,notes) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)").bind(key).bind(now()).bind(actor).bind(n).bind(&v.donor_id).bind(&v.received_on).bind(v.amount_paisa).bind(&v.fund).bind(&v.method).bind(&v.account_id).bind(&v.reference).bind(&v.notes).execute(&mut **tx).await?;
    Ok(())
}
pub async fn archive(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    reason: &str,
    stamp: &str,
) -> Result<()> {
    let r = sqlx::query("UPDATE financial_donors SET deleted_at=?1,updated_at=?1,deleted_by=?2,delete_reason=?3 WHERE id=?4 AND deleted_at IS NULL")
        .bind(stamp).bind(actor).bind(reason).bind(key)
        .execute(&mut **tx).await?;
    if r.rows_affected() != 1 {
        return Err(MISSING);
    }
    Ok(())
}
pub async fn archived(tx: &mut Tx<'_>, key: &str) -> Result<FinancialDonor> {
    Ok(
        sqlx::query_as("SELECT * FROM financial_donors WHERE id=? AND deleted_at IS NOT NULL")
            .bind(key)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn restore(tx: &mut Tx<'_>, key: &str) -> Result<()> {
    sqlx::query("UPDATE financial_donors SET deleted_at=NULL,deleted_by=NULL,delete_reason=NULL,updated_at=? WHERE id=? AND deleted_at IS NOT NULL")
        .bind(now()).bind(key).execute(&mut **tx).await?;
    Ok(())
}
pub async fn deleted(tx: &mut Tx<'_>) -> Result<Vec<crate::core::audit::DeletedRecord>> {
    use crate::modules::locations::models::AREA_LABEL;
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT f.id,'financial_donor' kind,f.name,replace(f.kind,'_',' ')||coalesce(', '||(SELECT count(*) FROM donations x WHERE x.donor_id=f.id AND x.deleted_at IS NULL)||' donations','') detail,coalesce({AREA_LABEL},(SELECT t.name||', '||d.name FROM tehsils t JOIN districts d ON d.id=t.district_id WHERE t.id=f.tehsil_id),(SELECT name FROM districts WHERE id=f.district_id),nullif(trim(coalesce(f.city,'')||' '||coalesce(f.country,'')),'')) area,f.deleted_at,u.username deleted_by,f.delete_reason reason,f.updated_at FROM financial_donors f LEFT JOIN users u ON u.id=f.deleted_by LEFT JOIN villages v ON v.id=f.village_id LEFT JOIN tehsils t ON t.id=v.tehsil_id LEFT JOIN districts d ON d.id=t.district_id WHERE f.deleted_at IS NOT NULL ORDER BY f.deleted_at DESC,f.id")))
        .fetch_all(&mut **tx).await?)
}
