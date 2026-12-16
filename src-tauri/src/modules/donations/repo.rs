use super::models::*;
use crate::core::now;
use crate::core::{error::*, Tx};
pub async fn directory(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<FinancialDonor>> {
    Ok(sqlx::query_as("SELECT * FROM financial_donors WHERE deleted_at IS NULL AND (?1 IS NULL OR id=?1) ORDER BY name,id").bind(key).fetch_all(&mut **tx).await?)
}
pub async fn insert(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &FinancialDonorInput,
) -> Result<()> {
    sqlx::query("INSERT INTO financial_donors(id,created_at,updated_at,created_by,name,phone,email,city,country,kind,pledge_paisa,pledge_start,pledge_end) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)").bind(key).bind(now()).bind(actor).bind(&v.name).bind(&v.phone).bind(&v.email).bind(&v.city).bind(&v.country).bind(&v.kind).bind(v.pledge_paisa).bind(&v.pledge_start).bind(&v.pledge_end).execute(&mut **tx).await?;
    Ok(())
}
pub async fn update(tx: &mut Tx<'_>, key: &str, v: &FinancialDonorInput) -> Result<()> {
    sqlx::query("UPDATE financial_donors SET updated_at=?,name=?,phone=?,email=?,city=?,country=?,kind=?,pledge_paisa=?,pledge_start=?,pledge_end=? WHERE id=?").bind(now()).bind(&v.name).bind(&v.phone).bind(&v.email).bind(&v.city).bind(&v.country).bind(&v.kind).bind(v.pledge_paisa).bind(&v.pledge_start).bind(&v.pledge_end).bind(key).execute(&mut **tx).await?;
    Ok(())
}
pub async fn gifts(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<Donation>> {
    Ok(sqlx::query_as("SELECT d.*,p.name donor,z.id IS NOT NULL voided FROM donations d JOIN financial_donors p ON p.id=d.donor_id JOIN accounting_vouchers v ON v.donation_id=d.id LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE d.deleted_at IS NULL AND (?1 IS NULL OR d.id=?1) ORDER BY received_on DESC,d.id").bind(key).fetch_all(&mut **tx).await?)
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
