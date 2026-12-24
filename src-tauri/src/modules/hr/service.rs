use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "hr";
use crate::modules::accounting::service as ledger;
use axum::Json;
use http::{Envelope, Filters};
async fn get_member(tx: &mut Tx<'_>, key: &str) -> Result<Staff> {
    let mut row = repo::directory(tx, Some(key)).await?.pop().ok_or(MISSING)?;
    row.media_ids = reg::clinical_ids(tx, MODULE, key).await?;
    Ok(row)
}
pub async fn member(s: &App, h: &HeaderMap, key: &str) -> Result<Staff> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    get_member(&mut tx, key).await
}
pub async fn members(s: &App, h: &HeaderMap, f: Filters) -> Result<Json<Envelope<Vec<Staff>>>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    let mut rows = repo::directory(&mut tx, None).await?;
    f.validate("q limit cursor sort status")?;
    let q = f.q.as_deref().unwrap_or_default().to_lowercase();
    rows.retain(|x| {
        f.status.as_ref().is_none_or(|s| s == &x.status)
            && format!("{} {} {}", x.name, x.phone, x.staff_code)
                .to_lowercase()
                .contains(&q)
    });
    f.order(&mut rows, Some("name"), |x| (&x.id, &x.created_at, &x.name))?;
    let mut page = f.page("member", rows, |x| &x.id)?;
    // Documents of the page's staff in one query.
    let ids: Vec<&str> = page.0.data.iter().map(|r| r.id.as_str()).collect();
    let mut media = reg::media_by_record(&mut tx, MODULE, &ids).await?;
    for r in &mut page.0.data {
        r.media_ids = media.remove(&r.id).unwrap_or_default();
    }
    Ok(page)
}
pub async fn add_member(s: &App, h: &HeaderMap, v: StaffInput) -> Result<Staff> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(row) = audit::original(&mut tx, &a.id, &key, "member", &v).await? {
        return Ok(row);
    }
    validate(&v)?;
    let code = repo::next_code(&mut tx).await?;
    repo::insert(&mut tx, &key, &a.id, &v, &code).await?;
    reg::clinical_link(&mut tx, MODULE, &key, &a, &v.media_ids).await?;
    let row = get_member(&mut tx, &key).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "member", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn edit_member(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
) -> Result<Staff> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_member(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    let mut data = serde_json::to_value(&old).map_err(|_| INTERNAL)?;
    data.as_object_mut().ok_or(INTERNAL)?.remove("staff_code");
    let (v, reason): (StaffInput, String) = http::correction(
        &data,
        patch,
        &[
            "name",
            "cnic",
            "phone",
            "address",
            "designation",
            "joined_on",
            "status",
            "base_paisa",
            "media_ids",
        ],
    )?;
    validate(&v)?;
    audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
    if v.joined_on > old.joined_on && repo::earlier(&mut tx, key, &v.joined_on).await? {
        return Err(CONFLICT);
    }
    reg::clinical_link(&mut tx, MODULE, key, &a, &v.media_ids).await?;
    repo::update(&mut tx, key, &v).await?;
    let row = get_member(&mut tx, key).await?;
    tx.commit().await?;
    Ok(row)
}

fn validate(v: &StaffInput) -> Result<()> {
    reg::event_date(&v.joined_on, "1900-01-01", true)?;
    if [&v.name, &v.designation, &v.address, &v.phone]
        .iter()
        .any(|s| s.trim().is_empty())
        || v.cnic.len() != 13
        || !v.cnic.bytes().all(|b| b.is_ascii_digit())
        || !matches!(v.status.as_str(), "active" | "on_leave" | "resigned")
        || !(0..=1_000_000_000_000).contains(&v.base_paisa)
        || v.media_ids.len() > 1
    {
        return Err(INVALID);
    }
    Ok(())
}
pub async fn attendance(s: &App, h: &HeaderMap, f: Filters) -> Result<Vec<Attendance>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    f.validate("month staff_id")?;
    repo::attendance(&mut tx, &f.period()?, f.staff_id.as_deref()).await
}
fn month(m: &str) -> Result<()> {
    let f = Filters {
        month: Some(m.into()),
        ..Default::default()
    };
    reg::event_date(&format!("{}-01", f.period()?), "1900-01-01", true)?;
    Ok(())
}
pub async fn mark(s: &App, h: &HeaderMap, v: AttendanceBatch) -> Result<Vec<Attendance>> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    month(&v.month)?;
    if repo::attendance_locked(&mut tx, &v.month).await? {
        return Err(Error(409, "ATTENDANCE_LOCKED"));
    }
    if v.entries.is_empty() {
        return Err(INVALID);
    }
    let mut seen = std::collections::HashSet::new();
    let old = repo::attendance(&mut tx, &v.month, None)
        .await?
        .into_iter()
        .map(|x| (x.id.clone(), x))
        .collect::<std::collections::HashMap<_, _>>();
    let mut rows = vec![];
    for e in &v.entries {
        if !ATTENDANCE_CODES.contains(&e.status.as_str())
            || !e.work_date.starts_with(&v.month)
            || !seen.insert((&e.staff_id, &e.work_date))
        {
            return Err(INVALID);
        }
        let m = get_member(&mut tx, &e.staff_id).await?;
        reg::event_date(&e.work_date, &m.joined_on, true)?;
        let row = repo::mark(&mut tx, &a.id, e).await?;
        if let Some(prior) = old.get(&row.id) {
            audit::change(&mut tx, &a.id, MODULE, &row.id, "attendance", prior).await?
        } else {
            audit::log(
                &mut tx,
                &a.id,
                MODULE,
                &row.id,
                "CREATE",
                Some("attendance"),
            )
            .await?
        }
        rows.push(row)
    }
    tx.commit().await?;
    Ok(rows)
}
/// Attendance marks. PH (public_holiday) and OFF (weekly_off) are not absences in the advisory
/// counts; salary amounts stay manual (owner decision D5: default until confirmed).
pub const ATTENDANCE_CODES: [&str; 6] = [
    "present",
    "absent",
    "paid_leave",
    "half_day",
    "public_holiday",
    "weekly_off",
];
/// The message staff see while a month is locked by its approved salary run.
pub fn lock_message(month: &str) -> String {
    format!(
        "Salary for {} is approved. Undo it to change attendance.",
        text::month(month)
    )
}
/// Per-staff attendance counts for a month (`GET /attendance/summary`), with the lock state, so
/// the screen shows labelled totals and stays read-only while the month is locked.
pub async fn summary(s: &App, h: &HeaderMap, f: Filters) -> Result<AttendanceSummary> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    f.validate("month")?;
    let month = f.period()?;
    month_summary(&mut tx, &month, reg::today()).await
}
pub async fn month_summary(
    tx: &mut Tx<'_>,
    month: &str,
    today: chrono::NaiveDate,
) -> Result<AttendanceSummary> {
    use chrono::{Datelike, NaiveDate};
    let first: NaiveDate = format!("{month}-01").parse().map_err(|_| INVALID)?;
    let last = first
        .checked_add_months(chrono::Months::new(1))
        .and_then(|d| d.pred_opt())
        .ok_or(INVALID)?;
    let weekly_off_day = crate::modules::administration::service::setting(tx, "weekly_off")
        .await?
        .unwrap_or_else(|| "none".into());
    let off = match weekly_off_day.as_str() {
        "monday" => Some(chrono::Weekday::Mon),
        "tuesday" => Some(chrono::Weekday::Tue),
        "wednesday" => Some(chrono::Weekday::Wed),
        "thursday" => Some(chrono::Weekday::Thu),
        "friday" => Some(chrono::Weekday::Fri),
        "saturday" => Some(chrono::Weekday::Sat),
        "sunday" => Some(chrono::Weekday::Sun),
        _ => None,
    };
    let counts = repo::month_counts(tx, month).await?;
    let marked: std::collections::HashSet<(String, String)> =
        repo::marked_days(tx, month).await?.into_iter().collect();
    let mut rows = vec![];
    for m in repo::directory(tx, None).await? {
        let Ok(joined) = m.joined_on.parse::<NaiveDate>() else {
            continue;
        };
        if joined > last {
            continue;
        }
        let mine: Vec<_> = counts.iter().filter(|c| c.0 == m.id).collect();
        let latest = mine.iter().map(|c| c.3.as_str()).max();
        let from = joined.max(first);
        let mut to = last.min(today);
        if m.status == "resigned" {
            // No resignation date is stored: count up to the last marked day of the month.
            match latest.and_then(|d| d.parse::<NaiveDate>().ok()) {
                Some(d) => to = to.min(d),
                None => continue,
            }
        }
        let count = |status: &str| {
            mine.iter()
                .filter(|c| c.1 == status)
                .map(|c| c.2)
                .sum::<i64>()
        };
        let mut unmarked = 0;
        let mut day = from;
        while day <= to {
            if Some(day.weekday()) != off && !marked.contains(&(m.id.clone(), day.to_string())) {
                unmarked += 1;
            }
            day = day.succ_opt().ok_or(INTERNAL)?;
        }
        rows.push(StaffAttendanceSummary {
            staff_id: m.id.clone(),
            name: m.name.clone(),
            staff_code: m.staff_code.clone(),
            from: from.to_string(),
            to: if to < from {
                from.to_string()
            } else {
                to.to_string()
            },
            present: count("present"),
            absent: count("absent"),
            paid_leave: count("paid_leave"),
            half_days: count("half_day"),
            public_holidays: count("public_holiday"),
            weekly_off: count("weekly_off"),
            unmarked_working_days: unmarked,
        });
    }
    let locked = repo::attendance_locked(tx, month).await?;
    Ok(AttendanceSummary {
        month: month.into(),
        locked,
        lock_message: locked.then(|| lock_message(month)),
        weekly_off_day,
        rows,
    })
}
/// Undo of an approved salary month (owner rule C3). Voids the payroll voucher through the
/// accounting service (append-only; the original voucher stays), soft deletes the run with the
/// reason, which unlocks the month's attendance and allows a new draft for the month. Audited in
/// the same transaction. Owner decision D4: default until confirmed. Super Admin only, reason
/// required, no time limit.
pub async fn undo(s: &App, h: &HeaderMap, key: &str, v: PayrollUndo) -> Result<PayrollRun> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    a.require_admin()?;
    let reason = v.reason.trim();
    if reason.is_empty() || reason.chars().count() > 500 {
        return Err(INVALID);
    }
    let old = get_run(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    if old.status != "approved" {
        return Err(CONFLICT);
    }
    if let Some(voucher) = repo::voucher_of(&mut tx, key).await? {
        if !old.voided {
            ledger::void_payroll(
                &mut tx,
                &a.id,
                &voucher,
                &format!("Salary approval undone: {reason}"),
            )
            .await?;
        }
    }
    repo::undo(&mut tx, key, &a.id, &old.updated_at, reason).await?;
    audit::status(
        &mut tx,
        &a.id,
        MODULE,
        key,
        &format!("Salary approval undone: {reason}"),
        &old,
    )
    .await?;
    let row = repo::runs_with_deleted(&mut tx, key)
        .await?
        .ok_or(MISSING)?;
    tx.commit().await?;
    Ok(row)
}
async fn get_run(tx: &mut Tx<'_>, key: &str) -> Result<PayrollRun> {
    let row = repo::runs(tx, Some(key)).await?.pop().ok_or(MISSING)?;
    Ok(row)
}
pub async fn run(s: &App, h: &HeaderMap, key: &str) -> Result<PayrollRun> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    get_run(&mut tx, key).await
}
pub async fn runs(s: &App, h: &HeaderMap, f: Filters) -> Result<Json<Envelope<Vec<PayrollRun>>>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    let mut rows = repo::runs(&mut tx, None).await?;
    f.validate("status month limit cursor sort")?;
    f.period()?;
    rows.retain(|x| {
        f.status.as_ref().is_none_or(|s| s == &x.status)
            && f.month.as_ref().is_none_or(|m| m == &x.month)
    });
    f.order(&mut rows, Some("date"), |x| {
        (&x.id, &x.created_at, &x.month)
    })?;

    f.page("run", rows, |x| &x.id)
}
pub async fn add_run(s: &App, h: &HeaderMap, v: PayrollRunInput) -> Result<PayrollRun> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(row) = audit::original(&mut tx, &a.id, &key, "run", &v).await? {
        return Ok(row);
    }
    month(&v.month)?;
    ledger::active_account(&mut tx, &v.account_id).await?;
    repo::draft(&mut tx, &a.id, &key, &v).await?;
    let mut any = false;
    // A member who resigned is still paid for a month in which they have attendance marks
    // (AG 4.4), as the month's attendance summary already counts them.
    let marked = repo::marked_in(&mut tx, &v.month).await?;
    for m in repo::directory(&mut tx, None).await?.iter().filter(|x| {
        (x.status != "resigned" || marked.contains(&x.id)) && x.joined_on[..7] <= v.month[..]
    }) {
        let item = repo::snapshot(&mut tx, &a.id, &key, m).await?;
        audit::log(
            &mut tx,
            &a.id,
            MODULE,
            &item,
            "CREATE",
            Some("salary snapshot"),
        )
        .await?;
        any = true
    }
    if !any {
        return Err(Error(422, "RULE_VIOLATION"));
    }
    let row = get_run(&mut tx, &key).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "run", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn items(s: &App, h: &HeaderMap, key: &str) -> Result<Vec<PayrollItem>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    get_run(&mut tx, key).await?;
    repo::items(&mut tx, Some(key), None).await
}
async fn item(tx: &mut Tx<'_>, key: &str) -> Result<PayrollItem> {
    repo::items(tx, None, Some(key)).await?.pop().ok_or(MISSING)
}
pub async fn adjust(s: &App, h: &HeaderMap, key: &str, v: Adjustment) -> Result<PayrollItem> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = item(&mut tx, key).await?;
    if get_run(&mut tx, &old.run_id).await?.status != "draft" {
        return Err(CONFLICT);
    }
    http::revision(h, &old.updated_at)?;
    if [v.allowance_paisa, v.deduction_paisa, v.advance_paisa]
        .iter()
        .any(|x| !(0..=1_000_000_000_000i64).contains(x))
        || old.base_paisa + v.allowance_paisa < v.deduction_paisa + v.advance_paisa
    {
        return Err(INVALID);
    }
    repo::adjust(&mut tx, &old, &v).await?;
    audit::change(&mut tx, &a.id, MODULE, key, "payroll adjustment", &old).await?;
    audit::log(
        &mut tx,
        &a.id,
        MODULE,
        &old.run_id,
        "UPDATE",
        Some("item changed"),
    )
    .await?;
    let row = item(&mut tx, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn approve(s: &App, h: &HeaderMap, key: &str, v: Approval) -> Result<PayrollRun> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = get_run(&mut tx, key).await?;
    if !v.confirmation {
        return Err(INVALID);
    }
    if old.status != "draft" {
        return Err(CONFLICT);
    }
    http::revision(h, &old.updated_at)?;
    ledger::positive(
        repo::items(&mut tx, Some(key), None)
            .await?
            .iter()
            .map(|x| x.net_paisa)
            .sum(),
    )?;
    repo::approve(&mut tx, key, &a.id).await?;
    ledger::post_link(&mut tx, &a, key, &reg::today().to_string(), true).await?;
    audit::log(
        &mut tx,
        &a.id,
        MODULE,
        key,
        "STATUS_CHANGE",
        Some("approved and posted"),
    )
    .await?;
    let row = get_run(&mut tx, key).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn sheet(
    s: &App,
    h: &HeaderMap,
    key: &str,
    slip: bool,
) -> Result<(PayrollRun, Vec<PayrollItem>)> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    if slip {
        let i = item(&mut tx, key).await?;
        Ok((get_run(&mut tx, &i.run_id).await?, vec![i]))
    } else {
        Ok((
            get_run(&mut tx, key).await?,
            repo::items(&mut tx, Some(key), None).await?,
        ))
    }
}
