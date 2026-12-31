use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "labs";
pub async fn close_open_orders(
    tx: &mut Tx<'_>,
    actor: &str,
    patient: &str,
    why: &str,
) -> Result<()> {
    for id in repo::close_open_orders(tx, patient).await? {
        audit::log(tx, actor, MODULE, &id, "SOFT_DELETE", Some(why)).await?;
    }
    Ok(())
}
pub async fn lab_test_types(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
) -> Result<Vec<LabTestType>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::lab_test_types(tx, key).await?;

    Ok(rows)
}
pub async fn lab_type_usage(tx: &mut Tx<'_>, a: &auth::Actor) -> Result<Vec<LabTypeUsage>> {
    rbac::check(&a.grants, MODULE, false)?;
    repo::lab_type_usage(tx).await
}
pub async fn get_lab_test_type(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<LabTestType> {
    lab_test_types(tx, a, Some(key)).await?.pop().ok_or(MISSING)
}
pub async fn create_lab_test_type(
    s: &App,
    h: &HeaderMap,
    v: LabTestTypeInput,
) -> Result<LabTestType> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(original) = audit::original(&mut tx, &a.id, &key, "lab_test_types", &v).await? {
        return Ok(original);
    }
    if !repo::lab_test_types(&mut tx, Some(&key)).await?.is_empty() {
        return Err(CONFLICT);
    }
    if v.name.trim().is_empty() {
        return Err(INVALID);
    }
    let id = match repo::revive_lab_test_type(&mut tx, &v.name).await? {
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
            insert_lab_test_type(&mut tx, &a, &key, &v).await?;
            key.clone()
        }
    };
    let row = get_lab_test_type(&mut tx, &a, &id).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "lab_test_types", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn historical_metrics(tx: &mut Tx<'_>, a: &auth::Actor) -> Result<Vec<LabMetric>> {
    rbac::check(&a.grants, MODULE, false)?;
    repo::historical_metrics(tx).await
}
pub async fn lab_metrics(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
) -> Result<Vec<LabMetric>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::lab_metrics(tx, key).await?;

    Ok(rows)
}
pub async fn get_lab_metric(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<LabMetric> {
    lab_metrics(tx, a, Some(key)).await?.pop().ok_or(MISSING)
}
pub async fn create_lab_metric(s: &App, h: &HeaderMap, v: LabMetricInput) -> Result<LabMetric> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if !audit::replay(&mut tx, &a.id, MODULE, &key, "lab_metrics", &v).await? {
        if !repo::lab_metrics(&mut tx, Some(&key)).await?.is_empty() {
            return Err(CONFLICT);
        }
        insert_lab_metric(&mut tx, &a, &key, &v).await?;
    }
    let row = get_lab_metric(&mut tx, &a, &key).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn lab_orders(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    patient: Option<&str>,
    key: Option<&str>,
) -> Result<Vec<LabOrder>> {
    lab_orders_latest(tx, a, patient, key, -1).await
}
/// The newest `limit` rows of [`lab_orders`] read in SQL (the profile summary); negative reads all.
pub async fn lab_orders_latest(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    patient: Option<&str>,
    key: Option<&str>,
    limit: i64,
) -> Result<Vec<LabOrder>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::lab_orders_latest(tx, key, patient, limit).await?;

    Ok(rows)
}
pub async fn get_lab_order(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<LabOrder> {
    lab_orders(tx, a, None, Some(key))
        .await?
        .pop()
        .ok_or(MISSING)
}
pub async fn create_lab_order(s: &App, h: &HeaderMap, v: LabOrderInput) -> Result<LabOrder> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if !audit::replay(&mut tx, &a.id, MODULE, &key, "lab_orders", &v).await? {
        if !repo::lab_orders(&mut tx, Some(&key), None)
            .await?
            .is_empty()
        {
            return Err(CONFLICT);
        }
        insert_lab_order(&mut tx, &a, &key, &v).await?;
    }
    let row = get_lab_order(&mut tx, &a, &key).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn lab_reports(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    patient: Option<&str>,
    key: Option<&str>,
) -> Result<Vec<LabReport>> {
    lab_reports_latest(tx, a, patient, key, -1).await
}
/// The newest `limit` rows of [`lab_reports`] read in SQL (the profile summary); negative reads all.
pub async fn lab_reports_latest(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    patient: Option<&str>,
    key: Option<&str>,
    limit: i64,
) -> Result<Vec<LabReport>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::lab_reports_latest(tx, key, patient, limit).await?;
    hydrate(tx, a, rows).await
}
pub async fn clinical_page(
    s: &App,
    h: &HeaderMap,
    q: http::ClinicalFilter,
) -> Result<axum::Json<http::Envelope<Vec<LabReport>>>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let seek = q.seek(s, &a, "lab-reports")?;
    let rows = repo::clinical_page(&mut tx, &q, &seek).await?;
    let mut out = seek.finish(rows, |r| {
        vec![r.test_date.clone(), r.created_at.clone(), r.id.clone()]
    })?;
    out.data = hydrate(&mut tx, &a, std::mem::take(&mut out.data)).await?;
    Ok(out)
}
async fn hydrate(
    tx: &mut Tx<'_>,
    _a: &auth::Actor,
    mut rows: Vec<LabReport>,
) -> Result<Vec<LabReport>> {
    let ids = rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>();
    let mut media = reg::media_by_record(tx, MODULE, &ids).await?;
    let mut readings = repo::readings(tx, &ids).await?;
    for r in &mut rows {
        r.media_ids = media.remove(&r.id).unwrap_or_default();
        r.values = readings.remove(&r.id).unwrap_or_default();
    }
    Ok(rows)
}
pub async fn get_lab_report(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<LabReport> {
    lab_reports(tx, a, None, Some(key))
        .await?
        .pop()
        .ok_or(MISSING)
}
pub async fn create_lab_report(s: &App, h: &HeaderMap, v: LabReportInput) -> Result<LabReport> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if !audit::replay(&mut tx, &a.id, MODULE, &key, "lab_reports", &v).await? {
        if !repo::lab_reports(&mut tx, Some(&key), None)
            .await?
            .is_empty()
        {
            return Err(CONFLICT);
        }
        insert_lab_report(&mut tx, &a, &key, &v).await?;
    }
    let row = get_lab_report(&mut tx, &a, &key).await?;
    tx.commit().await?;
    Ok(row)
}

async fn insert_lab_test_type(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &LabTestTypeInput,
) -> Result<()> {
    if v.name.trim().is_empty() {
        return Err(INVALID);
    }
    repo::save_lab_test_type(tx, key, &a.id, v).await
}
async fn insert_lab_metric(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &LabMetricInput,
) -> Result<()> {
    get_lab_test_type(tx, a, &v.test_type_id).await?;
    if v.name.trim().is_empty() || v.unit.trim().is_empty() {
        return Err(INVALID);
    }
    repo::save_lab_metric(tx, key, &a.id, v).await
}
async fn insert_lab_order(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &LabOrderInput,
) -> Result<()> {
    get_lab_test_type(tx, a, &v.test_type_id).await?;
    reg::event_date(
        &v.due_on,
        &reg::patient(tx, &v.patient_id).await?.dob,
        false,
    )?;
    repo::save_lab_order(tx, key, &a.id, v, None).await
}
async fn insert_lab_report(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &LabReportInput,
) -> Result<()> {
    get_lab_test_type(tx, a, &v.test_type_id).await?;
    reg::event_date(
        &v.test_date,
        &reg::patient(tx, &v.patient_id).await?.dob,
        true,
    )?;
    if v.lab_name.trim().is_empty()
        || v.media_ids.is_empty()
        || v.extra_data
            .as_ref()
            .is_some_and(|x| serde_json::from_str::<serde_json::Value>(x).is_err())
    {
        return Err(INVALID);
    }
    repo::save_lab_report(tx, key, &a.id, v).await?;
    reg::clinical_link(tx, MODULE, key, a, &v.media_ids).await?;
    write_values(tx, a, key, &v.test_type_id, &v.values).await?;
    if let Some(order) = &v.order_id {
        let old = get_lab_order(tx, a, order).await?;
        if old.report_id.is_some()
            || old.patient_id != v.patient_id
            || old.test_type_id != v.test_type_id
        {
            return Err(CONFLICT);
        }
        audit::change(tx, &a.id, MODULE, order, "report received", &old).await?;
        repo::save_lab_order(
            tx,
            order,
            &a.id,
            &LabOrderInput {
                patient_id: old.patient_id,
                test_type_id: old.test_type_id,
                due_on: old.due_on,
            },
            Some(key),
        )
        .await?;
    }
    Ok(())
}
async fn write_values(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    category: &str,
    values: &[Reading],
) -> Result<()> {
    let mut seen = std::collections::HashSet::new();
    for v in values {
        if !seen.insert(&v.metric_id)
            || get_lab_metric(tx, a, &v.metric_id).await?.test_type_id != category
        {
            return Err(INVALID);
        }
        match (v.reference_low, v.reference_high, &v.reference_source) {
            (None, None, None) => (),
            (Some(lo), Some(hi), Some(src)) if lo <= hi && !src.trim().is_empty() => (),
            _ => return Err(INVALID),
        }
        let (rid, new) = repo::set_value(tx, &a.id, key, v).await?;
        audit::log(
            tx,
            &a.id,
            MODULE,
            &rid,
            if new { "CREATE" } else { "UPDATE" },
            Some("reading"),
        )
        .await?;
    }
    Ok(())
}
pub async fn values(s: &App, h: &HeaderMap, key: &str, v: Values) -> Result<LabReport> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_lab_report(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    audit::change(&mut tx, &a.id, MODULE, key, &v.reason, &old).await?;
    let catalog = historical_metrics(&mut tx, &a).await?;
    for x in &old.values {
        if catalog
            .iter()
            .any(|m| m.id == x.metric_id && m.deleted_at.is_some())
        {
            continue;
        }
        if !v.values.iter().any(|y| x.metric_id == y.metric_id) {
            let rid = repo::remove_value(&mut tx, key, &x.metric_id).await?;
            audit::log(
                &mut tx,
                &a.id,
                MODULE,
                &rid,
                "UPDATE",
                Some("reading removed"),
            )
            .await?;
        }
    }
    write_values(&mut tx, &a, key, &old.test_type_id, &v.values).await?;
    repo::touch(&mut tx, key).await?;
    let row = get_lab_report(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn comparison(
    s: &App,
    h: &HeaderMap,
    patient: &str,
    ids: &str,
) -> Result<Vec<Comparison>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let keys: Vec<_> = ids.split(',').collect();
    if !(2..=5).contains(&keys.len()) {
        return Err(INVALID);
    }
    let mut dates = std::collections::HashSet::new();
    let mut units = std::collections::HashMap::new();
    let mut category = None;
    let catalog = historical_metrics(&mut tx, &a).await?;
    let mut rows = vec![];
    for key in keys {
        let r = get_lab_report(&mut tx, &a, key).await?;
        if r.patient_id != patient
            || !dates.insert(r.test_date.clone())
            || category
                .replace(r.test_type_id.clone())
                .is_some_and(|x| x != r.test_type_id)
        {
            return Err(INVALID);
        }
        for x in r.values {
            let m = catalog
                .iter()
                .find(|m| m.id == x.metric_id)
                .ok_or(MISSING)?;
            if units
                .insert(m.name.trim().to_lowercase(), m.unit.clone())
                .is_some_and(|u| u != m.unit)
            {
                return Err(INVALID);
            }
            let flag = match (x.reference_low, x.reference_high, x.reference_source) {
                (Some(l), Some(h), Some(src)) if !src.trim().is_empty() => Some(
                    if x.value < l {
                        "low"
                    } else if x.value > h {
                        "high"
                    } else {
                        "within"
                    }
                    .into(),
                ),
                _ => None,
            };
            rows.push(Comparison {
                date: r.test_date.clone(),
                metric_id: m.id.clone(),
                value: x.value,
                unit: m.unit.clone(),
                flag,
            })
        }
    }
    // Dates oldest first; inside a date the catalogue's display order (CBC: Hb, WBC, Platelets, ...).
    let position = |m: &str| catalog.iter().position(|x| x.id == m).unwrap_or(usize::MAX);
    rows.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then(position(&a.metric_id).cmp(&position(&b.metric_id)))
    });
    Ok(rows)
}
pub async fn patch_lab_test_type(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<LabTestType> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_lab_test_type(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    let (v, reason): (LabTestTypeInput, String) = http::correction(&old, patch, &["name"])?;
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
    insert_lab_test_type(&mut tx, &a, key, &v).await?;
    let row = get_lab_test_type(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn retire_lab_test_type(
    s: &App,
    h: &HeaderMap,
    key: &str,
    reason: &str,
) -> Result<LabTestType> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_lab_test_type(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    if repo::used_lab_test_type(&mut tx, key).await? {
        return Err(CONFLICT);
    }
    audit::change(&mut tx, &a.id, MODULE, key, reason, &old).await?;
    let row = repo::retire_lab_test_type(&mut tx, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn patch_lab_metric(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<LabMetric> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_lab_metric(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    let (v, reason): (LabMetricInput, String) = http::correction(
        &LabMetricInput {
            name: old.name.clone(),
            unit: old.unit.clone(),
            test_type_id: old.test_type_id.clone(),
        },
        patch,
        &["name", "unit"],
    )?;
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
    if let Some(previous) = repo::restore_matching_metric(&mut tx, &v).await? {
        repo::retire_lab_metric(&mut tx, key).await?;
        repo::copy_order(&mut tx, key, &previous).await?;
        audit::log(
            &mut tx,
            &a.id,
            MODULE,
            &previous,
            "UPDATE",
            Some("Reactivated previous metric version"),
        )
        .await?;
        let row = get_lab_metric(&mut tx, &a, &previous).await?;
        tx.commit().await?;
        return Ok(row);
    }
    if old.name == v.name && old.unit == v.unit {
        return Ok(old);
    }
    let replacement;
    let key = if repo::used_lab_metric(&mut tx, key).await? {
        repo::retire_lab_metric(&mut tx, key).await?;
        replacement = id();
        audit::log(
            &mut tx,
            &a.id,
            MODULE,
            &replacement,
            "CREATE",
            Some("New metric version"),
        )
        .await?;
        replacement.as_str()
    } else {
        key
    };
    insert_lab_metric(&mut tx, &a, key, &v).await?;
    if key != old.id {
        repo::copy_order(&mut tx, &old.id, key).await?;
    }
    let row = get_lab_metric(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn retire_lab_metric(
    s: &App,
    h: &HeaderMap,
    key: &str,
    reason: &str,
) -> Result<LabMetric> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_lab_metric(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    audit::change(&mut tx, &a.id, MODULE, key, reason, &old).await?;
    let row = repo::retire_lab_metric(&mut tx, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn patch_lab_order(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<LabOrder> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_lab_order(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    let (v, reason): (LabOrderInput, String) = http::correction(&old, patch, &["due_on"])?;
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
    if old.report_id.is_some() {
        return Err(CONFLICT);
    }
    insert_lab_order(&mut tx, &a, key, &v).await?;
    let row = get_lab_order(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn patch_lab_report(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<LabReport> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_lab_report(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    let (v, reason): (LabReportInput, String) = http::correction(
        &old,
        patch,
        &["test_date", "lab_name", "notes", "extra_data", "media_ids"],
    )?;
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
    reg::event_date(
        &v.test_date,
        &reg::patient(&mut tx, &v.patient_id).await?.dob,
        true,
    )?;
    if v.lab_name.trim().is_empty()
        || v.extra_data
            .as_ref()
            .is_some_and(|x| serde_json::from_str::<serde_json::Value>(x).is_err())
    {
        return Err(INVALID);
    }
    repo::save_lab_report(&mut tx, key, &a.id, &v).await?;
    reg::clinical_link(&mut tx, MODULE, key, &a, &v.media_ids).await?;
    let row = get_lab_report(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}

pub(crate) async fn seed_defaults(tx: &mut Tx<'_>, actor: &str) -> Result<()> {
    let existing: std::collections::HashSet<_> = repo::default_ids(tx).await?.into_iter().collect();
    repo::seed_defaults(tx, actor).await?;
    for row in repo::default_ids(tx).await? {
        if !existing.contains(&row) {
            audit::log(tx, actor, MODULE, &row, "CREATE", Some("initial defaults")).await?;
        }
    }
    Ok(())
}
