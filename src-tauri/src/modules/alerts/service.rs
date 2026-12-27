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
    collect(tx, a, f, true).await
}
/// The same rows without parent contacts, for counts (the dashboard's overdue figure).
pub async fn bare_rows(tx: &mut Tx<'_>, a: &auth::Actor, f: &Filters) -> Result<Vec<AlertRow>> {
    collect(tx, a, f, false).await
}
async fn collect(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    f: &Filters,
    history: bool,
) -> Result<Vec<AlertRow>> {
    let today = reg::today();
    // The child's photo and the parent's phone belong to registration (identity data).
    let identity = rbac::check(&a.grants, "registration", false).is_ok();
    let mut rows = vec![];
    // Worklists show a week ahead; parent contacts are read once for every row.
    let until = (today + chrono::Duration::days(7)).to_string();
    let contacts = if history {
        Some(repo::all_contacts(tx).await?)
    } else {
        None
    };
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
                let name = if m.strength.trim().eq_ignore_ascii_case("N/A")
                    || m.strength.trim().is_empty()
                {
                    m.name.clone()
                } else {
                    format!("{} {}", m.name, m.strength)
                };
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
                            medicine_id: Some(m.id.clone()),
                            source: AlertSource {
                                kind: "batch".into(),
                                id: b.id.clone(),
                            },
                            patient_id: None,
                            due_on: Some(b.expires_on.clone()),
                            bucket: if days < 0 { "expired" } else { "expiring" }.into(),
                            summary: format!(
                                "{}, batch {}: {} left",
                                name, b.batch_no, b.remaining
                            ),
                            updated_at: b.updated_at.clone(),
                            contacts: vec![],
                            name: Some(name.clone()),
                            batch_no: Some(b.batch_no.clone()),
                            remaining: Some(i64::from(b.remaining)),
                            ..AlertRow::blank()
                        })
                    }
                }
                if count <= i64::from(m.low_threshold) {
                    rows.push(AlertRow {
                        medicine_id: Some(m.id.clone()),
                        source: AlertSource {
                            kind: "medicine".into(),
                            id: m.id,
                        },
                        patient_id: None,
                        due_on: None,
                        bucket: "low".into(),
                        summary: format!("{name}: {count} left, low at {}", m.low_threshold),
                        updated_at: m.updated_at,
                        contacts: vec![],
                        name: Some(name.clone()),
                        remaining: Some(count),
                        threshold: Some(i64::from(m.low_threshold)),
                        ..AlertRow::blank()
                    })
                }
            }
            continue;
        }
        for x in repo::due(tx, q, &today.to_string(), Some(&until), None).await? {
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
            let contacts = contacts
                .as_ref()
                .map(|(all, earlier)| contacts_of(&x.id, all, earlier))
                .unwrap_or_default();
            rows.push(AlertRow {
                medicine_id: None,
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
                name: Some(x.name),
                reg_no: Some(x.reg_no),
                label: Some(x.label),
                blood_group: Some(x.blood_group),
                place: Some(x.place),
                photo_id: x.photo_id.filter(|_| identity),
                phone: identity.then_some(x.phone),
                ..AlertRow::blank()
            })
        }
    }
    rows.retain(|x| f.bucket.as_ref().is_none_or(|b| b == &x.bucket));
    Ok(rows)
}
/// Contacts recorded for an item and, for a rescheduled checkup, for each visit it replaced
/// (newest first).
fn contacts_of(
    key: &str,
    all: &[Reminder],
    earlier: &std::collections::HashMap<String, String>,
) -> Vec<Reminder> {
    let mut chain = vec![key];
    while let Some(prev) = earlier.get(*chain.last().unwrap_or(&key)) {
        if chain.contains(&prev.as_str()) {
            break;
        }
        chain.push(prev);
    }
    all.iter()
        .filter(|r| {
            r.transfusion_id
                .as_deref()
                .or(r.consultation_id.as_deref())
                .or(r.lab_order_id.as_deref())
                .is_some_and(|k| chain.contains(&k))
        })
        .cloned()
        .collect()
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
    let r = repo::due(
        tx,
        queue(&src.kind),
        &reg::today().to_string(),
        None,
        Some(&src.id),
    )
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
        if v.source.kind == "transfusion" {
            crate::modules::transfusions::service::moved(
                &mut tx,
                &a.id,
                &v.source.id,
                Some(&old.due_on),
                Some(&v.due_on),
            )
            .await?;
        }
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

/// One readable line for the bell: "Ayesha Bibi (REG-2026-0001), transfusion",
/// "Iron syrup, batch B-12 expires 3 Jan 2027", "Iron syrup: 4 left".
fn preview_title(r: &AlertRow) -> String {
    let name = r.name.clone().unwrap_or_else(|| r.summary.clone());
    match (&r.reg_no, &r.label, &r.batch_no) {
        (Some(reg), Some(label), _) => {
            let mut l = label.clone();
            if label == "Transfusion" {
                l = l.to_lowercase();
            }
            format!("{name} ({reg}), {l}")
        }
        (_, _, Some(batch)) => {
            let when = r.due_on.as_deref().map(text::date).unwrap_or_default();
            if r.bucket == "expired" {
                format!("{name}, batch {batch} expired {when}")
            } else {
                format!("{name}, batch {batch} expires {when}")
            }
        }
        _ => match r.remaining {
            Some(n) => format!("{name}: {n} left"),
            None => name,
        },
    }
}
/// The bell's second line: what is due and when, so staff need not open the list to know.
fn preview_detail(r: &AlertRow, today: chrono::NaiveDate) -> String {
    let due = r.due_on.as_deref().unwrap_or_default();
    let days = due
        .parse::<chrono::NaiveDate>()
        .map(|d| (d - today).num_days())
        .unwrap_or(0);
    if r.patient_id.is_some() {
        let what = r.label.clone().unwrap_or_else(|| "Visit".into());
        return match r.bucket.as_str() {
            "overdue" if days < 0 => {
                format!("{what} overdue {}", text::plural(-days, "day", "days"))
            }
            "overdue" => format!("{what} missed, not booked again"),
            "today" => format!("{what} due today"),
            _ => format!("{what} due {}", text::date(due)),
        };
    }
    match r.bucket.as_str() {
        "expired" => format!("Expired {}", text::date(due)),
        "expiring" if days == 0 => "Expires today".into(),
        "expiring" => match r.remaining {
            Some(n) => format!(
                "Expires in {}, {} left",
                text::plural(days, "day", "days"),
                text::plural(n, "unit", "units")
            ),
            None => format!("Expires {}", text::date(due)),
        },
        "low" => match (r.remaining, r.threshold) {
            (Some(0), _) | (None, _) => "Out of stock".into(),
            (Some(_), Some(t)) => format!("Low stock, low at {t}"),
            (Some(_), None) => "Low stock".into(),
        },
        _ => String::new(),
    }
}
pub async fn summary(s: &App, h: &HeaderMap) -> Result<AlertSummary> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let mut rows = collect(&mut tx, &a, &Filters::default(), false).await?;
    let today = reg::today();
    let mut result = AlertSummary::default();
    let rank = |r: &AlertRow| match r.bucket.as_str() {
        "overdue" | "expired" => 0,
        "today" | "low" => 1,
        _ => 2,
    };
    rows.sort_by_key(|r| (rank(r), r.due_on.clone()));
    for r in rows {
        let severity = match rank(&r) {
            0 => {
                result.critical_count += 1;
                "critical"
            }
            1 => {
                result.warning_count += 1;
                "warning"
            }
            _ => {
                result.upcoming_count += 1;
                "upcoming"
            }
        };
        let queue = match r.source.kind.as_str() {
            "transfusion" => {
                result.transfusions += 1;
                "transfusion"
            }
            "consultation" => {
                result.consultations += 1;
                "consultation"
            }
            "lab_order" => {
                result.lab_tests += 1;
                "lab"
            }
            _ => {
                result.medicine_stock += 1;
                "stock"
            }
        };
        result.total_count += 1;
        if result.preview.len() < 5 {
            result.preview.push(AlertPreview {
                title: preview_title(&r),
                detail: preview_detail(&r, today),
                queue: queue.into(),
                severity: severity.into(),
                target: format!("alerts/{queue}/{}", r.source.id),
            })
        }
    }
    Ok(result)
}
