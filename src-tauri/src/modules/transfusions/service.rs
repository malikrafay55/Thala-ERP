use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "transfusions";
pub async fn transfusions(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    patient: Option<&str>,
    key: Option<&str>,
) -> Result<Vec<Transfusion>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::transfusions(tx, key, patient).await?;
    hydrate(tx, a, rows).await
}
pub async fn clinical_page(
    s: &App,
    h: &HeaderMap,
    q: http::ClinicalFilter,
) -> Result<axum::Json<http::Envelope<Vec<Transfusion>>>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let seek = q.seek(s, &a, MODULE)?;
    let rows = repo::clinical_page(&mut tx, &q, &seek).await?;
    let mut out = seek.finish(rows, |r| {
        vec![
            r.performed_on
                .clone()
                .or_else(|| r.due_on.clone())
                .unwrap_or_default(),
            r.created_at.clone(),
            r.id.clone(),
        ]
    })?;
    out.data = hydrate(&mut tx, &a, std::mem::take(&mut out.data)).await?;
    Ok(out)
}
async fn hydrate(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    mut rows: Vec<Transfusion>,
) -> Result<Vec<Transfusion>> {
    let ids = rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>();
    let mut media = reg::media_by_record(tx, MODULE, &ids).await?;
    let visible = rbac::check(&a.grants, "blood_donors", false).is_ok();
    let links = if visible && !ids.is_empty() {
        crate::modules::blood_donors::service::linked_donations(tx, &ids).await?
    } else {
        Vec::new()
    };
    for r in &mut rows {
        r.donation_mismatch = links
            .iter()
            .any(|(id, donor)| id == &r.id && Some(donor) != r.actual_donor_id.as_ref());
        r.media_ids = media.remove(&r.id).unwrap_or_default();
        if !visible {
            r.actual_donor_id = None;
            r.assigned_donor_id = None;
        }
    }
    Ok(rows)
}
pub async fn get_transfusion(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<Transfusion> {
    transfusions(tx, a, None, Some(key))
        .await?
        .pop()
        .ok_or(MISSING)
}
pub async fn create_transfusion(
    s: &App,
    h: &HeaderMap,
    v: TransfusionInput,
) -> Result<Transfusion> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if !audit::replay(&mut tx, &a.id, MODULE, &key, "transfusions", &v).await? {
        if !repo::transfusions(&mut tx, Some(&key), None)
            .await?
            .is_empty()
        {
            return Err(CONFLICT);
        }
        insert_transfusion(&mut tx, &a, &key, &v).await?;
    }
    let row = get_transfusion(&mut tx, &a, &key).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn suggestion(s: &App, h: &HeaderMap, patient: &str, on: &str) -> Result<Suggestion> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    let p = reg::patient(&mut tx, patient).await?;
    let d = reg::event_date(on, &p.dob, true)?;
    let prev = repo::transfusions(&mut tx, None, Some(patient))
        .await?
        .into_iter()
        .filter_map(|r| r.performed_on)
        .find(|v| v.as_str() < on);
    let interval_days = prev
        .map(|v| reg::event_date(&v, &p.dob, true).map(|last| (d - last).num_days() as i32))
        .transpose()?;
    Ok(Suggestion {
        interval_days,
        next_due_on: interval_days
            .map(|days| (d + chrono::Duration::days(days.into())).to_string()),
    })
}
async fn insert_transfusion(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &TransfusionInput,
) -> Result<()> {
    save(tx, a, key, v, None).await
}
async fn save(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &TransfusionInput,
    old: Option<&Transfusion>,
) -> Result<()> {
    let p = reg::patient(tx, &v.patient_id).await?;
    if let Some(on) = &v.due_on {
        reg::event_date(on, &p.dob, false)?;
    }
    if let Some(on) = &v.performed_on {
        reg::event_date(on, &p.dob, true)?;
        let group = v.transfused_group.as_deref().ok_or(INVALID)?;
        if !matches!(
            group,
            "A+" | "A-" | "B+" | "B-" | "AB+" | "AB-" | "O+" | "O-"
        ) || v.facility.as_ref().is_none_or(|x| x.trim().is_empty())
            || v.pre_hb.is_none_or(|n| n <= 0.)
            || v.quantity.is_none_or(|n| n <= 0.)
            || !matches!(v.unit.as_deref(), Some("ml" | "units"))
            || !matches!(v.reaction.as_deref(), Some("none" | "mild" | "severe"))
        {
            return Err(INVALID);
        }
        if group != p.blood_group
            && v.mismatch_reason
                .as_ref()
                .is_none_or(|x| x.trim().is_empty())
        {
            return Err(Error(409, "MISMATCH_WARNING"));
        }
        if let Some(d) = &v.actual_donor_id {
            rbac::check(&a.grants, "blood_donors", false)?;
            if !repo::donor(tx, d).await? {
                return Err(INVALID);
            }
        }
        if let Some(next) = &v.next_due_on {
            reg::event_date(next, &p.dob, false)?;
            if next <= on {
                return Err(INVALID);
            }
        }
    } else if v.due_on.is_none()
        || v.quantity.is_some()
        || v.actual_donor_id.is_some()
        || v.transfused_group.is_some()
        || v.pre_hb.is_some()
        || v.next_due_on.is_some()
        || v.unit.is_some()
        || v.reaction.is_some()
        || v.reaction_notes.is_some()
        || v.mismatch_reason.is_some()
    {
        return Err(INVALID);
    }
    repo::save_transfusion(
        tx,
        key,
        &a.id,
        v,
        old.map_or("pending", |x| &x.arrangement_status),
        old.and_then(|x| x.assigned_donor_id.as_deref()),
    )
    .await?;
    if v.performed_on.is_some() && v.due_on.is_some() && old.is_none() {
        for prior in repo::supersede(tx, &v.patient_id, v.due_on.as_deref()).await? {
            audit::log(
                tx,
                &a.id,
                MODULE,
                &prior,
                "STATUS_CHANGE",
                Some("Superseded by completion"),
            )
            .await?;
        }
    }
    if let Some(donor) = &v.actual_donor_id {
        if old.and_then(|r| r.actual_donor_id.as_ref()) != Some(donor)
            && !crate::modules::blood_donors::service::donor(tx, donor)
                .await?
                .ready
        {
            crate::modules::demand::service::release(tx, &a.id, donor, false).await?;
        }
    }
    reg::clinical_link(tx, MODULE, key, a, &v.media_ids).await?;
    if let Some(next) = &v.next_due_on {
        if old.is_some_and(|x| x.performed_on.is_some()) {
            return Ok(());
        }
        // Imported history may already have its next appointment, including an assignment.
        if let Some(open) = repo::transfusions(tx, None, Some(&v.patient_id))
            .await?
            .iter()
            .find(|r| r.performed_on.is_none())
        {
            if open.due_on.as_ref() == Some(next) {
                return Ok(());
            }
            return Err(Error(409, "OPEN_TRANSFUSION_CONFLICT"));
        }
        let new = id();
        let plan = TransfusionInput {
            patient_id: p.id,
            due_on: Some(next.clone()),
            ..Default::default()
        };
        repo::save_transfusion(tx, &new, &a.id, &plan, "pending", None).await?;
        audit::log(tx, &a.id, MODULE, &new, "CREATE", Some("next due")).await?;
    }
    Ok(())
}
pub async fn complete(
    s: &App,
    h: &HeaderMap,
    key: &str,
    mut v: TransfusionInput,
) -> Result<Transfusion> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = repo::transfusions(&mut tx, Some(key), None)
        .await?
        .pop()
        .ok_or(MISSING)?;
    http::revision(h, &old.updated_at)?;
    if old.performed_on.is_some()
        || v.performed_on.is_none()
        || !v.patient_id.is_empty() && old.patient_id != v.patient_id
    {
        return Err(CONFLICT);
    }
    v.patient_id = old.patient_id.clone();
    v.due_on = old.due_on.clone();
    save(&mut tx, &a, key, &v, Some(&old)).await?;
    audit::change(&mut tx, &a.id, MODULE, key, "completed", &old).await?;
    let row = get_transfusion(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn patch_transfusion(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<Transfusion> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    if patch.get("actual_donor_id").is_some() {
        rbac::check(&a.grants, "blood_donors", false)?;
    }
    let old = repo::transfusions(&mut tx, Some(key), None)
        .await?
        .pop()
        .ok_or(MISSING)?;
    http::revision(h, &old.updated_at)?;
    let (v, reason): (TransfusionInput, String) = http::correction(
        &old,
        patch,
        &[
            "due_on",
            "facility",
            "pre_hb",
            "transfused_group",
            "quantity",
            "unit",
            "actual_donor_id",
            "reaction",
            "reaction_notes",
            "mismatch_reason",
            "media_ids",
        ],
    )?;
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
    if old.performed_on.is_some() && v.due_on != old.due_on {
        return Err(CONFLICT);
    }
    save(&mut tx, &a, key, &v, Some(&old)).await?;
    let row = get_transfusion(&mut tx, &a, key).await?;
    if row.donation_mismatch && old.actual_donor_id != row.actual_donor_id {
        audit::log(
            &mut tx,
            &a.id,
            MODULE,
            key,
            "STATUS_CHANGE",
            Some("Linked donation requires separate correction"),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(row)
}
