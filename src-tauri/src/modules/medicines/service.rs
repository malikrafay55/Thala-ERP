use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "medicines";
pub async fn medicines(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
) -> Result<Vec<Medicine>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::medicines(tx, key).await?;
    Ok(rows)
}
pub async fn one_medicines(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<Medicine> {
    medicines(tx, a, Some(key)).await?.pop().ok_or(MISSING)
}
pub async fn create_medicines(s: &App, h: &HeaderMap, v: MedicineInput) -> Result<Medicine> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(original) = audit::original(&mut tx, &a.id, &key, "medicines", &v).await? {
        return Ok(original);
    }
    validate_medicines(&mut tx, &v).await?;
    let id = match repo::revive_medicines(&mut tx, &v).await? {
        Some(old) => {
            audit::log(
                &mut tx,
                &a.id,
                MODULE,
                &old,
                "RESTORE",
                Some(crate::modules::accounting::service::REVIVED),
            )
            .await?;
            old
        }
        None => {
            repo::insert_medicines(&mut tx, &key, &a.id, &v).await?;
            key.clone()
        }
    };
    let row = one_medicines(&mut tx, &a, &id).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "medicines", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn edit_medicines(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
    retire: bool,
) -> Result<Medicine> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = one_medicines(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    let row = if retire {
        let reason: Retire = serde_json::from_value(patch).map_err(|_| INVALID)?;
        guard_medicines(&mut tx, &old, None).await?;
        audit::change(&mut tx, &a.id, MODULE, key, &reason.reason, &old).await?;
        repo::retire_medicines(&mut tx, key).await?
    } else {
        let (v, reason): (MedicineInput, String) =
            http::correction(&old, patch, &["name", "strength", "unit", "low_threshold"])?;
        validate_medicines(&mut tx, &v).await?;
        guard_medicines(&mut tx, &old, Some(&v)).await?;
        audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
        repo::update_medicines(&mut tx, key, &v).await?;
        one_medicines(&mut tx, &a, key).await?
    };
    tx.commit().await?;
    Ok(row)
}

pub async fn stock_batches(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
) -> Result<Vec<Batch>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::stock_batches(tx, key).await?;
    Ok(rows)
}
pub async fn one_stock_batches(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<Batch> {
    stock_batches(tx, a, Some(key)).await?.pop().ok_or(MISSING)
}
pub async fn create_stock_batches(s: &App, h: &HeaderMap, v: BatchInput) -> Result<Batch> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(original) =
        audit::original(&mut tx, &a.id, &key, "medicine_stock_batches", &v).await?
    {
        return Ok(original);
    }
    validate_stock_batches(&mut tx, &v).await?;
    repo::insert_stock_batches(&mut tx, &key, &a.id, &v).await?;
    let row = one_stock_batches(&mut tx, &a, &key).await?;
    audit::created_record(
        &mut tx,
        &a.id,
        MODULE,
        &key,
        "medicine_stock_batches",
        &v,
        &row,
    )
    .await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn issues(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
    patient: Option<&str>,
) -> Result<Vec<Issue>> {
    issues_latest(tx, a, key, patient, -1).await
}
/// The newest `limit` rows of [`issues`] read in SQL (the profile summary); negative reads all.
pub async fn issues_latest(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
    patient: Option<&str>,
    limit: i64,
) -> Result<Vec<Issue>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::issues_latest(tx, key, patient, limit).await?;
    Ok(rows)
}
pub async fn one_issues(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<Issue> {
    issues(tx, a, Some(key), None).await?.pop().ok_or(MISSING)
}
pub async fn create_issues(s: &App, h: &HeaderMap, v: IssueInput) -> Result<Issue> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(original) = audit::original(&mut tx, &a.id, &key, "medicine_issuances", &v).await? {
        return Ok(original);
    }
    dispense(&mut tx, &a, &key, &v).await?;
    let row = one_issues(&mut tx, &a, &key).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "medicine_issuances", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}

use crate::modules::registration::service as reg;
use chrono::{Months, NaiveDate};
async fn validate_medicines(_tx: &mut Tx<'_>, v: &MedicineInput) -> Result<()> {
    if [&v.name, &v.strength, &v.unit]
        .iter()
        .any(|s| s.trim().is_empty() || s.trim() != s.as_str())
        || v.low_threshold < 0
    {
        return Err(INVALID);
    }
    Ok(())
}
async fn guard_medicines(
    tx: &mut Tx<'_>,
    old: &Medicine,
    new: Option<&MedicineInput>,
) -> Result<()> {
    if new.is_none_or(|v| v.name != old.name || v.unit != old.unit || v.strength != old.strength)
        && repo::dependencies(tx, &old.id, new.is_none()).await?
    {
        return Err(CONFLICT);
    }
    Ok(())
}
async fn validate_stock_batches(tx: &mut Tx<'_>, v: &BatchInput) -> Result<()> {
    reg::event_date(&v.received_on, "0001-01-01", true)?;
    reg::event_date(&v.expires_on, &v.received_on, false)?;
    if v.batch_no.trim().is_empty()
        || v.received <= 0
        || !matches!(v.source.as_str(), "purchased" | "in_kind")
        || repo::medicines(tx, Some(&v.medicine_id)).await?.is_empty()
    {
        return Err(INVALID);
    }
    Ok(())
}
/// The issue rate behind Stock.days_left is read over this many days, today included.
const RATE_DAYS: i64 = 90;
pub async fn stock(s: &App, h: &HeaderMap, q: StockFilter) -> Result<Vec<Stock>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let catalog = medicines(&mut tx, &a, q.medicine_id.as_deref()).await?;
    let mut by_med = std::collections::HashMap::<String, Vec<Batch>>::new();
    for b in stock_batches(&mut tx, &a, None).await? {
        by_med.entry(b.medicine_id.clone()).or_default().push(b)
    }
    let today = reg::today();
    let end = (today + chrono::Duration::days(q.expiring_days.unwrap_or(60).into())).to_string();
    let day = today.to_string();
    let since = (today - chrono::Duration::days(RATE_DAYS - 1)).to_string();
    let issued: std::collections::HashMap<String, i64> =
        repo::issued_between(&mut tx, &since, &day)
            .await?
            .into_iter()
            .collect();
    let mut rows = vec![];
    for m in catalog {
        let batches = by_med.remove(&m.id).unwrap_or_default();
        let (mut remaining, mut expiring_ids, mut expired_ids) = (0i64, vec![], vec![]);
        for b in &batches {
            if b.remaining == 0 {
                continue;
            }
            if b.expires_on < day {
                expired_ids.push(b.id.clone())
            } else {
                remaining += i64::from(b.remaining);
                if b.expires_on <= end {
                    expiring_ids.push(b.id.clone())
                }
            }
        }
        let low = remaining <= i64::from(m.low_threshold);
        if q.low.is_some_and(|v| v != low) || q.expiring_days.is_some() && expiring_ids.is_empty() {
            continue;
        }
        let days_left = issued
            .get(&m.id)
            .filter(|n| **n > 0)
            .map(|n| remaining * RATE_DAYS / n);
        rows.push(Stock {
            medicine_id: m.id,
            remaining,
            low,
            batches,
            expiring_ids,
            expired_ids,
            days_left,
        })
    }
    Ok(rows)
}
async fn dispense(tx: &mut Tx<'_>, a: &auth::Actor, key: &str, v: &IssueInput) -> Result<()> {
    let p = reg::patient(tx, &v.patient_id).await?;
    reg::event_date(&v.issued_on, &p.dob, true)?;
    if v.dosage.trim().is_empty()
        || v.quantity <= 0
        || v.duration_days <= 0
        || !matches!(v.funding.as_str(), "general" | "zakat" | "in_kind")
    {
        return Err(INVALID);
    }
    let b = one_stock_batches(tx, a, &v.batch_id).await?;
    if (b.source == "in_kind") != (v.funding == "in_kind") || b.received_on > v.issued_on {
        return Err(Error(422, "RULE_VIOLATION"));
    }
    let zakat = if v.funding == "zakat" {
        reg::zakat_check(tx, &v.patient_id, v.zakat_reason.as_deref()).await?
    } else {
        None
    };
    if !repo::deduct(tx, v, &reg::today().to_string()).await? {
        return Err(Error(409, "INSUFFICIENT_STOCK"));
    }
    audit::change(tx, &a.id, MODULE, &b.id, "medicine issued", &b).await?;
    repo::insert_issues(tx, key, &a.id, v).await?;
    if let Some(note) = zakat {
        audit::log(tx, &a.id, MODULE, key, "UPDATE", Some(&note)).await?;
    }
    Ok(())
}
fn period(month: &str) -> Result<(String, String)> {
    let start: NaiveDate = format!("{month}-01").parse().map_err(|_| INVALID)?;
    if start.format("%Y-%m").to_string() != month || start > reg::today() {
        return Err(INVALID);
    }
    Ok((
        start
            .checked_sub_months(Months::new(1))
            .ok_or(INVALID)?
            .to_string(),
        start.to_string(),
    ))
}
async fn prior(tx: &mut Tx<'_>, a: &auth::Actor, patient: &str, month: &str) -> Result<Vec<Issue>> {
    let (from, to) = period(month)?;
    reg::patient(tx, patient).await?;
    Ok(issues(tx, a, None, Some(patient))
        .await?
        .into_iter()
        .filter(|r| r.issued_on >= from && r.issued_on < to)
        .collect())
}
pub async fn preview(
    s: &App,
    h: &HeaderMap,
    patient: &str,
    month: &str,
) -> Result<Vec<IssueInput>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let day = reg::today().to_string();
    let issued_on = if day.starts_with(month) {
        day
    } else {
        format!("{month}-01")
    };
    Ok(prior(&mut tx, &a, patient, month)
        .await?
        .into_iter()
        .map(|x| IssueInput {
            patient_id: x.patient_id,
            batch_id: x.batch_id,
            issued_on: issued_on.clone(),
            dosage: x.dosage,
            quantity: x.quantity,
            duration_days: x.duration_days,
            funding: x.funding,
            zakat_reason: None,
        })
        .collect())
}
pub async fn repeat(s: &App, h: &HeaderMap, patient: &str, v: Repeat) -> Result<Vec<Issue>> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if v.items.is_empty()
        || v.items
            .iter()
            .any(|x| x.patient_id != patient || !x.issued_on.starts_with(&v.month))
    {
        return Err(INVALID);
    }
    let mut rows = vec![];
    if audit::replay(&mut tx, &a.id, MODULE, &key, "repeat", &v).await? {
        for k in repo::repeat_keys(&mut tx, &key).await? {
            rows.push(one_issues(&mut tx, &a, &k).await?)
        }
    } else {
        let mut source = prior(&mut tx, &a, patient, &v.month).await?;
        for (i, item) in v.items.iter().enumerate() {
            let batch = one_stock_batches(&mut tx, &a, &item.batch_id).await?;
            let pos = source
                .iter()
                .position(|r| r.medicine_id == batch.medicine_id)
                .ok_or(INVALID)?;
            source.swap_remove(pos);
            let k = if i == 0 { key.clone() } else { id() };
            dispense(&mut tx, &a, &k, item).await?;
            if i != 0 {
                audit::log(
                    &mut tx,
                    &a.id,
                    MODULE,
                    &k,
                    "CREATE",
                    Some(&format!("repeat:{key}")),
                )
                .await?;
            }
            rows.push(one_issues(&mut tx, &a, &k).await?);
        }
    }
    tx.commit().await?;
    Ok(rows)
}
