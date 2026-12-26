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
/// A donation within 90 days of another live donation of the same donor (or of a transfusion
/// the donor gave for with no donation linked). Owner decision 2026-12-24: refused, except an old
/// donation (dated before today) entered with `historical` and a reason, which is audited.
pub const DONOR_COOLDOWN: Error = Error(409, "DONOR_COOLDOWN");
/// The donor already has a live donation on that day (a new entry, or a donation moved to them).
pub const DONATION_SAME_DAY: Error = Error(409, "DONATION_SAME_DAY");
/// The donor is younger than 18 or older than 60 at registration or on the donation day.
pub const DONOR_AGE: Error = Error(422, "DONOR_AGE");
/// Owner decision 2026-12-24: blood donors are 18 to 60 years old (whole years, both included).
pub const DONOR_AGES: std::ops::RangeInclusive<i32> = 18..=60;
/// Whole years between `dob` and `on` must be within [`DONOR_AGES`].
pub fn donor_age(dob: &str, on: &str) -> Result<()> {
    if !DONOR_AGES.contains(&years_on(dob, on)?) {
        return Err(DONOR_AGE);
    }
    Ok(())
}
/// Full years of age on `on` for someone born on `dob`.
fn years_on(dob: &str, on: &str) -> Result<i32> {
    use chrono::Datelike;
    let (dob, on) = (reg::date(dob)?, reg::date(on)?);
    Ok(on.year() - dob.year() - i32::from((on.month(), on.day()) < (dob.month(), dob.day())))
}
/// For corrections of a donation already recorded (who really gave, or the donor's real date of
/// birth): the age is not refused, since the record must say what happened. Returns the audit
/// note when the donor was outside 18 to 60 on that day. New donations still use [`donor_age`].
/// Owner default until confirmed (0.1.10).
fn age_note(dob: &str, on: &str) -> Result<Option<String>> {
    let years = years_on(dob, on)?;
    Ok((!DONOR_AGES.contains(&years)).then(|| {
        format!(
            "donor was {years} on {}, outside {} to {}",
            crate::core::text::date(on),
            DONOR_AGES.start(),
            DONOR_AGES.end()
        )
    }))
}
/// Same-day and 90-day checks for a donation of `donor` on `on`. Returns the audit note when an
/// old donation is accepted within 90 days of another with the staff member's reason.
async fn spacing(
    tx: &mut Tx<'_>,
    donor: &str,
    on: &str,
    skip: Option<&str>,
    transfusion: Option<&str>,
    historical: Option<&str>,
) -> Result<Option<String>> {
    let (same, near) = repo::spacing(tx, donor, on, skip, transfusion).await?;
    if same {
        return Err(DONATION_SAME_DAY);
    }
    let Some(near) = near else { return Ok(None) };
    match historical {
        Some(reason) if on < reg::today().to_string().as_str() => Ok(Some(format!(
            "Old donation entered within 90 days of the donation on {}: {reason}",
            crate::core::text::date(&near)
        ))),
        _ => Err(DONOR_COOLDOWN),
    }
}
/// The reason given with an old donation, when `historical` is set.
fn historical(v: &BloodDonationInput) -> Result<Option<&str>> {
    let reason = v.reason.as_deref().map(str::trim).filter(|r| !r.is_empty());
    match (v.historical.unwrap_or(false), reason) {
        (false, _) => Ok(None),
        (true, Some(r)) if r.chars().count() <= 500 => Ok(Some(r)),
        _ => Err(INVALID),
    }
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
/// Longest search text for the donor and donation pickers, in characters.
pub const QUERY_MAX: usize = 100;
/// Seek cursor over (created_at, id) bound to every other filter.
fn seek(s: &App, a: &auth::Actor, scope: &str, f: &Filters, arity: usize) -> Result<http::Seek> {
    let mut filters = f.clone();
    let cursor = filters.cursor.take();
    let limit = filters.limit.take();
    http::Seek::new(s, a, scope, &filters, cursor.as_deref(), limit, arity)
}
/// GET /blood-donors: filtered, searched (`q`: name or phone) and paged in SQL, newest first.
/// `limit` (1-100, default 25) and `q` serve the donor pickers.
pub async fn list(s: &App, h: &HeaderMap, f: Filters) -> Result<Json<Envelope<Vec<BloodDonor>>>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let q = f.q.as_deref().unwrap_or("").trim().to_lowercase();
    if q.chars().count() > QUERY_MAX {
        return Err(INVALID);
    }
    let seek = seek(s, &a, MODULE, &f, 2)?;
    let rows = repo::find(
        &mut tx,
        &repo::DonorQuery {
            key: None,
            q,
            blood_group: f.blood_group.as_deref(),
            status: f.status.as_deref(),
            district_id: f.district_id.as_deref(),
            tehsil_id: f.tehsil_id.as_deref(),
            village_id: f.village_id.as_deref(),
            ready_only: f.eligible_today.unwrap_or(false),
            after: seek.after(0).zip(seek.after(1)),
            limit: seek.fetch(),
        },
        &reg::today().to_string(),
    )
    .await?;
    seek.finish(rows, |x| vec![x.created_at.clone(), x.id.clone()])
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
async fn prior_donation(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    on: &str,
    reason: Option<&str>,
) -> Result<()> {
    let note = spacing(tx, key, on, None, None, reason).await?;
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
            historical: None,
            reason: None,
        },
    )
    .await?;
    audit::log(
        tx,
        actor,
        MODULE,
        &event,
        "CREATE",
        Some(note.as_deref().unwrap_or("last donation date")),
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
    donor_age(&v.dob, &reg::today().to_string())?;
    // The last donation typed at registration is a donation too: 18 to 60 on that day.
    if let Some(on) = &v.last_donation_date {
        donor_age(&v.dob, on)?;
    }
    repo::save(&mut tx, &a.id, &key, &v).await?;
    if let Some(on) = &v.last_donation_date {
        prior_donation(&mut tx, &a.id, &key, on, None).await?;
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
    mut patch: serde_json::Value,
) -> Result<BloodDonor> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = donor(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    let historical = match patch.as_object_mut().and_then(|o| o.remove("historical")) {
        None | Some(serde_json::Value::Null) => false,
        Some(serde_json::Value::Bool(b)) => b,
        Some(_) => return Err(INVALID),
    };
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
        || repo::donated_before(&mut tx, key, &v.dob).await?
    {
        return Err(CONFLICT);
    }
    // A corrected date of birth is kept even when it puts a recorded donation outside 18 to 60;
    // the edit's reason is required and the audit row notes each such donation.
    let mut note = reason.clone();
    if v.dob != old.dob {
        donor_age(&v.dob, &reg::today().to_string())?;
        for on in repo::donation_dates(&mut tx, key).await? {
            if let Some(age) = age_note(&v.dob, &on)? {
                note.push_str(&format!(" ({age})"));
            }
        }
    }
    let newer = match (&v.last_donation_date, &old.last_donation_date) {
        (Some(new), Some(last)) if new < last => return Err(INVALID),
        (Some(new), Some(last)) => (new != last).then_some(new.clone()),
        (Some(new), None) => Some(new.clone()),
        (None, Some(_)) => return Err(INVALID),
        (None, None) => None,
    };
    if let Some(on) = &newer {
        may_donate(&old)?;
        donor_age(&v.dob, on)?;
    }
    audit::change(&mut tx, &a.id, MODULE, key, &note, &old).await?;
    repo::save(&mut tx, &a.id, key, &v).await?;
    if let Some(on) = newer {
        prior_donation(
            &mut tx,
            &a.id,
            key,
            &on,
            historical.then_some(reason.trim()),
        )
        .await?;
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
        crate::modules::demand::service::release_donor(&mut tx, &a.id, key, "Donor deferred")
            .await?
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
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    if f.from
        .iter()
        .chain(&f.to)
        .any(|d| d.parse::<chrono::NaiveDate>().is_err())
    {
        return Err(INVALID);
    }
    let seek = seek(s, &a, "donations_blood", &f, 3)?;
    let after = match (seek.after(0), seek.after(1), seek.after(2)) {
        (Some(a), Some(b), Some(c)) => Some((a, b, c)),
        _ => None,
    };
    let rows = repo::history(
        &mut tx,
        f.donor_id.as_deref(),
        f.from.as_deref(),
        f.to.as_deref(),
        after,
        seek.fetch(),
    )
    .await?;
    seek.finish(rows, |x| {
        vec![x.donated_on.clone(), x.created_at.clone(), x.id.clone()]
    })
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
        let why = historical(&v)?;
        if v.transfusion_id.is_some() {
            rbac::check(&a.grants, "transfusions", false)?
        }
        donor_age(&old.dob, &v.donated_on)?;
        repo::check_link(&mut tx, &v).await?;
        let note = spacing(
            &mut tx,
            &v.donor_id,
            &v.donated_on,
            None,
            v.transfusion_id.as_deref(),
            why,
        )
        .await?;
        repo::log(&mut tx, &a.id, &key, &v).await?;
        if let Some(note) = note {
            audit::log(&mut tx, &a.id, MODULE, &key, "UPDATE", Some(&note)).await?;
        }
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
    let age = age_note(&to.dob, &old.donated_on)?;
    // A correction records who really gave: a donation within 90 days of another of the new
    // donor is kept with a note in the audit log; a second donation on the same day is refused.
    let (same, near) = repo::spacing(
        tx,
        &v.donor_id,
        &old.donated_on,
        Some(&old.id),
        old.transfusion_id.as_deref(),
    )
    .await?;
    if same {
        return Err(DONATION_SAME_DAY);
    }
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
    let mut note = if to.status == "eligible" {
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
    if let Some(near) = near {
        note.push_str(&format!(
            " (within 90 days of the donation on {})",
            crate::core::text::date(&near)
        ));
    }
    if let Some(age) = age {
        note.push_str(&format!(" ({age})"));
    }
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
    crate::modules::demand::service::release_donor(&mut tx, &a.id, key, "Donor archived").await?;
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
