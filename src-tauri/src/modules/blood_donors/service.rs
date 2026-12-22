use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
pub(crate) use repo::linked_donations;
const MODULE: &str = "blood_donors";
use axum::Json;
use http::{Envelope, Filters};
pub const GROUPS: [&str; 8] = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
/// A donation for a temporarily or permanently deferred donor is refused until staff clear the
/// deferral by hand (owner decision D1: no stored end date).
pub const DONOR_DEFERRED: Error = Error(409, "DONOR_DEFERRED");
fn may_donate(d: &BloodDonor) -> Result<()> {
    if d.status != "eligible" {
        return Err(DONOR_DEFERRED);
    }
    Ok(())
}
pub async fn pool(tx: &mut Tx<'_>) -> Result<Vec<BloodDonor>> {
    repo::rows(tx, None, &reg::today().to_string()).await
}
pub async fn donor(tx: &mut Tx<'_>, key: &str) -> Result<BloodDonor> {
    repo::rows(tx, Some(key), &reg::today().to_string())
        .await?
        .pop()
        .ok_or(MISSING)
}
pub async fn list(s: &App, h: &HeaderMap, f: Filters) -> Result<Json<Envelope<Vec<BloodDonor>>>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    let q = f.q.clone().unwrap_or_default().to_lowercase();
    let mut rows = pool(&mut tx).await?;
    rows.retain(|x| {
        f.area(&x.district_id, &x.tehsil_id, &x.village_id)
            && f.blood_group.as_ref().is_none_or(|g| g == &x.blood_group)
            && f.status.as_ref().is_none_or(|v| v == &x.status)
            && (!f.eligible_today.unwrap_or(false) || x.ready && x.reserved.is_none())
            && (x.name.to_lowercase().contains(&q) || x.phone.contains(&q))
    });
    f.page(MODULE, rows, |x| &x.id)
}
pub async fn one(s: &App, h: &HeaderMap, key: &str) -> Result<BloodDonor> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    donor(&mut tx, key).await
}
fn validate(v: &mut BloodDonorInput) -> Result<()> {
    reg::event_date(&v.dob, "0001-01-01", true)?;
    reg::gender(&mut v.gender)?;
    if let Some(d) = &v.last_donation_date {
        reg::event_date(d, &v.dob, true)?;
    }
    if !GROUPS.contains(&v.blood_group.as_str())
        || v.name.trim().is_empty()
        || v.gender.trim().is_empty()
        || !(7..=15).contains(&reg::digits(&v.phone).len())
        || !matches!(
            v.status.as_str(),
            "eligible" | "temporarily_deferred" | "permanently_deferred"
        )
        || v.status != "eligible" && v.reason.as_ref().is_none_or(|x| x.trim().is_empty())
    {
        return Err(INVALID);
    }
    Ok(())
}
/// Records a donation the donor reports from before registration (or a newer one entered on edit)
/// as donation history, so the next eligible date follows the usual 90-day rule.
async fn prior_donation(tx: &mut Tx<'_>, actor: &str, key: &str, on: &str) -> Result<()> {
    let event = id();
    repo::log(
        tx,
        actor,
        &event,
        &BloodDonationInput {
            donor_id: key.into(),
            donated_on: on.into(),
            facility: None,
            transfusion_id: None,
            notes: Some("Last donation entered with donor details".into()),
        },
    )
    .await?;
    audit::log(
        tx,
        actor,
        MODULE,
        &event,
        "CREATE",
        Some("last donation date"),
    )
    .await
}
pub async fn create(s: &App, h: &HeaderMap, mut v: BloodDonorInput) -> Result<BloodDonor> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    validate(&mut v)?;
    if let Some(original) = audit::original(&mut tx, &a.id, &key, "donor", &v).await? {
        return Ok(original);
    }
    repo::save(&mut tx, &a.id, &key, &v).await?;
    if let Some(on) = &v.last_donation_date {
        prior_donation(&mut tx, &a.id, &key, on).await?;
    }
    let r = donor(&mut tx, &key).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "donor", &v, &r).await?;
    tx.commit().await?;
    Ok(r)
}
fn input(x: &BloodDonor) -> BloodDonorInput {
    BloodDonorInput {
        name: x.name.clone(),
        phone: x.phone.clone(),
        blood_group: x.blood_group.clone(),
        village_id: x.village_id.clone(),
        dob: x.dob.clone(),
        gender: x.gender.clone(),
        status: x.status.clone(),
        reason: x.reason.clone(),
        last_donation_date: x.last_donation_date.clone(),
    }
}
pub async fn edit(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<BloodDonor> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = donor(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    let (mut v, reason): (BloodDonorInput, _) = http::correction(
        &input(&old),
        patch,
        &[
            "name",
            "phone",
            "gender",
            "village_id",
            "blood_group",
            "dob",
            "last_donation_date",
        ],
    )?;
    validate(&mut v)?;
    if old.reserved.is_some() && old.blood_group != v.blood_group
        || repo::events(&mut tx, None)
            .await?
            .iter()
            .any(|e| e.donor_id == key && e.donated_on < v.dob)
    {
        return Err(CONFLICT);
    }
    let newer = match (&v.last_donation_date, &old.last_donation_date) {
        (Some(new), Some(last)) if new < last => return Err(INVALID),
        (Some(new), Some(last)) => (new != last).then_some(new.clone()),
        (Some(new), None) => Some(new.clone()),
        (None, Some(_)) => return Err(INVALID),
        (None, None) => None,
    };
    if newer.is_some() {
        may_donate(&old)?;
    }
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
    repo::save(&mut tx, &a.id, key, &v).await?;
    if let Some(on) = newer {
        prior_donation(&mut tx, &a.id, key, &on).await?;
    }
    let r = donor(&mut tx, key).await?;
    if !r.ready {
        crate::modules::demand::service::release(&mut tx, &a.id, key, false).await?
    }
    let r = donor(&mut tx, key).await?;
    tx.commit().await?;
    Ok(r)
}
pub async fn status(s: &App, h: &HeaderMap, key: &str, d: Deferral) -> Result<BloodDonor> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = donor(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    let mut v = input(&old);
    v.status = d.status;
    v.reason = Some(d.reason.clone());
    validate(&mut v)?;
    audit::change(&mut tx, &a.id, MODULE, key, &d.reason, &old).await?;
    repo::save(&mut tx, &a.id, key, &v).await?;
    if v.status != "eligible" {
        crate::modules::demand::service::release(&mut tx, &a.id, key, false).await?
    }
    let r = donor(&mut tx, key).await?;
    tx.commit().await?;
    Ok(r)
}
pub async fn history(
    s: &App,
    h: &HeaderMap,
    f: Filters,
) -> Result<Json<Envelope<Vec<BloodDonation>>>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    let mut rows = repo::events(&mut tx, None).await?;
    rows.retain(|r| f.donor_id.as_ref().is_none_or(|d| d == &r.donor_id) && f.dated(&r.donated_on));
    f.page("donations_blood", rows, |x| &x.id)
}
pub async fn event(s: &App, h: &HeaderMap, key: &str) -> Result<BloodDonation> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    repo::events(&mut tx, Some(key)).await?.pop().ok_or(MISSING)
}
pub async fn donate(s: &App, h: &HeaderMap, v: BloodDonationInput) -> Result<BloodDonation> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if !audit::replay(&mut tx, &a.id, MODULE, &key, "blood donation", &v).await? {
        let old = donor(&mut tx, &v.donor_id).await?;
        may_donate(&old)?;
        reg::event_date(&v.donated_on, &old.dob, true)?;
        if v.transfusion_id.is_some() {
            rbac::check(&a.grants, "transfusions", false)?
        }
        repo::log(&mut tx, &a.id, &key, &v).await?;
        audit::change(
            &mut tx,
            &a.id,
            MODULE,
            &v.donor_id,
            "donation recorded",
            &old,
        )
        .await?;
        if !donor(&mut tx, &v.donor_id).await?.ready {
            crate::modules::demand::service::release(&mut tx, &a.id, &v.donor_id, false).await?
        }
    }
    let row = repo::events(&mut tx, Some(&key))
        .await?
        .pop()
        .ok_or(MISSING)?;
    tx.commit().await?;
    Ok(row)
}

/// Change donor on a recorded donation (owner rule C4). The old row is soft deleted with the reason
/// and points at its replacement; both donors' last donation dates are recomputed, assignments of a
/// donor who is no longer ready are released, and everything is audited in one transaction.
/// Owner decision D11: default until confirmed. Needs blood_donors full_void (Super Admin holds it).
pub async fn replace(
    s: &App,
    h: &HeaderMap,
    key: &str,
    v: DonationReplace,
) -> Result<BloodDonation> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let new = replace_in(&mut tx, &a, key, &v, Some(h)).await?;
    let row = repo::events(&mut tx, Some(&new))
        .await?
        .pop()
        .ok_or(MISSING)?;
    tx.commit().await?;
    Ok(row)
}
/// The transaction part of [`replace`], also used when a transfusion's actual donor is corrected
/// together with its linked donation. Returns the new donation id.
pub(crate) async fn replace_in(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
    v: &DonationReplace,
    h: Option<&HeaderMap>,
) -> Result<String> {
    rbac::check_void(&a.grants, MODULE)?;
    let old = repo::events(tx, Some(key)).await?.pop().ok_or(MISSING)?;
    if let Some(h) = h {
        http::revision(h, &old.updated_at)?;
    }
    if v.reason.trim().is_empty() || v.donor_id == old.donor_id {
        return Err(INVALID);
    }
    let from = donor(tx, &old.donor_id).await?;
    let to = donor(tx, &v.donor_id).await?;
    reg::event_date(&old.donated_on, &to.dob, true)?;
    if let Some(t) = &old.transfusion_id {
        rbac::check(&a.grants, "transfusions", false)?;
        // A donation linked to a transfusion follows that transfusion's actual donor.
        if !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM transfusions WHERE id=? AND actual_donor_id=? AND deleted_at IS NULL)")
            .bind(t).bind(&v.donor_id).fetch_one(&mut **tx).await?
        {
            return Err(INVALID);
        }
    }
    let new = id();
    repo::replace(tx, &a.id, &old, &new, v).await?;
    let reason = format!("Donation moved to {}: {}", to.name, v.reason.trim());
    audit::change(tx, &a.id, MODULE, &old.id, &reason, &old).await?;
    audit::log(
        tx,
        &a.id,
        MODULE,
        &new,
        "CREATE",
        Some(&format!(
            "Donation moved from {}: {}",
            from.name,
            v.reason.trim()
        )),
    )
    .await?;
    audit::change(tx, &a.id, MODULE, &from.id, &reason, &from).await?;
    // Owner decision D2 (default until confirmed): a deferred donor may be recorded as the person
    // who actually gave; the audit note says so.
    let note = if to.status == "eligible" {
        reason.clone()
    } else {
        format!(
            "{reason} (donor is {})",
            to.eligibility_note
                .clone()
                .unwrap_or_default()
                .to_lowercase()
        )
    };
    audit::change(tx, &a.id, MODULE, &to.id, &note, &to).await?;
    for d in [&from.id, &to.id] {
        if !donor(tx, d).await?.ready {
            crate::modules::demand::service::release(tx, &a.id, d, false).await?
        }
    }
    Ok(new)
}

/// Archives (soft deletes) a blood donor. Needs full_void on blood_donors. Any open assignment
/// to this donor is released back to pending.
pub async fn archive(s: &App, h: &HeaderMap, key: &str, reason: &str) -> Result<audit::Archived> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    rbac::check_void(&a.grants, MODULE)?;
    let old = donor(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    if reason.trim().is_empty() {
        return Err(INVALID);
    }
    crate::modules::demand::service::release(&mut tx, &a.id, key, false).await?;
    let stamp = now();
    repo::archive(&mut tx, key, &a.id, reason.trim(), &stamp).await?;
    audit::archival(&mut tx, &a.id, MODULE, key, false, reason, &old).await?;
    tx.commit().await?;
    Ok(audit::Archived {
        id: key.into(),
        kind: "blood_donor".into(),
        deleted_at: stamp,
    })
}
/// Restores an archived blood donor. Super Admin only.
pub async fn restore(s: &App, h: &HeaderMap, key: &str, reason: &str) -> Result<BloodDonor> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    a.require_admin()?;
    let old = repo::archived(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    audit::archival(&mut tx, &a.id, MODULE, key, true, reason, &old).await?;
    repo::restore(&mut tx, key).await?;
    let r = donor(&mut tx, key).await?;
    tx.commit().await?;
    Ok(r)
}
pub async fn deleted(tx: &mut Tx<'_>) -> Result<Vec<audit::DeletedRecord>> {
    repo::deleted(tx).await
}
