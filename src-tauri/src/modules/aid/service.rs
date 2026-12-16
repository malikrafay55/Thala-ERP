use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "aid";
pub async fn aid(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
    patient: Option<&str>,
) -> Result<Vec<Aid>> {
    rbac::check(&a.grants, MODULE, false)?;
    let mut rows = repo::aid(tx, key, patient).await?;
    for r in &mut rows {
        r.media_ids = reg::clinical_ids(tx, MODULE, &r.id).await?;
        r.voided = ledger::aid_void(tx, &r.id).await?;
        r.voucher_no = ledger::linked_number(tx, a, &r.id).await?;
    }
    Ok(rows)
}
pub async fn one_aid(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<Aid> {
    aid(tx, a, Some(key), None).await?.pop().ok_or(MISSING)
}
pub async fn create_aid(s: &App, h: &HeaderMap, v: AidInput) -> Result<Aid> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if !audit::replay(
        &mut tx,
        &a.id,
        MODULE,
        &key,
        "patient_financial_assistance",
        &v,
    )
    .await?
    {
        pay(&mut tx, &a, &key, &v).await?;
    }
    let row = one_aid(&mut tx, &a, &key).await?;
    tx.commit().await?;
    Ok(row)
}

use crate::modules::{accounting::service as ledger, registration::service as reg};
async fn pay(tx: &mut Tx<'_>, a: &auth::Actor, key: &str, v: &AidInput) -> Result<()> {
    let p = reg::patient(tx, &v.patient_id).await?;
    reg::event_date(&v.paid_on, &p.dob, true)?;
    if !(1..=9_007_199_254_740_991).contains(&v.amount_paisa)
        || v.recipient.trim().is_empty()
        || !matches!(v.fund.as_str(), "general" | "zakat")
        || !matches!(
            v.kind.as_str(),
            "stipend" | "travel" | "reimbursement" | "emergency" | "ration_other"
        )
        || !matches!(
            v.method.as_str(),
            "cash" | "bank_transfer" | "jazzcash" | "easypaisa"
        )
    {
        return Err(INVALID);
    }
    ledger::check_payment(tx, &v.account_id, &v.method).await?;
    repo::insert_aid(tx, key, &a.id, v).await?;
    reg::clinical_link(tx, MODULE, key, a, &v.media_ids).await?;
    if v.auto_post {
        ledger::post_aid(tx, a, key).await?
    }
    Ok(())
}
