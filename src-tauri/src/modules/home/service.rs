use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::{
        administration::service::setting, alerts::models::*, alerts::service as alerts,
        registration::service as reg,
    },
    App,
};
use axum::http::HeaderMap;
use chrono::{Datelike, Duration, NaiveDate};

/// Medicines Home treats as iron chelators, matched on the name in any case: the generic names
/// and the brand names sold in Pakistan. A chelation issue lists the child when it runs out.
pub const CHELATORS: [&str; 9] = [
    "deferasirox",
    "deferoxamine",
    "desferrioxamine",
    "desferal",
    "deferiprone",
    "exjade",
    "jadenu",
    "kelfer",
    "asunra",
];
pub fn chelator(name: &str) -> bool {
    let n = name.to_lowercase();
    CHELATORS.iter().any(|c| n.contains(c))
}
/// A chelation issue is listed from 7 days before it runs out until this many days after.
pub const CHELATION_LATE_DAYS: i64 = 60;

fn day(v: &str) -> Result<NaiveDate> {
    v.parse::<NaiveDate>().map_err(|_| INVALID)
}
fn state(r: &QueueRow) -> &'static str {
    if r.performed_on.is_some() {
        "done"
    } else if r.started_at.is_some() {
        "in_chair"
    } else if r.arrived_at.is_some() {
        "waiting"
    } else {
        "not_here"
    }
}
fn rank(s: &str) -> u8 {
    match s {
        "waiting" => 0,
        "in_chair" => 1,
        "not_here" => 2,
        _ => 3,
    }
}
/// Today's queue: waiting children by arrival, then in the chair by start, then not here yet by
/// registration number, then done. Needs view on transfusions; the photo and phone need view on
/// registration, the donor's name and arrival view on blood donors.
pub async fn today(s: &App, h: &HeaderMap) -> Result<HomeToday> {
    let (mut tx, a) = auth::access(s, h, "transfusions", false).await?;
    let date = reg::today().to_string();
    let identity = rbac::check(&a.grants, "registration", false).is_ok();
    let donors = rbac::check(&a.grants, "blood_donors", false).is_ok();
    let mut rows = repo::queue(&mut tx, &date).await?;
    let ids = rows
        .iter()
        .map(|r| r.patient_id.as_str())
        .collect::<Vec<_>>();
    let mut hb = repo::hb_recent(&mut tx, &ids, 6).await?;
    let mut counts = QueueCounts::default();
    for r in &mut rows {
        r.state = state(r).into();
        match r.state.as_str() {
            "done" => counts.done += 1,
            "in_chair" => counts.in_chair += 1,
            "waiting" => counts.waiting += 1,
            _ => counts.not_here += 1,
        }
        r.hb_recent = hb.remove(&r.patient_id).unwrap_or_default();
        if !identity {
            r.photo_id = None;
            r.phone = None;
        }
        if !donors {
            r.assigned_donor_name = None;
            r.donor_arrived_at = None;
        }
    }
    counts.booked = rows.len() as u32;
    rows.sort_by(|x, y| {
        let key = |r: &QueueRow| match r.state.as_str() {
            "waiting" => r.arrived_at.clone(),
            "in_chair" => r.started_at.clone(),
            "not_here" => Some(r.reg_no.clone()),
            _ => Some(r.updated_at.clone()),
        };
        (rank(&x.state), key(x)).cmp(&(rank(&y.state), key(y)))
    });
    let next_booking = repo::next_booking(&mut tx, &date).await?;
    Ok(HomeToday {
        date,
        counts,
        rows,
        next_booking,
    })
}

/// The alert rows Home lists under Follow up and Stock (needs view on alerts), with each child's
/// last Hb, each low item's days of cover, and two kinds the alert list does not have: a chelator
/// running out (`medicine_due`, view on medicines) and a ferritin test due by the clinic's interval
/// (`lab_interval`, view on labs, only while the interval is set).
pub async fn follow_up(s: &App, h: &HeaderMap) -> Result<FollowUp> {
    let (mut tx, a) = auth::access(s, h, "alerts", false).await?;
    let mut rows = alerts::rows(&mut tx, &a, &http::Filters::default()).await?;
    let today = reg::today();
    let can = |m| rbac::check(&a.grants, m, false).is_ok();
    let identity = can("registration");
    let children = rows
        .iter()
        .filter(|r| r.source.kind == "transfusion")
        .filter_map(|r| r.patient_id.as_deref())
        .collect::<Vec<_>>();
    let last = repo::hb_recent(&mut tx, &children, 1).await?;
    let since = (today - Duration::days(30)).to_string();
    let used = if rows.iter().any(|r| r.bucket == "low") {
        repo::issued_since(&mut tx, &since, &today.to_string()).await?
    } else {
        Default::default()
    };
    for r in &mut rows {
        if r.source.kind == "transfusion" {
            r.last_hb = r
                .patient_id
                .as_ref()
                .and_then(|p| last.get(p))
                .and_then(|v| v.last().copied());
        }
        if r.bucket == "low" {
            r.days_cover = match (
                r.remaining,
                r.medicine_id.as_ref().and_then(|m| used.get(m)),
            ) {
                (Some(left), Some(&n)) if n > 0 => Some(left.max(0) * 30 / n),
                _ => None,
            };
        }
    }
    let ferritin = match setting(&mut tx, "ferritin_every_months").await? {
        Some(m) if can("labs") => m.parse::<u32>().ok().filter(|n| *n > 0),
        _ => None,
    };
    if !can("medicines") && ferritin.is_none() {
        return Ok(FollowUp { rows });
    }
    let kids: std::collections::HashMap<String, repo::Child> = repo::children(&mut tx)
        .await?
        .into_iter()
        .map(|c| (c.id.clone(), c))
        .collect();
    let row = |c: &repo::Child, kind: &str, id: String, due: NaiveDate, label: String| {
        let days = (due - today).num_days();
        AlertRow {
            source: AlertSource {
                kind: kind.into(),
                id,
            },
            patient_id: Some(c.id.clone()),
            due_on: Some(due.to_string()),
            bucket: match days {
                ..=-1 => "overdue",
                0 => "today",
                _ => "next_7",
            }
            .into(),
            summary: format!(
                "{} ({}): {label}, {}",
                c.name,
                c.reg_no,
                text::date(&due.to_string())
            ),
            updated_at: c.updated_at.clone(),
            name: Some(c.name.clone()),
            reg_no: Some(c.reg_no.clone()),
            label: Some(label),
            blood_group: Some(c.blood_group.clone()),
            place: Some(c.place.clone()),
            photo_id: c.photo_id.clone().filter(|_| identity),
            phone: identity.then(|| c.phone.clone()),
            ..AlertRow::blank()
        }
    };
    if can("medicines") {
        let mut seen = std::collections::HashSet::new();
        for i in repo::issues(&mut tx).await? {
            if !chelator(&i.name) || !seen.insert((i.patient_id.clone(), i.name.to_lowercase())) {
                continue;
            }
            let Some(c) = kids.get(&i.patient_id) else {
                continue;
            };
            let runs_out = day(&i.issued_on)? + Duration::days(i.duration_days);
            let days = (runs_out - today).num_days();
            if !(-CHELATION_LATE_DAYS..=7).contains(&days) {
                continue;
            }
            let strength = i.strength.trim();
            let name = if strength.is_empty() || strength.eq_ignore_ascii_case("N/A") {
                i.name.clone()
            } else {
                format!("{} {strength}", i.name)
            };
            let mut r = row(
                c,
                "medicine_due",
                i.id,
                runs_out,
                format!("{name} runs out"),
            );
            r.medicine_id = Some(i.medicine_id);
            r.updated_at = i.updated_at;
            rows.push(r);
        }
    }
    if let Some(months) = ferritin {
        for f in repo::ferritin(&mut tx).await? {
            let Some(c) = kids.get(&f.patient_id) else {
                continue;
            };
            if f.ordered {
                continue;
            }
            let base = day(f.last_on.as_deref().unwrap_or(&c.registered_on))?;
            let due = base
                .checked_add_months(chrono::Months::new(months))
                .ok_or(INVALID)?;
            if (due - today).num_days() > 7 {
                continue;
            }
            let mut r = row(c, "lab_interval", c.id.clone(), due, "Ferritin test".into());
            r.last_result = f.last_value;
            rows.push(r);
        }
    }
    Ok(FollowUp { rows })
}

fn month_start(d: NaiveDate) -> Result<NaiveDate> {
    d.with_day(1).ok_or(INVALID)
}
/// The month so far, each part only with view on its module.
pub async fn month(s: &App, h: &HeaderMap) -> Result<MonthSoFar> {
    let mut tx = s.db.begin().await?;
    let a = auth::actor(&mut tx, h, s).await?;
    let can = |m| rbac::check(&a.grants, m, false).is_ok();
    let today = reg::today();
    let first = month_start(today)?;
    let (from, to) = (first.to_string(), today.to_string());
    let mut out = MonthSoFar {
        month: from[..7].to_string(),
        ..Default::default()
    };
    if can("transfusions") {
        let prev = first
            .checked_sub_months(chrono::Months::new(1))
            .ok_or(INVALID)?;
        let prev_to =
            (prev + Duration::days(i64::from(today.day()) - 1)).min(first - Duration::days(1));
        let monday = today - Duration::days(i64::from(today.weekday().num_days_from_monday()));
        let start = (monday - Duration::days(49)).min(prev);
        let visits = repo::visits(&mut tx, &start.to_string(), &to).await?;
        let mut weeks = (0..8)
            .map(|w| WeekCount {
                week_start: (monday - Duration::days(7 * (7 - w))).to_string(),
                count: 0,
            })
            .collect::<Vec<_>>();
        let (mut this, mut before) = (0, 0);
        for v in &visits {
            let d = day(v)?;
            if d >= first {
                this += 1
            } else if d >= prev && d <= prev_to {
                before += 1
            }
            let back = (monday - d).num_days();
            let w = if back <= 0 { 0 } else { (back + 6) / 7 };
            if (0..8).contains(&w) {
                weeks[(7 - w) as usize].count += 1;
            }
        }
        out.transfusions = Some(this);
        out.transfusions_prev_to_date = Some(before);
        out.weekly = Some(weeks);
        let guide_low = setting(&mut tx, "hb_target_low_g_dl")
            .await?
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|v| *v > 8.0)
            .unwrap_or(9.0);
        let mut mix = HbMix {
            guide_low,
            ..Default::default()
        };
        for hb in repo::latest_hb(&mut tx).await? {
            match hb {
                x if x < 7.0 => mix.under_7 += 1,
                x if x < 8.0 => mix.from_7_to_8 += 1,
                x if x < guide_low => mix.from_8_to_guide += 1,
                _ => mix.guide_and_over += 1,
            }
        }
        out.hb_mix = Some(mix);
    }
    if can("registration") {
        out.active = Some(repo::count(&mut tx, repo::ACTIVE, &from, &to).await?);
        out.registered = Some(repo::count(&mut tx, repo::REGISTERED, &from, &to).await?);
    }
    if can("consultations") {
        out.checkups = Some(repo::count(&mut tx, repo::CHECKUPS, &from, &to).await?);
    }
    if can("labs") {
        out.lab_tests = Some(repo::count(&mut tx, repo::LAB_TESTS, &from, &to).await?);
    }
    if can("accounting") {
        let (given, spent) = repo::money(&mut tx, &from, &to).await?;
        out.donations_paisa = Some(given);
        out.spent_paisa = Some(spent);
        out.spend_by_category = Some(repo::spend(&mut tx, &from, &to).await?);
    }
    Ok(out)
}

/// The first-run checklist, in order. Any signed-in account may read it; Home shows it to a
/// Super Admin while a step is open, and to everyone while no child is registered.
pub async fn setup(s: &App, h: &HeaderMap) -> Result<Vec<SetupStep>> {
    let mut tx = s.db.begin().await?;
    auth::actor(&mut tx, h, s).await?;
    let (admin, staff, medicines, child, backup) = repo::setup(&mut tx, SYSTEM_ACTOR).await?;
    let licence = s.policy.summary();
    let branding = !licence.organization.trim().is_empty() && licence.logo_url.is_some();
    let guide = setting(&mut tx, "hb_reference_g_dl").await?.is_some()
        || setting(&mut tx, "hb_target_low_g_dl").await?.is_some()
            && setting(&mut tx, "hb_target_high_g_dl").await?.is_some();
    let clinic = guide && setting(&mut tx, "weekly_off").await?.is_some();
    Ok([
        ("admin", admin),
        ("branding", branding),
        ("backup", backup),
        ("clinic", clinic),
        ("staff", staff),
        ("medicines", medicines),
        ("child", child),
    ]
    .into_iter()
    .map(|(step, done)| SetupStep {
        step: step.into(),
        done,
    })
    .collect())
}
#[cfg(test)]
mod tests {
    #[test]
    fn chelators_match_generic_and_brand_names_in_any_case() {
        for n in [
            "Deferasirox",
            "DEFEROXAMINE",
            "Desferal",
            "Kelfer 500",
            "Jadenu",
        ] {
            assert!(super::chelator(n), "{n}");
        }
        for n in ["Folic acid", "Paracetamol syrup", "Deferred"] {
            assert!(!super::chelator(n), "{n}");
        }
    }
}
