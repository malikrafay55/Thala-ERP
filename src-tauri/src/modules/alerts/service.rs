use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "alerts";
use crate::modules::{consultations, medicines::service as meds};
use http::Filters;
fn module(kind: &str) -> Result<&'static str> {
    match kind {
        "transfusion" => Ok("transfusions"),
        "consultation" => Ok("consultations"),
        "lab_order" | "lab" => Ok("labs"),
        "stock" => Ok("medicines"),
        _ => Err(INVALID),
    }
}
fn queue(k: &str) -> &str {
    if k == "lab_order" {
        "lab"
    } else {
        k
    }
}
pub async fn rows(tx: &mut Tx<'_>, a: &auth::Actor, f: &Filters) -> Result<Vec<AlertRow>> {
    let today = reg::today();
    let mut rows = vec![];
    for q in ["transfusion", "consultation", "lab", "stock"] {
        if f.queue.as_deref().is_some_and(|v| v != q) {
            continue;
        }
        if rbac::check(&a.grants, module(q)?, false).is_err() {
            if f.queue.is_some() {
                return Err(DENIED);
            }
            continue;
        }
        if q == "stock" {
            let catalog = meds::medicines(tx, a, None).await?;
            let batches = meds::stock_batches(tx, a, None).await?;
            for m in catalog {
                let mut count = 0i64;
                for b in batches
                    .iter()
                    .filter(|b| b.medicine_id == m.id && b.remaining > 0)
                {
                    let days = (b
                        .expires_on
                        .parse::<chrono::NaiveDate>()
                        .map_err(|_| INVALID)?
                        - today)
                        .num_days();
                    if days >= 0 {
                        count += i64::from(b.remaining)
                    }
                    if days <= 60 {
                        rows.push(AlertRow {
                            source: AlertSource {
                                kind: "batch".into(),
                                id: b.id.clone(),
                            },
                            patient_id: None,
                            due_on: Some(b.expires_on.clone()),
                            bucket: if days < 0 { "expired" } else { "expiring" }.into(),
                            summary: format!("{}, batch {}: {} left", m.name, b.batch_no, b.remaining),
                            updated_at: b.updated_at.clone(),
                            contacts: vec![],
                        })
                    }
                }
                if count <= i64::from(m.low_threshold) {
                    rows.push(AlertRow {
                        source: AlertSource {
                            kind: "medicine".into(),
                            id: m.id,
                        },
                        patient_id: None,
                        due_on: None,
                        bucket: "low".into(),
                        summary: format!("{}: {} available", m.name, count),
                        updated_at: m.updated_at,
                        contacts: vec![],
                    })
                }
            }
            continue;
        }
        for x in repo::due(tx, q, &today.to_string()).await? {
            if !f.area(&x.district_id, &x.tehsil_id, &x.village_id)
                || !match f.support.as_deref() {
                    None => true,
                    Some("free_medicines") => x.medicines,
                    Some("free_lab_tests") => x.labs,
                    Some("blood_transfusion_support") => x.blood,
                    Some("financial_assistance") => x.aid,
                    _ => return Err(INVALID),
                }
            {
                continue;
            }
            let days =
                (x.due_on.parse::<chrono::NaiveDate>().map_err(|_| INVALID)? - today).num_days();
            if days > 7 {
                continue;
            }
            let contacts = repo::contacts(tx, &x.id).await?;
            rows.push(AlertRow {
                source: AlertSource {
                    kind: if q == "lab" { "lab_order" } else { q }.into(),
                    id: x.id,
                },
                patient_id: Some(x.patient_id),
                due_on: Some(x.due_on),
                bucket: if days < 0 || x.missed {
                    "overdue"
                } else if days == 0 {
                    "today"
                } else {
                    "next_7"
                }
                .into(),
                summary: x.summary,
                updated_at: x.updated_at,
                contacts,
            })
        }
    }
    rows.retain(|x| f.bucket.as_ref().is_none_or(|b| b == &x.bucket));
    Ok(rows)
}
pub async fn list(s: &App, h: &HeaderMap, f: Filters) -> Result<Vec<AlertRow>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    rows(&mut tx, &a, &f).await
}
async fn check(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    h: &HeaderMap,
    src: &AlertSource,
    edit: bool,
) -> Result<repo::Due> {
    if !matches!(
        src.kind.as_str(),
        "lab_order" | "consultation" | "transfusion"
    ) {
        return Err(INVALID);
    }
    rbac::check(&a.grants, module(&src.kind)?, edit)?;
    let r = repo::due(tx, queue(&src.kind), &reg::today().to_string())
        .await?
        .into_iter()
        .find(|x| x.id == src.id)
        .ok_or(MISSING)?;
    http::revision(h, &r.updated_at)?;
    Ok(r)
}
pub async fn contact(s: &App, h: &HeaderMap, v: Contact) -> Result<Reminder> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    rbac::check(&a.grants, module(&v.source.kind)?, false)?;
    if !audit::replay(&mut tx, &a.id, MODULE, &key, "contact", &v).await? {
        check(&mut tx, &a, h, &v.source, false).await?;
        repo::add(&mut tx, &key, &a.id, &v).await?
    }
    let row = repo::find(&mut tx, &key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn reschedule(s: &App, h: &HeaderMap, v: Reschedule) -> Result<serde_json::Value> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = check(&mut tx, &a, h, &v.source, true).await?;
    reg::event_date(
        &v.due_on,
        &reg::patient(&mut tx, &old.patient_id).await?.dob,
        false,
    )?;
    if v.due_on == old.due_on {
        return Err(INVALID);
    }
    audit::change(
        &mut tx,
        &a.id,
        module(&v.source.kind)?,
        &v.source.id,
        &v.reason,
        &old.due_on,
    )
    .await?;
    let result = if v.source.kind == "consultation" {
        let r = consultations::service::replace(&mut tx, &a, &v.source.id, v.due_on).await?;
        serde_json::to_value(r).map_err(|_| INTERNAL)?
    } else {
        repo::reschedule(&mut tx, &v).await?;
        if v.source.kind == "lab_order" {
            serde_json::to_value(
                crate::modules::labs::service::get_lab_order(&mut tx, &a, &v.source.id).await?,
            )
            .map_err(|_| INTERNAL)?
        } else {
            serde_json::to_value(
                crate::modules::transfusions::service::get_transfusion(&mut tx, &a, &v.source.id)
                    .await?,
            )
            .map_err(|_| INTERNAL)?
        }
    };
    tx.commit().await?;
    Ok(result)
}
