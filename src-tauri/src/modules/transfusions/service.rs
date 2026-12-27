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
    transfusions_latest(tx, a, patient, key, -1).await
}
/// The newest `limit` rows of [`transfusions`] read in SQL (the profile summary); negative reads all.
pub async fn transfusions_latest(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    patient: Option<&str>,
    key: Option<&str>,
    limit: i64,
) -> Result<Vec<Transfusion>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::transfusions_latest(tx, key, patient, limit).await?;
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
    let donors = rows
        .iter()
        .filter_map(|r| r.actual_donor_id.as_deref())
        .collect::<Vec<_>>();
    let deferred = if visible && !donors.is_empty() {
        repo::deferred_donors(tx, &donors).await?
    } else {
        Vec::new()
    };
    for r in &mut rows {
        r.actual_donor_deferred = r
            .actual_donor_id
            .as_ref()
            .is_some_and(|d| deferred.contains(d));
        r.donation_mismatch = links
            .iter()
            .any(|(id, donor)| id == &r.id && Some(donor) != r.actual_donor_id.as_ref());
        r.media_ids = media.remove(&r.id).unwrap_or_default();
        if !visible {
            r.actual_donor_id = None;
            r.assigned_donor_id = None;
            r.donor_arrived_at = None;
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
        if old.and_then(|r| r.actual_donor_id.as_ref()) != Some(donor) {
            let d = crate::modules::blood_donors::service::donor(tx, donor).await?;
            if d.status != "eligible" {
                // Owner decision D2: default until confirmed. A deferred donor recorded as the
                // actual donor is allowed with a warning on screen and this audit note.
                audit::log(
                    tx,
                    &a.id,
                    MODULE,
                    key,
                    "UPDATE",
                    Some(&format!(
                        "Actual donor recorded while {}",
                        d.eligibility_note
                            .as_deref()
                            .unwrap_or("deferred")
                            .to_lowercase()
                    )),
                )
                .await?;
            }
            if !d.ready {
                crate::modules::demand::service::release(tx, &a.id, donor, false).await?;
            }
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
            .find(|r| r.performed_on.is_none() && r.cancelled_at.is_none())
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
        || old.cancelled_at.is_some()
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
/// The one rule for a booking whose due date changed, used by every reschedule path (the booking
/// form, Follow up, the Call sheet and Close the day). Arrival, start and donor times are cleared
/// only when the booking now falls after today: the child went home and comes back another day.
/// Moving it to today (or tidying an earlier date) keeps the times a child here today already has.
pub async fn moved(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    old_due: Option<&str>,
    new_due: Option<&str>,
) -> Result<()> {
    if old_due == new_due {
        return Ok(());
    }
    // A donor committed for the old day stays committed (the clinic owner's choice): the history
    // says so, and the screen that moved it tells staff to check the donor can come.
    if let (Some(was), true) = (old_due, repo::donor_committed(tx, key).await?) {
        let note = format!(
            "Donor stayed committed: the commitment was for {}",
            text::date(was)
        );
        audit::log(tx, actor, MODULE, key, "STATUS_CHANGE", Some(&note)).await?;
    }
    if !clears_times(new_due, reg::today()) {
        return Ok(());
    }
    if repo::clear_times(tx, key).await? {
        audit::log(
            tx,
            actor,
            MODULE,
            key,
            "STATUS_CHANGE",
            Some("Arrival times cleared: the booking moved to a later day"),
        )
        .await?;
    }
    Ok(())
}
/// True when a booking now due on `due` can no longer use times recorded up to `today`.
pub fn clears_times(due: Option<&str>, today: chrono::NaiveDate) -> bool {
    due.and_then(|d| d.parse::<chrono::NaiveDate>().ok())
        .is_some_and(|d| d > today)
}
pub async fn patch_transfusion(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<Transfusion> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let mut patch = patch;
    // Optional: move the linked blood donation to the corrected actual donor in the same call.
    let carry = match patch
        .as_object_mut()
        .and_then(|o| o.remove("carry_donation"))
    {
        None => false,
        Some(serde_json::Value::Bool(b)) => b,
        Some(_) => return Err(INVALID),
    };
    if patch.get("actual_donor_id").is_some() {
        rbac::check(&a.grants, "blood_donors", false)?;
    }
    let old = repo::transfusions(&mut tx, Some(key), None)
        .await?
        .pop()
        .ok_or(MISSING)?;
    http::revision(h, &old.updated_at)?;
    if old.cancelled_at.is_some() {
        return Err(CONFLICT);
    }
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
    moved(
        &mut tx,
        &a.id,
        key,
        old.due_on.as_deref(),
        v.due_on.as_deref(),
    )
    .await?;
    let mut row = get_transfusion(&mut tx, &a, key).await?;
    if carry {
        let actual = row.actual_donor_id.clone().ok_or(INVALID)?;
        let linked = sqlx::query_scalar::<_, String>("SELECT id FROM blood_donations WHERE transfusion_id=? AND donor_id<>? AND deleted_at IS NULL")
            .bind(key).bind(&actual).fetch_all(&mut *tx).await?;
        for donation in linked {
            crate::modules::blood_donors::service::replace_in(
                &mut tx,
                &a,
                &donation,
                &crate::modules::blood_donors::models::DonationReplace {
                    donor_id: actual.clone(),
                    reason: reason.clone(),
                },
                None,
            )
            .await?;
        }
        row = get_transfusion(&mut tx, &a, key).await?;
    }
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
/// Owner decision D3: default until confirmed. Cancellation reasons offered to staff, as
/// (code, label, note required).
pub const CANCEL_REASONS: [(&str, &str, bool); 4] = [
    (
        "transfused_elsewhere",
        "Transfused at another centre, no record here",
        false,
    ),
    ("booked_by_mistake", "Booked by mistake", false),
    ("child_stopped", "Child moved, stopped or died", false),
    ("other", "Other (write the reason)", true),
];
pub fn cancel_reasons() -> Vec<CancelReason> {
    CANCEL_REASONS
        .iter()
        .map(|(code, label, note)| CancelReason {
            code: (*code).into(),
            label: (*label).into(),
            note_required: *note,
        })
        .collect()
}
/// Cancels an open booking with a reason from [`CANCEL_REASONS`] (owner rule C2). A committed or
/// arranged donor is released through the demand service; the booking stays in the child's
/// history as cancelled. Revision-checked and audited in one transaction.
pub async fn cancel(s: &App, h: &HeaderMap, key: &str, v: CancelBooking) -> Result<Transfusion> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = repo::transfusions(&mut tx, Some(key), None)
        .await?
        .pop()
        .ok_or(MISSING)?;
    http::revision(h, &old.updated_at)?;
    let (_, label, required) = CANCEL_REASONS
        .iter()
        .find(|(code, ..)| *code == v.reason)
        .ok_or(INVALID)?;
    let note = v.note.as_deref().map(str::trim).filter(|n| !n.is_empty());
    if *required && note.is_none() || note.is_some_and(|n| n.chars().count() > 500) {
        return Err(INVALID);
    }
    if old.performed_on.is_some() || old.cancelled_at.is_some() {
        return Err(CONFLICT);
    }
    let reason = match (v.reason.as_str(), note) {
        ("other", Some(n)) => n.to_string(),
        (_, Some(n)) => format!("{label}: {n}"),
        (_, None) => label.to_string(),
    };
    crate::modules::demand::service::release(&mut tx, &a.id, &old.patient_id, true).await?;
    let current = repo::transfusions(&mut tx, Some(key), None)
        .await?
        .pop()
        .ok_or(MISSING)?;
    repo::cancel(&mut tx, key, &a.id, &current.updated_at, &reason).await?;
    audit::status(
        &mut tx,
        &a.id,
        MODULE,
        key,
        &format!("Booking cancelled: {reason}"),
        &old,
    )
    .await?;
    let row = get_transfusion(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
/// The child's one open booking (not performed, not cancelled), so Record visit can link to it by
/// default (owner rule C1). Linking stays explicit on the wire through `/complete`.
pub async fn open_booking(s: &App, h: &HeaderMap, patient: &str) -> Result<Option<Transfusion>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    reg::patient(&mut tx, patient).await?;
    Ok(transfusions(&mut tx, &a, Some(patient), None)
        .await?
        .into_iter()
        .find(|r| r.performed_on.is_none() && r.cancelled_at.is_none()))
}
/// Which clinic-day time a [`stage`] call sets or clears.
#[derive(Clone, Copy, PartialEq)]
pub enum Step {
    /// The child came in: `arrived_at`.
    Arrive,
    /// The transfusion began in the chair: `started_at`, after an arrival.
    Start,
    /// The committed donor came in: `donor_arrived_at`, for a booking holding a donor.
    Donor,
}
/// Sets (or, with `undo` and a reason, clears) one clinic-day time on an open booking.
/// Revision-checked and audited in one transaction. The times belong to the clinic day they were
/// written on: one from an earlier day no longer counts, so the child can be marked arrived again
/// (which clears that day's start and donor arrival too). Refused on a cancelled or completed
/// booking, an arrival on a booking due on a later day, a start without an arrival today, an undo
/// of an arrival after the start, and a donor arrival on a booking with no committed donor.
/// A donor arrival needs edit on demand and view on blood donors, the others edit on transfusions.
pub async fn stage(s: &App, h: &HeaderMap, key: &str, step: Step, v: Stage) -> Result<Transfusion> {
    let owner = if step == Step::Donor {
        "demand"
    } else {
        MODULE
    };
    let (mut tx, a) = auth::access(s, h, owner, true).await?;
    if step == Step::Donor {
        rbac::check(&a.grants, MODULE, false)?;
        rbac::check(&a.grants, "blood_donors", false)?;
    }
    let old = repo::transfusions(&mut tx, Some(key), None)
        .await?
        .pop()
        .ok_or(MISSING)?;
    http::revision(h, &old.updated_at)?;
    let undo = v.undo.unwrap_or(false);
    let reason = v.reason.as_deref().map(str::trim).filter(|r| !r.is_empty());
    if undo && reason.is_none() || reason.is_some_and(|r| r.chars().count() > 500) {
        return Err(INVALID);
    }
    if old.performed_on.is_some() || old.cancelled_at.is_some() {
        return Err(CONFLICT);
    }
    let today = reg::today();
    let live = |t: &Option<String>| {
        t.as_deref()
            .is_some_and(|t| reg::clinic_day(t).is_some_and(|d| d >= today))
    };
    // What still counts today; a time from an earlier clinic day reads as not set.
    let was = repo::Times {
        arrived_at: old.arrived_at.clone().filter(|_| live(&old.arrived_at)),
        started_at: old.started_at.clone().filter(|_| live(&old.started_at)),
        donor_arrived_at: old
            .donor_arrived_at
            .clone()
            .filter(|_| live(&old.donor_arrived_at)),
    };
    let stale = old.arrived_at.is_some() && was.arrived_at.is_none()
        || old.started_at.is_some() && was.started_at.is_none()
        || old.donor_arrived_at.is_some() && was.donor_arrived_at.is_none();
    let (current, label) = match step {
        Step::Arrive => (&was.arrived_at, "Arrived"),
        Step::Start => (&was.started_at, "Started in the chair"),
        Step::Donor => (&was.donor_arrived_at, "Donor arrived"),
    };
    let later = old
        .due_on
        .as_deref()
        .and_then(|d| d.parse::<chrono::NaiveDate>().ok())
        .is_some_and(|d| d > today);
    let allowed = match (step, undo) {
        (_, false) if current.is_some() => false,
        (_, true) if current.is_none() => false,
        (Step::Arrive, false) => !later,
        (Step::Arrive, true) => was.started_at.is_none(),
        (Step::Start, false) => was.arrived_at.is_some(),
        // The donor comes on the booked day, the same as the child (review loop 2 #2).
        (Step::Donor, false) => {
            !later && old.arrangement_status != "pending" && old.assigned_donor_id.is_some()
        }
        _ => true,
    };
    if !allowed {
        return Err(CONFLICT);
    }
    // Times from an earlier day are dropped with this step.
    let mut next = was.clone();
    let value = (!undo).then(now);
    match step {
        Step::Arrive => next.arrived_at = value,
        Step::Start => next.started_at = value,
        Step::Donor => next.donor_arrived_at = value,
    }
    repo::stage(&mut tx, key, &next, &old.updated_at).await?;
    let mut note = match (undo, reason) {
        (true, Some(r)) => format!("{label} undone: {r}"),
        (false, Some(r)) => format!("{label}: {r}"),
        _ => label.to_string(),
    };
    if stale {
        note.push_str(" (times from an earlier day cleared)");
    }
    audit::status(&mut tx, &a.id, MODULE, key, &note, &old).await?;
    let row = get_transfusion(&mut tx, &a, key).await?;
    tx.commit().await?;
    Ok(row)
}
