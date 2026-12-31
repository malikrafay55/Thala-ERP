use super::{models::*, repo::*};
use crate::modules::{
    consultations::service as visit, labs::service as lab, registration::service as reg,
    transfusions::service as blood,
};
use crate::{
    core::{error::*, *},
    App,
};
use axum::http::HeaderMap;
use chrono::{Datelike, NaiveDate};
pub async fn access<'a>(s: &'a App, h: &HeaderMap) -> Result<(Tx<'a>, auth::Actor)> {
    let mut tx = s.db.begin().await?;
    let a = auth::actor(&mut tx, h, s).await?;
    rbac::check(&a.grants, "profile", false)?;
    Ok((tx, a))
}
/// Clears directory fields the caller may not view: transfusion dates need transfusions.V,
/// the photo needs registration.V (the owner module of identity media).
pub fn redact(a: &auth::Actor, rows: &mut [crate::modules::registration::models::PatientHit]) {
    let dates = rbac::check(&a.grants, "transfusions", false).is_ok();
    let photos = rbac::check(&a.grants, "registration", false).is_ok();
    for r in rows {
        if !dates {
            r.next_due = None;
            r.last_hb = None;
            r.last_hb_on = None;
        }
        if !photos {
            r.photo_id = None;
        }
    }
}
pub fn age(dob: NaiveDate, on: NaiveDate) -> i32 {
    (on.year() - dob.year()) * 12 + on.month() as i32
        - dob.month() as i32
        - i32::from(on.day() < dob.day())
}
pub async fn profile(s: &App, h: &HeaderMap, uid: &str) -> Result<Profile> {
    read(s, h, uid, -1).await.map(|x| x.0)
}
/// The child's file with each history list read newest first and cut to `limit` rows in SQL (a
/// negative limit reads them all), plus the full counts when cut.
async fn read(s: &App, h: &HeaderMap, uid: &str, limit: i64) -> Result<(Profile, Option<Cut>)> {
    let (mut tx, a) = access(s, h).await?;
    let p = patient(&mut tx, uid).await?;
    let f = if rbac::check(&a.grants, "registration", false).is_ok() {
        Some(family(&mut tx, &p.family_id).await?)
    } else {
        None
    };
    let mut siblings = hits(
        &mut tx,
        "",
        Some(&p.family_id),
        i64::MAX,
        None,
        (None, None),
    )
    .await?;
    redact(&a, &mut siblings);
    siblings.retain(|x| x.id != uid);
    let on = today();
    let history = history(&mut tx, uid).await?;
    let on_text = on.to_string();
    let support = history.iter().find(|x| x.effective_on <= on_text).cloned();
    let age_months = age(p.dob.parse().map_err(|_| INTERNAL)?, on);
    let mut warnings = vec![];
    if let Some(v) = &p.allergies {
        if !matches!(
            v.trim().to_ascii_lowercase().as_str(),
            "" | "none" | "nil" | "n/a"
        ) {
            warnings.push(format!("Allergies: {v}"))
        }
    }
    for (label, value) in [("Hep B", &p.hep_b), ("Hep C", &p.hep_c), ("HIV", &p.hiv)] {
        if value.as_deref() == Some("positive") {
            warnings.push(label.into())
        }
    }
    let mut activity = super::repo::timeline(&mut tx, uid).await?;
    let mut documents = if f.is_some() {
        crate::modules::registration::service::documents(&mut tx, uid).await?
    } else {
        activity.retain(|e| e.event != "documents");
        vec![]
    };
    let area = super::repo::area(&mut tx, &p.village_id).await?;
    let can = |m| rbac::check(&a.grants, m, false).is_ok();
    let editable = ["transfusions", "labs", "consultations", "medicines", "aid"]
        .into_iter()
        .filter(|m| rbac::check(&a.grants, m, true).is_ok())
        .map(String::from)
        .collect();
    let existing = activity.len();
    let mut event = |date: &str, event: String, actor: &str| {
        activity.push(Activity {
            date: date.into(),
            event,
            actor: actor.into(),
        })
    };
    let mut ids: Vec<String> = vec![];
    let (mut next_due, mut last_hb, mut next_checkup) = (None, None, None);
    let transfusions = if can("transfusions") {
        let rows = blood::transfusions_latest(&mut tx, &a, Some(uid), None, limit).await?;
        for x in &rows {
            ids.extend(x.media_ids.iter().cloned());
            if let Some(day) = &x.performed_on {
                if last_hb.is_none() {
                    last_hb = x.pre_hb
                }
                event(
                    day,
                    format!("Transfusion: {}", x.facility.as_deref().unwrap_or_default()),
                    &x.created_by,
                )
            } else if let (Some(day), Some(reason)) = (&x.due_on, &x.cancel_reason) {
                // Listed on the day it was cancelled, not under the booking's future date.
                let when = x
                    .cancelled_at
                    .as_deref()
                    .map(crate::core::text::local_day)
                    .unwrap_or_else(|| day.clone());
                event(
                    &when,
                    format!(
                        "Booking for {} cancelled: {}",
                        crate::core::text::date(day),
                        reason.trim()
                    ),
                    x.cancelled_by.as_deref().unwrap_or(&x.created_by),
                )
            } else if let Some(day) = &x.due_on {
                next_due = Some(day.clone());
                event(day, "Transfusion due".into(), &x.created_by)
            }
        }
        Some(rows)
    } else {
        None
    };
    let consultations = if can("consultations") {
        let rows = visit::doctor_consultations_latest(&mut tx, &a, Some(uid), None, limit).await?;
        for x in &rows {
            ids.extend(x.media_ids.iter().cloned());
            if x.status == "scheduled" {
                next_checkup = Some(x.scheduled_on.clone())
            }
            event(
                x.completed_on.as_ref().unwrap_or(&x.scheduled_on),
                format!("Checkup with {} ({})", x.doctor, x.status),
                &x.created_by,
            )
        }
        Some(rows)
    } else {
        None
    };
    let (mut categories, mut metrics) = (vec![], vec![]);
    let (reports, orders) = if can("labs") {
        categories = lab::lab_test_types(&mut tx, &a, None).await?;
        metrics = lab::historical_metrics(&mut tx, &a).await?;
        let reports = lab::lab_reports_latest(&mut tx, &a, Some(uid), None, limit).await?;
        let orders = lab::lab_orders_latest(&mut tx, &a, Some(uid), None, limit).await?;
        for x in &reports {
            ids.extend(x.media_ids.iter().cloned());
            event(
                &x.test_date,
                format!("Lab report: {}", x.lab_name),
                &x.created_by,
            )
        }
        for x in &orders {
            event(
                &x.due_on,
                if x.report_id.is_some() {
                    "Lab order fulfilled"
                } else {
                    "Lab order due"
                }
                .into(),
                &x.created_by,
            )
        }
        (Some(reports), Some(orders))
    } else {
        (None, None)
    };
    let issues = if can("medicines") {
        let rows =
            crate::modules::medicines::service::issues_latest(&mut tx, &a, None, Some(uid), limit)
                .await?;
        for x in &rows {
            event(
                &x.issued_on,
                format!(
                    "Medicine: {} {}, {} {}",
                    x.name.trim(),
                    x.strength.trim(),
                    x.quantity,
                    x.unit
                ),
                &x.issued_by,
            )
        }
        Some(rows)
    } else {
        None
    };
    let assistance = if can("aid") {
        let rows =
            crate::modules::aid::service::aid_latest(&mut tx, &a, None, Some(uid), limit).await?;
        for x in &rows {
            ids.extend(x.media_ids.iter().cloned());
            event(&x.paid_on, format!("Assistance: {}", x.kind), &x.created_by)
        }
        Some(rows)
    } else {
        None
    };
    // A cut list may miss an old pending booking or an older Hb, so read those from all rows.
    let totals = if limit >= 0 {
        let t = totals(&mut tx, uid).await?;
        if transfusions.is_some() {
            (next_due, last_hb) = (t.next_due.clone(), t.last_hb);
        }
        if consultations.is_some() {
            next_checkup = t.next_checkup.clone();
        }
        Some(Cut {
            totals: t,
            timeline: existing as i64,
            registration_files: documents.len() as i64,
        })
    } else {
        None
    };
    if p.lifecycle_status != "active" {
        // A child who moved away, completed BMT or died has no next transfusion or checkup.
        next_due = None;
        next_checkup = None;
    }
    for key in ids {
        documents.push(reg::clinical_doc(&mut tx, &key).await?)
    }
    let mut names = std::collections::HashMap::new();
    for e in &mut activity[existing..] {
        if !names.contains_key(&e.actor) {
            names.insert(
                e.actor.clone(),
                super::repo::actor_name(&mut tx, &e.actor).await?,
            );
        }
        e.actor = names[&e.actor].clone();
    }
    activity.sort_by(|a, b| b.date.cmp(&a.date));
    let photo_id = if f.is_some() {
        documents
            .iter()
            .filter(|d| d.purpose == "photo")
            .max_by(|a, b| a.created_at.cmp(&b.created_at).then(a.id.cmp(&b.id)))
            .map(|d| d.id.clone())
    } else {
        None
    };
    let p = Profile {
        issues,
        assistance,
        transfusions,
        consultations,
        reports,
        orders,
        categories,
        metrics,
        last_hb,
        next_due,
        next_checkup,
        editable,
        donor_access: can("blood_donors"),
        activity,
        photo_id,
        documents,
        history,
        area,
        patient: p,
        family: f,
        siblings,
        support,
        age_months,
        warnings,
        counts: None,
    };
    Ok((p, totals))
}
/// Keeps the `n` entries with the latest `date` (ties: the earlier position), in their order.
fn recent<T>(rows: &mut Vec<T>, n: usize, date: impl Fn(&T) -> String) -> i32 {
    let total = rows.len();
    if total > n {
        let mut order: Vec<(String, usize)> =
            rows.iter().enumerate().map(|(i, r)| (date(r), i)).collect();
        order.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
        let keep: std::collections::HashSet<usize> =
            order.into_iter().take(n).map(|x| x.1).collect();
        let mut i = 0;
        rows.retain(|_| {
            i += 1;
            keep.contains(&(i - 1))
        });
    }
    total as i32
}
/// The child's file for the profile screen: everything [`profile`] reads, with each history list
/// cut to the most recent [`PROFILE_RECENT`] entries and the full counts in `counts`. Prints,
/// the timeline and the document list keep using the complete [`profile`].
pub async fn summary(s: &App, h: &HeaderMap, uid: &str) -> Result<Profile> {
    let n = PROFILE_RECENT;
    let (mut p, cut) = read(s, h, uid, n as i64).await?;
    let Cut {
        totals: t,
        timeline,
        registration_files,
    } = cut.ok_or(INTERNAL)?;
    // A list the account cannot see counts nothing, as in the full file.
    let (mut files, mut events) = (registration_files, timeline);
    let mut seen = |shown: bool, total: i64, f: i64, e: i64| {
        if shown {
            files += f;
            events += e;
            total as i32
        } else {
            0
        }
    };
    let transfusions = seen(
        p.transfusions.is_some(),
        t.transfusions,
        t.transfusion_files,
        t.transfusion_events,
    );
    let consultations = seen(
        p.consultations.is_some(),
        t.consultations,
        t.consultation_files,
        t.consultations,
    );
    let reports = seen(p.reports.is_some(), t.reports, t.report_files, t.reports);
    let orders = seen(p.orders.is_some(), t.orders, 0, t.orders);
    let issues = seen(p.issues.is_some(), t.issues, 0, t.issues);
    let assistance = seen(
        p.assistance.is_some(),
        t.assistance,
        t.assistance_files,
        t.assistance,
    );
    // Documents and the timeline are built from the cut lists, so they already hold the most
    // recent entries; only the totals need every row. Always keep the child's latest photo out
    // of the document cap so long histories never drop the profile avatar.
    let latest_photo = p
        .photo_id
        .as_deref()
        .and_then(|pid| p.documents.iter().position(|d| d.id == pid))
        .map(|pos| p.documents.remove(pos));
    recent(&mut p.documents, n, |x| x.created_at.clone());
    if let Some(photo) = latest_photo {
        p.documents.push(photo);
    }
    recent(&mut p.activity, n, |x| x.date.clone());
    p.counts = Some(ProfileCounts {
        recent: n as i32,
        transfusions,
        consultations,
        reports,
        orders,
        issues,
        assistance,
        documents: files as i32,
        activity: events as i32,
    });
    Ok(p)
}
/// What [`summary`] needs besides the cut lists: the full totals and the parts of the document
/// list and timeline that do not come from the history lists.
struct Cut {
    totals: Totals,
    timeline: i64,
    registration_files: i64,
}

/// Fields left out of the donor-safe copy of the complete patient file, in plain words. The copy
/// is shared with sponsors outside the clinic, so it keeps the clinical minimum only: photo, name,
/// registration number, village, diagnosis, transfusions, checkups, medicines and lab results.
/// Owner decision 2026-12-24 (replaces D6): hepatitis B, hepatitis C and HIV results and the
/// warnings block are hidden too, and so are notes, the mother's name, the father's work, brothers
/// and sisters, support changes, financial aid, all documents and the activity timeline.
pub const DONOR_SAFE_HIDDEN: [&str; 24] = [
    "CNIC",
    "B-Form",
    "Phone",
    "Street address",
    "Father CNIC",
    "Secondary phone",
    "Household income",
    "Verification notes",
    "Hepatitis B, hepatitis C and HIV results",
    "Viral screening lab results",
    "Warnings",
    "Previous treatments",
    "Status note",
    "Clinical notes",
    "Consultation notes",
    "Transfusion reaction notes",
    "Booking cancel reasons",
    "Lab report notes",
    "Mother's name and work",
    "Father's work",
    "Brothers and sisters",
    "Support changes",
    "Financial aid",
    "Documents and activity",
];
/// Whether a lab category or reading name is viral screening (hepatitis B, hepatitis C or HIV).
/// Migration 008 seeds the category as "Viral Screening" (new clinics get "Viral screening") with a
/// random id, and clinics name their own readings, so the rule reads the name: any word that,
/// after an "anti" prefix, starts with a screening marker. Include short forms such as Hep B, serology markers (HBsAb, Anti-HBs,
/// HBeAg, HBcAb, HBeAb) and punctuation in H.I.V.
/// Match at word boundaries so Archive does not look like HIV and HbS (sickle Hb) stays kept.
pub fn is_viral_screening(name: &str) -> bool {
    const MARKS: [&str; 10] = [
        "hbsag",
        "hbsab",
        "hbeag",
        "hbcab",
        "hbeab",
        "hbv",
        "hcv",
        "hiv",
        "hepatitis",
        "viral",
    ];
    let lower = name.to_lowercase();
    let words: Vec<_> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    words.iter().enumerate().any(|(i, _)| {
        let joined = words[i..words.len().min(i + 5)].concat();
        let key = joined.strip_prefix("anti").unwrap_or(&joined);
        ["antihbs", "antihbc", "antihbe"]
            .iter()
            .any(|m| joined.starts_with(m))
            || [
                "hepb",
                "hepc",
                "hbsag",
                "hbsab",
                "hbeag",
                "hbcab",
                "hbeab",
                "hbv",
                "hcv",
                "hiv",
                "humanimmunodeficiencyvirus",
            ]
            .iter()
            .any(|m| key.starts_with(m))
    }) || lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .any(|w| {
            let w = w.strip_prefix("anti").unwrap_or(w);
            MARKS.iter().any(|m| w.starts_with(m))
        })
}
/// Drops viral screening categories, readings, reports and orders from a donor-safe copy. A
/// category counts as screening by its own name or when every reading it has is a screening
/// reading. A report in another category loses its screening readings, and is dropped when none
/// are left.
fn drop_viral_screening(p: &mut Profile) {
    use std::collections::HashSet;
    let marked: HashSet<String> = p
        .metrics
        .iter()
        .filter(|m| is_viral_screening(&m.name))
        .map(|m| m.id.clone())
        .collect();
    let categories: HashSet<String> = p
        .categories
        .iter()
        .filter(|c| {
            is_viral_screening(&c.name) || {
                let mut own = p.metrics.iter().filter(|m| m.test_type_id == c.id);
                let mut any = false;
                own.all(|m| {
                    any = true;
                    marked.contains(&m.id)
                }) && any
            }
        })
        .map(|c| c.id.clone())
        .collect();
    p.categories.retain(|c| !categories.contains(&c.id));
    p.metrics
        .retain(|m| !marked.contains(&m.id) && !categories.contains(&m.test_type_id));
    let visible: HashSet<_> = p.metrics.iter().map(|m| m.id.clone()).collect();
    if let Some(rows) = &mut p.reports {
        rows.retain_mut(|r| {
            if categories.contains(&r.test_type_id) {
                return false;
            }
            let had = r.values.len();
            // Unknown or retired readings without a visible definition cannot be classified.
            r.values.retain(|v| visible.contains(&v.metric_id));
            had == 0 || !r.values.is_empty()
        });
    }
    if let Some(rows) = &mut p.orders {
        rows.retain(|o| !categories.contains(&o.test_type_id));
    }
}
/// Removes the hidden fields server-side so no screen or print can show them on a donor-safe copy.
pub fn donor_safe(o: &mut Output) {
    let p = &mut o.sections;
    p.patient.b_form = None;
    p.patient.phone = String::new();
    p.patient.secondary_phone = None;
    p.patient.address = String::new();
    p.patient.hep_b = None;
    p.patient.hep_c = None;
    p.patient.hiv = None;
    p.patient.previous_treatments = None;
    p.patient.status_note = None;
    p.patient.clinical_notes = None;
    p.patient.extra_data = None;
    p.warnings.clear();
    drop_viral_screening(p);
    if let Some(f) = &mut p.family {
        f.father_cnic = None;
        f.income_paisa = 0;
        f.verification_notes = None;
        f.mother_name = None;
        f.mother_occupation = None;
        f.occupation = None;
        f.work_details = None;
    }
    for t in p.transfusions.iter_mut().flatten() {
        t.reaction_notes = None;
        t.mismatch_reason = None;
        // Staff free text; the copy still says the booking was cancelled and when.
        t.cancel_reason = None;
    }
    for c in p.consultations.iter_mut().flatten() {
        c.purpose = String::new();
        c.instructions = None;
        c.treatment = None;
    }
    for r in p.reports.iter_mut().flatten() {
        r.notes = None;
    }
    if let Some(s) = &mut p.support {
        s.notes = None;
        s.actor = None;
    }
    p.siblings.clear();
    p.history.clear();
    p.assistance = None;
    p.documents.clear();
    p.activity.clear();
    o.father_cnic = None;
    o.copy = "donor_safe".into();
    o.hidden = DONOR_SAFE_HIDDEN.iter().map(|x| x.to_string()).collect();
}
pub async fn output(s: &App, h: &HeaderMap, template: &str, req: PrintRequest) -> Result<Output> {
    if req.format != "a4" || req.from.zip(req.to).is_some_and(|(a, b)| a > b) {
        return Err(INVALID);
    }
    let safe = match req.copy.as_deref() {
        None | Some("full") => false,
        Some("donor_safe") if template == "patient-file" => true,
        _ => return Err(INVALID),
    };
    let mut p = profile(s, h, &req.id).await?;
    let slip = p
        .family
        .as_ref()
        .filter(|_| template == "registration-slip");
    let father_name = slip.map(|f| f.father_name.clone());
    let father_cnic = slip.and_then(|f| f.father_cnic.clone());
    let family_code = slip.map(|f| f.family_code.clone());
    match template {
        "registration-slip" => {
            if p.family.is_none() {
                return Err(DENIED);
            }
            p.family = None;
            p.siblings.clear();
            p.activity.clear();
            p.history.clear();
            p.documents.clear();
            p.transfusions = None;
            p.consultations = None;
            p.issues = None;
            p.assistance = None;
            p.orders = None;
            p.reports = None;
            p.categories.clear();
            p.metrics.clear();
            p.last_hb = None;
            p.next_due = None;
            p.next_checkup = None;
        }
        "patient-file" | "transfusion-log" => {
            let within = |date: &str| {
                date.parse::<NaiveDate>()
                    .is_ok_and(|d| req.from.is_none_or(|f| d >= f) && req.to.is_none_or(|t| d <= t))
            };
            if template == "transfusion-log" {
                if p.transfusions.is_none() {
                    return Err(DENIED);
                }
                p.consultations = None;
                p.issues = None;
                p.assistance = None;
                p.orders = None;
                p.reports = None;
                p.documents.clear();
                p.history.clear();
                p.activity.clear();
                p.family = None;
                p.siblings.clear();
                p.categories.clear();
                p.metrics.clear();
                p.next_checkup = None;
            }
            if let Some(rows) = &mut p.issues {
                rows.retain(|x| within(&x.issued_on))
            }
            if let Some(rows) = &mut p.assistance {
                rows.retain(|x| within(&x.paid_on))
            }
            if let Some(rows) = &mut p.transfusions {
                rows.retain(|x| {
                    within(
                        x.performed_on
                            .as_deref()
                            .or(x.due_on.as_deref())
                            .unwrap_or_default(),
                    )
                })
            }
            if let Some(rows) = &mut p.consultations {
                rows.retain(|x| within(x.completed_on.as_ref().unwrap_or(&x.scheduled_on)))
            }
            if let Some(rows) = &mut p.reports {
                rows.retain(|x| within(&x.test_date))
            }
            if let Some(rows) = &mut p.orders {
                rows.retain(|x| within(&x.due_on))
            }
            p.history.retain(|x| within(&x.effective_on));
            p.activity.retain(|x| within(&x.date));
            let clinical_ids: std::collections::HashSet<_> = p
                .transfusions
                .iter()
                .flatten()
                .flat_map(|r| &r.media_ids)
                .chain(p.assistance.iter().flatten().flat_map(|r| &r.media_ids))
                .chain(p.reports.iter().flatten().flat_map(|r| &r.media_ids))
                .chain(p.consultations.iter().flatten().flat_map(|r| &r.media_ids))
                .collect();
            p.documents.retain(|x| {
                if matches!(
                    x.purpose.as_str(),
                    "aid_receipt" | "slip" | "receipt" | "lab_report" | "prescription"
                ) {
                    return clinical_ids.contains(&x.id);
                }
                chrono::DateTime::parse_from_rfc3339(&x.created_at).is_ok_and(|d| {
                    within(&(d + chrono::Duration::hours(5)).date_naive().to_string())
                })
            });
        }
        _ => return Err(MISSING),
    }
    let mut out = Output {
        father_name,
        father_cnic,
        family_code,
        branding: crate::modules::administration::service::branding(s).await?.organization,
        as_of: today().to_string(),
        sections: p,
        copy: "full".into(),
        hidden: vec![],
    };
    if safe {
        donor_safe(&mut out);
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    #[test]
    fn viral_screening_names_are_recognised_and_others_are_not() {
        for name in [
            "Viral Screening",
            "HBsAg",
            "HBs Ag",
            "HBsAb",
            "HBs Ab",
            "Anti-HBs",
            "Anti HBs",
            "HBeAg",
            "HBe Ag",
            "HBcAb",
            "Anti-HBc",
            "HBeAb",
            "Anti-HBe",
            "Hep B",
            "Hep-C (rapid)",
            "Serum H.I.V.",
            "Anti H.C.V.",
            "Human immunodeficiency virus",
            "Anti-HCV",
            "HCV RNA",
            "HIV 1/2",
            "Anti-HIV",
            "HIV-1 antibody",
            "Hepatitis B surface antigen",
            "hbv dna",
        ] {
            assert!(super::is_viral_screening(name), "{name}");
        }
        for name in [
            "CBC",
            "Hb",
            "HbS",
            "HbA2",
            "HbF",
            "Serum Ferritin",
            "Hb Electrophoresis",
            "Archive panel",
            "Calcium & Endocrine",
        ] {
            assert!(!super::is_viral_screening(name), "{name}");
        }
    }
    #[test]
    fn recent_keeps_the_latest_entries_in_their_order_and_counts_all() {
        let mut rows = vec![
            "2024-03", "2026-01", "2023-01", "2025-06", "2026-01", "2022-09",
        ];
        assert_eq!(super::recent(&mut rows, 3, |x| x.to_string()), 6);
        assert_eq!(rows, vec!["2026-01", "2025-06", "2026-01"]);
        let mut few = vec!["b", "a"];
        assert_eq!(super::recent(&mut few, 3, |x| x.to_string()), 2);
        assert_eq!(few, vec!["b", "a"]);
    }
}
