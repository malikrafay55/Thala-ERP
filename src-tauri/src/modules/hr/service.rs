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
    for r in &mut rows {
        r.media_ids = reg::clinical_ids(&mut tx, MODULE, &r.id).await?;
    }
    f.order(&mut rows, Some("name"), |x| (&x.id, &x.created_at, &x.name))?;
    f.page("member", rows, |x| &x.id)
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
        if !matches!(
            e.status.as_str(),
            "present" | "absent" | "paid_leave" | "half_day"
        ) || !e.work_date.starts_with(&v.month)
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
    for m in repo::directory(&mut tx, None)
        .await?
        .iter()
        .filter(|x| x.status != "resigned" && x.joined_on[..7] <= v.month[..])
    {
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
