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
    aid_latest(tx, a, key, patient, -1).await
}
/// The newest `limit` rows of [`aid`] read in SQL (the profile summary); negative reads all.
pub async fn aid_latest(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
    patient: Option<&str>,
    limit: i64,
) -> Result<Vec<Aid>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::aid_latest(tx, key, patient, limit).await?;
    hydrate(tx, a, rows).await
}
pub async fn page(
    s: &App,
    h: &HeaderMap,
    f: http::Filters,
) -> Result<axum::Json<http::Envelope<Vec<Aid>>>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    f.validate("patient_id from to sort cursor limit")?;
    let page = http::SeekPage::new(s, &a, MODULE, &f)?;
    let rows = repo::page(&mut tx, &f, &page).await?;
    let mut response = page.finish(rows, |r| (&r.id, &r.created_at, &r.paid_on))?;
    let data = std::mem::take(&mut response.data);
    response.data = hydrate(&mut tx, &a, data).await?;
    Ok(response)
}
async fn hydrate(tx: &mut Tx<'_>, a: &auth::Actor, mut rows: Vec<Aid>) -> Result<Vec<Aid>> {
    let ids = rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>();
    let mut media = reg::media_by_record(tx, MODULE, &ids).await?;
    let mut postings = ledger::aid_postings(tx, a, &ids).await?;
    for r in &mut rows {
        r.media_ids = media.remove(&r.id).unwrap_or_default();
        (r.voucher_no, r.voided) = postings.remove(&r.id).unwrap_or_default();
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
    ledger::positive(v.amount_paisa)?;
    if v.recipient.trim().is_empty()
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
    let zakat = if v.fund == "zakat" {
        reg::zakat_check(tx, &v.patient_id, v.zakat_reason.as_deref()).await?
    } else {
        None
    };
    repo::insert_aid(tx, key, &a.id, v).await?;
    if let Some(note) = zakat {
        audit::log(tx, &a.id, MODULE, key, "UPDATE", Some(&note)).await?;
    }
    reg::clinical_link(tx, MODULE, key, a, &v.media_ids).await?;
    if v.auto_post {
        ledger::post_aid(tx, a, key).await?
    }
    Ok(())
}
