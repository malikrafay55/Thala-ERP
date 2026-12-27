use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "demand";
use crate::modules::blood_donors::service as donors;
use http::Filters;
/// [`repo::set`], with an audit note when it cleared a donor's arrival time.
async fn set(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    status: &str,
    assigned: Option<&str>,
) -> Result<Transfusion> {
    let before = repo::donor_arrived(tx, key).await?;
    let row = repo::set(tx, key, status, assigned).await?;
    if before.is_some() && row.donor_arrived_at.is_none() {
        audit::log(
            tx,
            actor,
            MODULE,
            key,
            "STATUS_CHANGE",
            Some("Donor arrival cleared: the donor changed"),
        )
        .await?;
    }
    Ok(row)
}
pub async fn release(tx: &mut Tx<'_>, actor: &str, id: &str, patient: bool) -> Result<()> {
    for row in repo::links(tx, id, patient).await? {
        if !patient && row.arrangement_status == "blood_arranged" {
            continue;
        }
        set(tx, actor, &row.id, "pending", None).await?;
        audit::change(tx, actor, MODULE, &row.id, "availability changed", &row).await?
    }
    Ok(())
}
/// Releases every open booking holding this donor, blood arranged included, back to pending with
/// no donor, audited with `reason`. Used when the donor is deferred or archived; a donation keeps
/// an arranged booking (see [`release`]).
pub async fn release_donor(tx: &mut Tx<'_>, actor: &str, donor: &str, reason: &str) -> Result<()> {
    for row in repo::links(tx, donor, false).await? {
        set(tx, actor, &row.id, "pending", None).await?;
        audit::change(tx, actor, MODULE, &row.id, reason, &row).await?
    }
    Ok(())
}
/// Red cell compatibility: a recipient of group `recipient` may take blood of group `donor`.
pub fn compatible(donor: &str, recipient: &str) -> bool {
    let abo = |g: &str| g.trim_end_matches(['+', '-']).to_string();
    let (d, r) = (abo(donor), abo(recipient));
    let abo_ok = d == "O" || d == r || r == "AB";
    let rh_ok = donor.ends_with('-') || recipient.ends_with('+');
    donors::GROUPS.contains(&donor) && donors::GROUPS.contains(&recipient) && abo_ok && rh_ok
}
/// A committed donor of another, compatible group needs a note, which is audited.
pub const GROUP_NOTE_REQUIRED: Error = Error(422, "GROUP_NOTE_REQUIRED");
fn bucket(day: &str, f: &Filters) -> Result<Option<&'static str>> {
    let today = reg::today();
    let delta = (day.parse::<chrono::NaiveDate>().map_err(|_| INVALID)? - today).num_days();
    let ok = match f.window.as_deref().unwrap_or("30") {
        "7" => delta <= 7,
        "14" => delta <= 14,
        "30" => delta <= 30,
        "custom" => {
            let (a, b) = (
                f.from.as_ref().ok_or(INVALID)?,
                f.to.as_ref().ok_or(INVALID)?,
            );
            if a > b
                || a.parse::<chrono::NaiveDate>().is_err()
                || b.parse::<chrono::NaiveDate>().is_err()
            {
                return Err(INVALID);
            }
            f.dated(day)
        }
        _ => return Err(INVALID),
    };
    let name = match delta {
        ..=-1 => "overdue",
        0..=7 => "today_to_7",
        8..=14 => "day_8_to_14",
        15..=30 => "day_15_to_30",
        _ => "later",
    };
    Ok((ok && f.bucket.as_deref().is_none_or(|b| b == name)).then_some(name))
}
async fn filtered(tx: &mut Tx<'_>, f: &Filters) -> Result<Vec<DemandChild>> {
    let today = reg::today().to_string();
    bucket(&today, f)?;
    let mut rows = repo::active(tx, &today).await?;
    rows.retain(|r| {
        f.area(&r.district_id, &r.tehsil_id, &r.village_id)
            && (!f.supported_only.unwrap_or(false) || r.supported)
    });
    Ok(rows)
}
fn selected(x: &DemandChild, f: &Filters) -> Result<Option<&'static str>> {
    if f.arrangement_status
        .as_ref()
        .is_some_and(|s| s != &x.arrangement_status)
    {
        return Ok(None);
    }
    match &x.due_on {
        Some(day) => bucket(day, f),
        None => Ok(None),
    }
}
pub async fn grid(tx: &mut Tx<'_>, f: &Filters) -> Result<Vec<DemandRow>> {
    let rows = filtered(tx, f).await?;
    let pool = donors::pool(tx).await?;
    let today = reg::today();
    let week = f.window.as_deref() == Some("7");
    let mut out = vec![];
    for g in donors::GROUPS {
        let mut r = DemandRow {
            group: g.into(),
            by_day: if week {
                (0..7)
                    .map(|d| DayDemand {
                        date: (today + chrono::Duration::days(d)).to_string(),
                        ..Default::default()
                    })
                    .collect()
            } else {
                vec![]
            },
            ..Default::default()
        };
        let mut reserved = std::collections::HashSet::new();
        for x in rows.iter().filter(|x| x.blood_group == g) {
            r.active += 1;
            if x.due_on.is_none() {
                r.unscheduled += 1;
                continue;
            }
            let Some(b) = selected(x, f)? else { continue };
            match b {
                "overdue" => r.overdue += 1,
                "today_to_7" => r.today_to_7 += 1,
                "day_8_to_14" => r.day_8_to_14 += 1,
                "day_15_to_30" => r.day_15_to_30 += 1,
                _ => (),
            }
            r.gross_bags = r.gross_bags.checked_add(x.bags).ok_or(INVALID)?;
            if week {
                let due = x
                    .due_on
                    .as_deref()
                    .unwrap_or_default()
                    .parse::<chrono::NaiveDate>()
                    .map_err(|_| INVALID)?;
                let i = (due - today).num_days().max(0) as usize;
                if let Some(day) = r.by_day.get_mut(i) {
                    day.bags += x.bags;
                    if x.arrangement_status == "blood_arranged" {
                        day.arranged += x.bags;
                    }
                }
            }
            if x.arrangement_status != "blood_arranged" {
                r.remaining_bags += x.bags;
                if let Some(id) = &x.assigned_donor_id {
                    reserved.insert(id);
                }
            }
        }
        for d in pool.iter().filter(|d| d.ready && d.blood_group == g) {
            if d.reserved.is_none() {
                r.unassigned += 1;
                r.ready += 1
            } else if reserved.contains(&d.id) {
                r.ready += 1
            }
        }
        r.shortage = r.remaining_bags > r.ready;
        out.push(r)
    }
    Ok(out)
}
pub async fn board(s: &App, h: &HeaderMap, f: Filters) -> Result<Vec<DemandRow>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    grid(&mut tx, &f).await
}
pub async fn children(s: &App, h: &HeaderMap, g: &str, f: Filters) -> Result<Vec<DemandChild>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let mut out = vec![];
    for mut x in filtered(&mut tx, &f).await? {
        if x.blood_group == g
            && (selected(&x, &f)?.is_some()
                || f.bucket.as_deref() == Some("unscheduled") && x.due_on.is_none())
        {
            if rbac::check(&a.grants, "blood_donors", false).is_err() {
                x.assigned_donor_id = None;
                x.assigned_donor_name = None
            }
            out.push(x)
        }
    }
    Ok(out)
}
pub async fn nearby(s: &App, h: &HeaderMap, g: &str, f: Filters) -> Result<Vec<BloodDonor>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    rbac::check(&a.grants, "blood_donors", false)?;
    let mut pool = donors::pool(&mut tx).await?;
    // compatible=true also lists ready donors of other groups this child may receive, after the
    // donors of the child's own group.
    let wide = f.compatible.unwrap_or(false);
    pool.retain(|x| {
        x.ready
            && x.reserved.is_none()
            && (x.blood_group == g || wide && compatible(&x.blood_group, g))
    });
    if let Some(pid) = f.patient_id {
        let p = repo::active(&mut tx, &reg::today().to_string())
            .await?
            .into_iter()
            .find(|x| x.patient_id == pid && x.blood_group == g)
            .ok_or(INVALID)?;
        pool.sort_by_key(|d| {
            (
                d.blood_group != g,
                d.district_id != p.district_id,
                d.tehsil_id != p.tehsil_id,
                d.village_id != p.village_id,
            )
        })
    }
    Ok(pool)
}
pub async fn arrange(s: &App, h: &HeaderMap, key: &str, v: Arrangement) -> Result<Transfusion> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = repo::active(&mut tx, &reg::today().to_string())
        .await?
        .into_iter()
        .find(|x| x.transfusion_id.as_deref() == Some(key))
        .ok_or(MISSING)?;
    http::revision(h, old.updated_at.as_deref().ok_or(MISSING)?)?;
    let mut cross = None;
    let assigned = match (
        old.arrangement_status.as_str(),
        v.arrangement_status.as_str(),
    ) {
        ("pending", "donor_committed") => {
            rbac::check(&a.grants, "blood_donors", false)?;
            let id = v.assigned_donor_id.as_deref().ok_or(INVALID)?;
            let d = donors::donor(&mut tx, id).await?;
            if !compatible(&d.blood_group, &old.blood_group) || !d.ready || d.reserved.is_some() {
                return Err(CONFLICT);
            }
            if d.blood_group != old.blood_group {
                let note = v
                    .reason
                    .as_deref()
                    .map(str::trim)
                    .filter(|r| !r.is_empty())
                    .ok_or(GROUP_NOTE_REQUIRED)?;
                cross = Some(format!(
                    "Compatible donor of group {} for a child of group {}: {note}",
                    d.blood_group, old.blood_group
                ));
            }
            Some(id)
        }
        ("donor_committed", "blood_arranged") if v.assigned_donor_id.is_none() => {
            let id = old.assigned_donor_id.as_deref().ok_or(CONFLICT)?;
            let d = donors::donor(&mut tx, id).await?;
            if !d.ready
                || !compatible(&d.blood_group, &old.blood_group)
                || d.reserved.as_deref() != Some(key)
            {
                return Err(CONFLICT);
            }
            Some(id)
        }
        ("donor_committed" | "blood_arranged", "pending")
            if v.reason.as_ref().is_some_and(|x| !x.trim().is_empty())
                && v.assigned_donor_id.is_none() =>
        {
            None
        }
        _ => return Err(CONFLICT),
    };
    let mut row = set(&mut tx, &a.id, key, &v.arrangement_status, assigned).await?;
    audit::change(
        &mut tx,
        &a.id,
        MODULE,
        key,
        cross
            .as_deref()
            .or(v.reason.as_deref())
            .unwrap_or(&v.arrangement_status),
        &old,
    )
    .await?;
    if rbac::check(&a.grants, "blood_donors", false).is_err() {
        row.assigned_donor_id = None
    }
    tx.commit().await?;
    Ok(row)
}
