use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "consultations";
pub async fn doctor_consultations(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    patient: Option<&str>,
    key: Option<&str>,
) -> Result<Vec<Consultation>> {
    doctor_consultations_latest(tx, a, patient, key, -1).await
}
/// The newest `limit` rows of [`doctor_consultations`] read in SQL (the profile summary); negative reads all.
pub async fn doctor_consultations_latest(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    patient: Option<&str>,
    key: Option<&str>,
    limit: i64,
) -> Result<Vec<Consultation>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::doctor_consultations_latest(tx, key, patient, limit).await?;
    hydrate(tx, a, rows).await
}
pub async fn clinical_page(
    s: &App,
    h: &HeaderMap,
    q: http::ClinicalFilter,
) -> Result<axum::Json<http::Envelope<Vec<Consultation>>>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let seek = q.seek(s, &a, MODULE)?;
    let rows = repo::clinical_page(&mut tx, &q, &seek).await?;
    let mut out = seek.finish(rows, |r| {
        vec![
            r.completed_on
                .clone()
                .unwrap_or_else(|| r.scheduled_on.clone()),
            r.created_at.clone(),
            r.id.clone(),
        ]
    })?;
    out.data = hydrate(&mut tx, &a, std::mem::take(&mut out.data)).await?;
    Ok(out)
}
async fn hydrate(
    tx: &mut Tx<'_>,
    _a: &auth::Actor,
    mut rows: Vec<Consultation>,
) -> Result<Vec<Consultation>> {
    let ids = rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>();
    let mut media = reg::media_by_record(tx, MODULE, &ids).await?;
    for r in &mut rows {
        r.media_ids = media.remove(&r.id).unwrap_or_default();
    }
    Ok(rows)
}
pub async fn get_doctor_consultation(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
) -> Result<Consultation> {
    doctor_consultations(tx, a, None, Some(key))
        .await?
        .pop()
        .ok_or(MISSING)
}
pub async fn create_doctor_consultation(
    s: &App,
    h: &HeaderMap,
    v: ConsultationInput,
) -> Result<Consultation> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if !audit::replay(&mut tx, &a.id, MODULE, &key, "doctor_consultations", &v).await? {
        if !repo::doctor_consultations(&mut tx, Some(&key), None)
            .await?
            .is_empty()
        {
            return Err(CONFLICT);
        }
        insert_doctor_consultation(&mut tx, &a, &key, &v).await?;
    }
    let row = get_doctor_consultation(&mut tx, &a, &key).await?;
    tx.commit().await?;
    Ok(row)
}

async fn insert_doctor_consultation(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &ConsultationInput,
) -> Result<()> {
    if !matches!(v.status.as_str(), "scheduled" | "completed") {
        return Err(INVALID);
    }
    save(tx, a, key, v, None, None, false).await
}
async fn save(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &ConsultationInput,
    previous: Option<&str>,
    replacement: Option<String>,
    correction: bool,
) -> Result<()> {
    let p = reg::patient(tx, &v.patient_id).await?;
    if [&v.doctor, &v.facility, &v.purpose]
        .iter()
        .any(|x| x.trim().is_empty())
    {
        return Err(INVALID);
    }
    reg::event_date(&v.scheduled_on, &p.dob, v.status == "missed")?;
    let mut next = replacement;
    if v.status == "completed" {
        let on = v.completed_on.as_ref().ok_or(INVALID)?;
        reg::event_date(on, &p.dob, true)?;
        if v.weight_kg.is_some_and(|n| n <= 0.) || v.height_cm.is_some_and(|n| n <= 0.) {
            return Err(INVALID);
        }
        if let Some(f) = &v.follow_up_on {
            if f <= on {
                return Err(INVALID);
            }
            if !correction {
                next = Some(f.clone())
            }
        }
    } else if v.completed_on.is_some()
        || v.weight_kg.is_some()
        || v.height_cm.is_some()
        || v.follow_up_on.is_some()
        || v.instructions.is_some()
        || v.treatment.is_some()
        || !v.media_ids.is_empty()
    {
        return Err(INVALID);
    }
    repo::save_doctor_consultation(tx, key, &a.id, v, previous).await?;
    if let Some(day) = v.completed_on.as_deref().filter(|_| !correction) {
        for prior in repo::supersede(tx, v, day).await? {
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
    reg::clinical_link(tx, MODULE, key, a, &v.media_ids).await?;
    if let Some(day) = next {
        reg::event_date(&day, &p.dob, false)?;
        let plan = ConsultationInput {
            patient_id: p.id,
            scheduled_on: day,
            status: "scheduled".into(),
            doctor: v.doctor.clone(),
            facility: v.facility.clone(),
            purpose: if v.status == "completed" {
                "Follow-up".into()
            } else {
                v.purpose.clone()
            },
            ..Default::default()
        };
        let new = id();
        repo::save_doctor_consultation(tx, &new, &a.id, &plan, Some(key)).await?;
        audit::log(tx, &a.id, MODULE, &new, "CREATE", Some("linked visit")).await?;
    }
    Ok(())
}
pub async fn status(s: &App, h: &HeaderMap, key: &str, v: VisitStatus) -> Result<Consultation> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_doctor_consultation(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    if !(old.status == "scheduled"
        && matches!(v.status.as_str(), "missed" | "completed" | "rescheduled")
        || old.status == "missed" && v.status == "rescheduled")
    {
        return Err(CONFLICT);
    }
    if (v.status == "rescheduled") != v.scheduled_on.is_some()
        || v.scheduled_on.as_ref() == Some(&old.scheduled_on)
    {
        return Err(INVALID);
    }
    audit::change(&mut tx, &a.id, MODULE, key, &v.reason, &old).await?;
    let input = ConsultationInput {
        patient_id: old.patient_id,
        scheduled_on: old.scheduled_on,
        status: v.status,
        doctor: old.doctor,
        facility: old.facility,
        purpose: old.purpose,
        completed_on: v.completed_on,
        weight_kg: v.weight_kg,
        height_cm: v.height_cm,
        treatment: v.treatment,
        instructions: v.instructions,
        follow_up_on: v.follow_up_on,
        media_ids: v.media_ids,
    };
    save(
        &mut tx,
        &a,
        key,
        &input,
        old.previous_id.as_deref(),
        v.scheduled_on,
        false,
    )
    .await?;
    let row = get_doctor_consultation(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn growth(s: &App, h: &HeaderMap, key: &str) -> Result<Vec<Growth>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    Ok(repo::doctor_consultations(&mut tx, None, Some(key))
        .await?
        .into_iter()
        .rev()
        .filter(|x| x.height_cm.is_some() || x.weight_kg.is_some())
        .filter_map(|x| {
            Some(Growth {
                date: x.completed_on?,
                weight_kg: x.weight_kg,
                height_cm: x.height_cm,
            })
        })
        .collect())
}
pub async fn patch_doctor_consultation(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<Consultation> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_doctor_consultation(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    let (v, reason): (ConsultationInput, String) = http::correction(
        &old,
        patch,
        &[
            "doctor",
            "facility",
            "purpose",
            "weight_kg",
            "height_cm",
            "instructions",
            "treatment",
            "media_ids",
        ],
    )?;
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
    save(&mut tx, &a, key, &v, old.previous_id.as_deref(), None, true).await?;
    let row = get_doctor_consultation(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn replace(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    day: String,
) -> Result<Consultation> {
    let old = get_doctor_consultation(tx, a, key).await?;
    if !matches!(old.status.as_str(), "scheduled" | "missed") {
        return Err(CONFLICT);
    }
    let v = ConsultationInput {
        patient_id: old.patient_id,
        scheduled_on: old.scheduled_on,
        doctor: old.doctor,
        facility: old.facility,
        purpose: old.purpose,
        status: "rescheduled".into(),
        ..Default::default()
    };
    save(tx, a, key, &v, old.previous_id.as_deref(), Some(day), false).await?;
    get_doctor_consultation(tx, a, key).await
}
