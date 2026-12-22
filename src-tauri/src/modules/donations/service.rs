use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "donations";
use crate::modules::accounting::service as ledger;
use axum::Json;
use http::{Envelope, Filters};
async fn get_donor(tx: &mut Tx<'_>, key: &str) -> Result<FinancialDonor> {
    let row = repo::directory(tx, Some(key)).await?.pop().ok_or(MISSING)?;
    Ok(row)
}
pub async fn donor(s: &App, h: &HeaderMap, key: &str) -> Result<FinancialDonor> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    get_donor(&mut tx, key).await
}
pub async fn donors(
    s: &App,
    h: &HeaderMap,
    f: Filters,
) -> Result<Json<Envelope<Vec<FinancialDonor>>>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    let mut rows = repo::directory(&mut tx, None).await?;
    f.validate("q limit cursor sort district_id tehsil_id village_id")?;
    let q = f.q.as_deref().unwrap_or_default().to_lowercase();
    rows.retain(|x| {
        f.district_id
            .as_ref()
            .is_none_or(|v| Some(v) == x.district_id.as_ref())
            && f.tehsil_id
                .as_ref()
                .is_none_or(|v| Some(v) == x.tehsil_id.as_ref())
            && f.village_id
                .as_ref()
                .is_none_or(|v| Some(v) == x.village_id.as_ref())
            && format!(
                "{} {} {}",
                x.name,
                x.phone.as_deref().unwrap_or_default(),
                x.email.as_deref().unwrap_or_default()
            )
            .to_lowercase()
            .contains(&q)
    });

    f.order(&mut rows, Some("name"), |x| (&x.id, &x.created_at, &x.name))?;
    f.page("donor", rows, |x| &x.id)
}
pub async fn add_donor(s: &App, h: &HeaderMap, v: FinancialDonorInput) -> Result<FinancialDonor> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(row) = audit::original(&mut tx, &a.id, &key, "donor", &v).await? {
        return Ok(row);
    }
    validate(&v)?;
    place(&mut tx, &v).await?;
    repo::insert(&mut tx, &key, &a.id, &v).await?;
    let row = get_donor(&mut tx, &key).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "donor", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn edit_donor(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<FinancialDonor> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_donor(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;

    let (v, reason): (FinancialDonorInput, String) = http::correction(
        &old,
        patch,
        &[
            "name",
            "phone",
            "email",
            "city",
            "country",
            "kind",
            "pledge_paisa",
            "pledge_start",
            "pledge_end",
            "district_id",
            "tehsil_id",
            "village_id",
        ],
    )?;
    validate(&v)?;
    place(&mut tx, &v).await?;
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;

    repo::update(&mut tx, key, &v).await?;
    let row = get_donor(&mut tx, key).await?;
    tx.commit().await?;
    Ok(row)
}
async fn place(tx: &mut Tx<'_>, v: &FinancialDonorInput) -> Result<()> {
    crate::modules::locations::service::check_placement(
        tx,
        v.district_id.as_deref(),
        v.tehsil_id.as_deref(),
        v.village_id.as_deref(),
    )
    .await
}
fn validate(v: &FinancialDonorInput) -> Result<()> {
    if v.name.trim().is_empty()
        || !matches!(v.kind.as_str(), "one_time" | "monthly" | "institutional")
        || v.email.as_ref().is_some_and(|x| !x.contains('@'))
    {
        return Err(INVALID);
    }
    if v.pledge_paisa == 0 {
        if v.kind == "monthly" || v.pledge_start.is_some() || v.pledge_end.is_some() {
            return Err(INVALID);
        }
    } else {
        ledger::positive(v.pledge_paisa)?;
        if v.kind == "one_time" {
            return Err(INVALID);
        }
        let start = v.pledge_start.as_deref().ok_or(INVALID)?;
        reg::event_date(start, "1900-01-01", false)?;
        if let Some(end) = &v.pledge_end {
            reg::event_date(end, start, false)?;
        }
    }
    Ok(())
}
async fn get_donation(tx: &mut Tx<'_>, key: &str) -> Result<Donation> {
    let row = repo::gifts(tx, Some(key)).await?.pop().ok_or(MISSING)?;
    Ok(row)
}
pub async fn donation(s: &App, h: &HeaderMap, key: &str) -> Result<Donation> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    get_donation(&mut tx, key).await
}
pub async fn donations(
    s: &App,
    h: &HeaderMap,
    f: Filters,
) -> Result<Json<Envelope<Vec<Donation>>>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    let mut rows = repo::gifts(&mut tx, None).await?;
    f.validate("donor_id from to sort limit cursor")?;
    rows.retain(|x| {
        f.dated(&x.received_on) && f.donor_id.as_ref().is_none_or(|k| k == &x.donor_id)
    });

    f.order(&mut rows, Some("date"), |x| {
        (&x.id, &x.created_at, &x.received_on)
    })?;
    f.page("donation", rows, |x| &x.id)
}
pub async fn add_donation(s: &App, h: &HeaderMap, v: DonationInput) -> Result<Donation> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(row) = audit::original(&mut tx, &a.id, &key, "donation", &v).await? {
        return Ok(row);
    }
    get_donor(&mut tx, &v.donor_id).await?;
    reg::event_date(&v.received_on, "1900-01-01", true)?;
    ledger::positive(v.amount_paisa)?;
    ledger::fund(&v.fund)?;
    match (v.method.as_str(), &v.account_id) {
        ("in_kind", None) => {}
        ("cash" | "bank_transfer" | "jazzcash" | "easypaisa" | "cheque", Some(k)) => {
            ledger::check_payment(&mut tx, k, &v.method).await?
        }
        _ => return Err(INVALID),
    }
    let n = ledger::number(&mut tx, &a.id, "REC", &v.received_on).await?;
    repo::gift(&mut tx, &a.id, &key, &n, &v).await?;
    ledger::post_link(&mut tx, &a, &key, &v.received_on, false).await?;
    let row = get_donation(&mut tx, &key).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "donation", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn statement(s: &App, h: &HeaderMap, key: &str, f: Filters) -> Result<Statement> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    f.validate("year")?;
    let year = f
        .year
        .filter(|y| (1900..=9999).contains(y))
        .ok_or(INVALID)?;
    let donor = get_donor(&mut tx, key).await?.name;
    let mut donations = repo::gifts(&mut tx, None).await?;
    donations.retain(|x| x.donor_id == key && x.received_on.starts_with(&year.to_string()));
    let mut totals_by_fund = std::collections::BTreeMap::new();
    let mut in_kind_paisa = 0;
    for x in donations.iter().filter(|x| !x.voided) {
        if x.method == "in_kind" {
            in_kind_paisa += x.amount_paisa
        } else {
            *totals_by_fund.entry(x.fund.clone()).or_default() += x.amount_paisa
        }
    }
    Ok(Statement {
        donor,
        year,
        donations,
        totals_by_fund,
        in_kind_paisa,
    })
}
pub async fn overdue(s: &App, h: &HeaderMap, f: Filters) -> Result<Vec<Pledge>> {
    use chrono::Datelike;
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    f.validate("month donor_id")?;
    let cutoff = format!("{}-01", f.period()?)
        .parse::<chrono::NaiveDate>()
        .map_err(|_| INVALID)?;
    if cutoff > reg::today() {
        return Err(INVALID);
    }
    let gifts = repo::gifts(&mut tx, None).await?;
    let mut rows = vec![];
    for d in repo::directory(&mut tx, None).await? {
        if f.donor_id.as_ref().is_some_and(|k| k != &d.id) {
            continue;
        }
        let Some(start) = d.pledge_start else {
            continue;
        };
        let begin = reg::event_date(&start, "1900-01-01", false)?;
        let last = d
            .pledge_end
            .as_ref()
            .map(|e| reg::event_date(e, &start, false))
            .transpose()?
            .unwrap_or(cutoff)
            .min(cutoff.pred_opt().ok_or(INVALID)?);
        if last < begin {
            continue;
        }
        let months =
            12 * (last.year() - begin.year()) + last.month() as i32 - begin.month() as i32 + 1;
        let due_paisa = i64::from(months) * d.pledge_paisa;
        let end = last.to_string();
        let paid_paisa = gifts
            .iter()
            .filter(|x| {
                x.donor_id == d.id
                    && !x.voided
                    && x.method != "in_kind"
                    && x.received_on >= start
                    && x.received_on <= end
            })
            .map(|x| x.amount_paisa)
            .sum();
        if paid_paisa < due_paisa {
            rows.push(Pledge {
                donor_id: d.id,
                name: d.name,
                due_paisa,
                paid_paisa,
            })
        }
    }
    Ok(rows)
}

/// Archives (soft deletes) an NGO donor. Needs full_void on donations. Posted donations and their
/// Cash Book vouchers stay untouched; listings show the donor as "Archived Donor".
pub async fn archive(s: &App, h: &HeaderMap, key: &str, reason: &str) -> Result<audit::Archived> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    rbac::check_void(&a.grants, MODULE)?;
    let old = get_donor(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    if reason.trim().is_empty() {
        return Err(INVALID);
    }
    let stamp = now();
    repo::archive(&mut tx, key, &a.id, reason.trim(), &stamp).await?;
    audit::archival(&mut tx, &a.id, MODULE, key, false, reason, &old).await?;
    tx.commit().await?;
    Ok(audit::Archived {
        id: key.into(),
        kind: "financial_donor".into(),
        deleted_at: stamp,
    })
}
/// Restores an archived NGO donor. Super Admin only.
pub async fn restore(s: &App, h: &HeaderMap, key: &str, reason: &str) -> Result<FinancialDonor> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    a.require_admin()?;
    let old = repo::archived(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    audit::archival(&mut tx, &a.id, MODULE, key, true, reason, &old).await?;
    repo::restore(&mut tx, key).await?;
    let row = get_donor(&mut tx, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn deleted(tx: &mut Tx<'_>) -> Result<Vec<audit::DeletedRecord>> {
    repo::deleted(tx).await
}
