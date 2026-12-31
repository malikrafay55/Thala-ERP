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
/// and the brand names sold in Pakistan, each with its generic. A chelation issue lists the child
/// when it runs out.
pub const CHELATORS: [(&str, &str); 15] = [
    ("deferasirox", "deferasirox"),
    ("exjade", "deferasirox"),
    ("jadenu", "deferasirox"),
    ("asunra", "deferasirox"),
    ("desirox", "deferasirox"),
    ("dasirox", "deferasirox"),
    ("defrijet", "deferasirox"),
    ("desifer", "deferasirox"),
    ("osveral", "deferasirox"),
    ("deferoxamine", "deferoxamine"),
    ("desferrioxamine", "deferoxamine"),
    ("desferal", "deferoxamine"),
    ("deferiprone", "deferiprone"),
    ("kelfer", "deferiprone"),
    ("ferriprox", "deferiprone"),
];
/// The generic name of a chelator, or None when the medicine is not one.
pub fn chelator(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    CHELATORS
        .iter()
        .find(|(c, _)| n.contains(c))
        .map(|(_, generic)| *generic)
}
/// A chelation issue is listed from 7 days before it runs out until this many days after.
pub const CHELATION_LATE_DAYS: i64 = 60;

fn day(v: &str) -> Result<NaiveDate> {
    v.parse::<NaiveDate>().map_err(|_| INVALID)
}
/// Where a booking stands on the clinic day `today`. Arrival and start times count only on the
/// clinic day they were written; an open booking from an earlier day reads as overdue.
fn state(r: &QueueRow, today: NaiveDate) -> &'static str {
    let on = |t: &Option<String>| {
        t.as_deref()
            .and_then(reg::clinic_day)
            .is_some_and(|d| d >= today)
    };
    if r.performed_on.is_some() {
        "done"
    } else if on(&r.started_at) && on(&r.arrived_at) {
        "in_chair"
    } else if on(&r.arrived_at) {
        "waiting"
    } else if r.due_on.as_deref() < Some(&today.to_string()) {
        "overdue"
    } else {
        "not_here"
    }
}
/// The Hb mix over each child's latest reading. The top bucket starts at the guide's low end, but
/// never below 8, so a guide of 8 or lower leaves "8 to the guide" empty (the screen hides it) and
/// the labels stay in order (review loop 2 #4).
pub fn hb_mix(hbs: &[f64], guide_low: f64) -> HbMix {
    let top = guide_low.max(8.0);
    let mut mix = HbMix {
        guide_low: top,
        ..Default::default()
    };
    for &hb in hbs {
        match hb {
            x if x < 7.0 => mix.under_7 += 1,
            x if x < 8.0 => mix.from_7_to_8 += 1,
            x if x < top => mix.from_8_to_guide += 1,
            _ => mix.guide_and_over += 1,
        }
    }
    mix
}
fn rank(s: &str) -> u8 {
    match s {
        "waiting" => 0,
        "in_chair" => 1,
        "not_here" => 2,
        "overdue" => 3,
        _ => 4,
    }
}
/// How many days late an open booking may be and still be listed on the queue, so a child who
/// walks in up to two weeks after the booked day can be marked arrived from Home.
pub const OVERDUE_DAYS: i64 = 14;
/// Today's queue: waiting children by arrival, then in the chair by start, then not here yet by
/// registration number, then bookings from the last [`OVERDUE_DAYS`] days not here today (latest
/// first), then done. `counts.booked` counts the bookings due today. Needs view on transfusions; the
/// photo and phone need view on registration, the donor's name and arrival view on blood donors.
pub async fn today(s: &App, h: &HeaderMap) -> Result<HomeToday> {
    let (mut tx, a) = auth::access(s, h, "transfusions", false).await?;
    let day = reg::today();
    let date = day.to_string();
    let since = (day - Duration::days(OVERDUE_DAYS)).to_string();
    let identity = rbac::check(&a.grants, "registration", false).is_ok();
    let donors = rbac::check(&a.grants, "blood_donors", false).is_ok();
    let mut rows = repo::queue(&mut tx, &date, &since).await?;
    let ids = rows
        .iter()
        .map(|r| r.patient_id.as_str())
        .collect::<Vec<_>>();
    let mut hb = repo::hb_recent(&mut tx, &ids, 6).await?;
    let mut counts = QueueCounts::default();
    for r in &mut rows {
        r.state = state(r, day).into();
        // Review loop 2 #2: a time from an earlier clinic day is not live, so it is not sent.
        let open = r.performed_on.is_none();
        for t in [
            &mut r.arrived_at,
            &mut r.started_at,
            &mut r.donor_arrived_at,
        ] {
            if open
                && t.as_deref()
                    .is_some_and(|v| reg::clinic_day(v).is_none_or(|d| d < day))
            {
                *t = None;
            }
        }
        match r.state.as_str() {
            "done" => counts.done += 1,
            "in_chair" => counts.in_chair += 1,
            "waiting" => counts.waiting += 1,
            "overdue" => counts.overdue += 1,
            _ => counts.not_here += 1,
        }
        if r.due_on.as_deref() == Some(date.as_str()) {
            counts.booked += 1;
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
    rows.sort_by(|x, y| {
        let key = |r: &QueueRow| match r.state.as_str() {
            "waiting" => r.arrived_at.clone(),
            "in_chair" => r.started_at.clone(),
            "not_here" | "overdue" => Some(r.reg_no.clone()),
            _ => Some(r.updated_at.clone()),
        };
        let by = rank(&x.state).cmp(&rank(&y.state));
        // Overdue: the latest booking first, then by registration number.
        let late = if x.state == "overdue" {
            y.due_on.cmp(&x.due_on)
        } else {
            std::cmp::Ordering::Equal
        };
        by.then(late).then_with(|| key(x).cmp(&key(y)))
    });
    let next_booking = repo::next_booking(&mut tx, &date).await?;
    Ok(HomeToday {
        date,
        counts,
        rows,
        next_booking,
    })
}

/// Bookings due in the next 7 days (not today), for the Who has arrived picker: a child who walks
/// in early is moved to today and then marked arrived (review loop 2 #11). Arrival times are not
/// sent (none count before the booked day). Needs view on transfusions; the photo and phone need
/// view on registration, the donor's name view on blood donors.
pub async fn early(s: &App, h: &HeaderMap) -> Result<Vec<QueueRow>> {
    let (mut tx, a) = auth::access(s, h, "transfusions", false).await?;
    let day = reg::today();
    let identity = rbac::check(&a.grants, "registration", false).is_ok();
    let donors = rbac::check(&a.grants, "blood_donors", false).is_ok();
    let mut rows = repo::early(
        &mut tx,
        &(day + Duration::days(1)).to_string(),
        &(day + Duration::days(7)).to_string(),
    )
    .await?;
    for r in &mut rows {
        r.state = "early".into();
        r.arrived_at = None;
        r.started_at = None;
        r.donor_arrived_at = None;
        if !identity {
            r.photo_id = None;
            r.phone = None;
        }
        if !donors {
            r.assigned_donor_name = None;
        }
    }
    Ok(rows)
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
    // Each child once, however many of their bookings are listed.
    let children = rows
        .iter()
        .filter(|r| r.source.kind == "transfusion")
        .filter_map(|r| r.patient_id.as_deref())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    let last = repo::hb_recent(&mut tx, &children, 1).await?;
    let bookings = rows
        .iter()
        .filter(|r| r.source.kind == "transfusion")
        .map(|r| r.source.id.as_str())
        .collect::<Vec<_>>();
    let arranged = repo::arrangements(&mut tx, &bookings).await?;
    let cover = if rows.iter().any(|r| r.bucket == "low") {
        crate::modules::medicines::service::cover(&mut tx, today).await?
    } else {
        Default::default()
    };
    for r in &mut rows {
        if r.source.kind == "transfusion" {
            r.arrangement_status = arranged.get(&r.source.id).cloned();
            r.last_hb = r
                .patient_id
                .as_ref()
                .and_then(|p| last.get(p))
                .and_then(|v| v.last().copied());
        }
        if r.bucket == "low" {
            // The same figure as Stock's days left; nothing left reads as 0 days.
            r.days_cover = match r.remaining {
                Some(left) if left <= 0 => Some(0),
                _ => r.medicine_id.as_ref().and_then(|m| cover.get(m).copied()),
            };
        }
    }
    let ferritin = match setting(&mut tx, "ferritin_every_months").await? {
        Some(m) if can("labs") => m.parse::<u32>().ok().filter(|n| *n > 0),
        _ => None,
    };
    if !can("medicines") && ferritin.is_none() {
        return Ok(FollowUp { rows, left_out: 0 });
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
    let mut left_out = 0u32;
    if can("medicines") {
        let names = CHELATORS.iter().map(|(n, _)| *n).collect::<Vec<_>>();
        // The newest issue of each name, then of each generic, so a brand and its generic count
        // as one drug.
        let mut newest =
            std::collections::HashMap::<String, Vec<(repo::Issue, &str, NaiveDate)>>::new();
        // The day each child was first given each generic (any of its names).
        let mut first = std::collections::HashMap::<(String, &str), NaiveDate>::new();
        for i in repo::issues(&mut tx, &names).await? {
            let Some(generic) = chelator(&i.name) else {
                continue;
            };
            if let Some(f) = i
                .first_on
                .as_deref()
                .and_then(|f| f.parse::<NaiveDate>().ok())
            {
                let e = first.entry((i.patient_id.clone(), generic)).or_insert(f);
                *e = (*e).min(f);
            }
            // One unreadable legacy date leaves that issue out, not the whole card; it is counted.
            let Ok(on) = i.issued_on.parse::<NaiveDate>() else {
                left_out += 1;
                continue;
            };
            let child = newest.entry(i.patient_id.clone()).or_default();
            if !child.iter().any(|(_, g, _)| *g == generic) {
                child.push((i, generic, on));
            }
        }
        let mut newest = newest.into_values().collect::<Vec<_>>();
        newest.sort_by(|a, b| a[0].0.patient_id.cmp(&b[0].0.patient_id));
        for (i, generic, on, group) in newest
            .iter()
            .flat_map(|g| g.iter().map(move |(i, x, on)| (i, x, on, g)))
        {
            let Some(c) = kids.get(&i.patient_id) else {
                continue;
            };
            let runs_out = *on + Duration::days(i.duration_days.max(0));
            // Another chelator first given to the child on or after this drug's newest issue is a
            // switch of drug, not a second drug running out. One the child already had before is
            // combination therapy, and this drug is still due (review loop 2 #7).
            let switched = group.iter().any(|(_, g, _)| {
                g != generic
                    && first
                        .get(&(i.patient_id.clone(), *g))
                        .is_some_and(|f| f >= on)
            });
            let days = (runs_out - today).num_days();
            if switched || !(-CHELATION_LATE_DAYS..=7).contains(&days) {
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
                i.id.clone(),
                runs_out,
                format!("{name} runs out"),
            );
            r.medicine_id = Some(i.medicine_id.clone());
            r.updated_at = i.updated_at.clone();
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
            // A child whose last date cannot be read is left out rather than failing the card, and
            // counted.
            let Some(due) = day(f.last_on.as_deref().unwrap_or(&c.registered_on))
                .ok()
                .and_then(|b| b.checked_add_months(chrono::Months::new(months)))
            else {
                left_out += 1;
                continue;
            };
            if (due - today).num_days() > 7 {
                continue;
            }
            let mut r = row(c, "lab_interval", c.id.clone(), due, "Ferritin test".into());
            r.last_result = f.last_value;
            rows.push(r);
        }
    }
    Ok(FollowUp { rows, left_out })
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
        let (guide_low, _, _) =
            crate::modules::administration::service::read_hb_guide(&mut tx).await?;
        out.hb_mix = Some(hb_mix(&repo::latest_hb(&mut tx).await?, guide_low));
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
    let licence = crate::modules::administration::service::branding_in(s,&mut tx).await?;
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
    fn hb_guide_is_the_band_then_the_reference_then_nine() {
        use crate::modules::administration::service::hb_guide;
        assert_eq!(hb_guide(Some("9"), Some("10.5"), None), (9.0, 10.5, true));
        assert_eq!(
            hb_guide(Some("8"), Some("10"), Some("9.5")),
            (8.0, 10.0, true)
        );
        // An unusable band falls back to the reference line, then to 9.
        assert_eq!(
            hb_guide(Some("10.5"), Some("9"), Some("9.5")),
            (9.5, 9.5, false)
        );
        assert_eq!(hb_guide(Some("9"), None, Some("9.5")), (9.5, 9.5, false));
        assert_eq!(hb_guide(None, None, None), (9.0, 9.0, false));
        assert_eq!(
            hb_guide(Some("abc"), Some("x"), Some("0")),
            (9.0, 9.0, false)
        );
    }
    #[test]
    fn chelators_match_generic_and_brand_names_in_any_case() {
        for n in [
            "Deferasirox",
            "DEFEROXAMINE",
            "Desferal",
            "Kelfer 500",
            "Jadenu",
        ] {
            assert!(super::chelator(n).is_some(), "{n}");
        }
        assert_eq!(super::chelator("Desferal 500"), Some("deferoxamine"));
        assert_eq!(super::chelator("Asunra 400 mg"), Some("deferasirox"));
        assert_eq!(super::chelator("Kelfer"), Some("deferiprone"));
        for brand in [
            "Desirox 500",
            "DASIROX",
            "Defrijet 250 mg",
            "desifer",
            "Osveral 400",
        ] {
            assert_eq!(super::chelator(brand), Some("deferasirox"), "{brand}");
        }
        for n in ["Folic acid", "Paracetamol syrup", "Deferred"] {
            assert!(super::chelator(n).is_none(), "{n}");
        }
    }
    #[test]
    fn buckets_never_start_below_8() {
        let hbs = [6.5, 7.6, 7.9, 8.2, 9.0, 10.0];
        let m = super::hb_mix(&hbs, 7.5);
        assert_eq!(m.guide_low, 8.0);
        assert_eq!(
            (
                m.under_7,
                m.from_7_to_8,
                m.from_8_to_guide,
                m.guide_and_over
            ),
            (1, 2, 0, 3)
        );
        let m = super::hb_mix(&hbs, 9.5);
        assert_eq!(m.guide_low, 9.5);
        assert_eq!(
            (
                m.under_7,
                m.from_7_to_8,
                m.from_8_to_guide,
                m.guide_and_over
            ),
            (1, 2, 2, 1)
        );
    }
}
