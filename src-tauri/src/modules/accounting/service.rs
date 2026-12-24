use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "accounting";
/// Audit reason when adding a name that a retired record holds brings that record back.
/// Adding under the name of a retired account or expense category with other settings (another
/// account kind, classification or Zakat setting). The retired record keeps its history and its
/// settings; staff rename the new one or change the retired one after bringing it back.
pub const RETIRED_DIFFERENT: Error = Error(409, "RETIRED_DIFFERENT");
pub const REVIVED: &str = "Added again under the same name: the retired record was brought back";
pub async fn accounts(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
) -> Result<Vec<LedgerAccount>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::accounts(tx, key).await?;
    Ok(rows)
}
pub async fn one_accounts(tx: &mut Tx<'_>, a: &auth::Actor, key: &str) -> Result<LedgerAccount> {
    accounts(tx, a, Some(key)).await?.pop().ok_or(MISSING)
}
pub async fn create_accounts(
    s: &App,
    h: &HeaderMap,
    v: LedgerAccountInput,
) -> Result<LedgerAccount> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(original) = audit::original(&mut tx, &a.id, &key, "accounts", &v).await? {
        return Ok(original);
    }
    validate_accounts(&mut tx, &v).await?;
    let id = match repo::revive_accounts(&mut tx, &v).await? {
        Some(old) => {
            audit::log(&mut tx, &a.id, MODULE, &old, "RESTORE", Some(REVIVED)).await?;
            old
        }
        None if repo::retired_account_named(&mut tx, &v.name).await? => {
            return Err(RETIRED_DIFFERENT)
        }
        None => {
            repo::insert_accounts(&mut tx, &key, &a.id, &v).await?;
            key.clone()
        }
    };
    let row = one_accounts(&mut tx, &a, &id).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "accounts", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn edit_accounts(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
    retire: bool,
) -> Result<LedgerAccount> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = one_accounts(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    let row = if retire {
        let reason: Retire = serde_json::from_value(patch).map_err(|_| INVALID)?;
        guard_accounts(&mut tx, &old, None).await?;
        audit::change(&mut tx, &a.id, MODULE, key, &reason.reason, &old).await?;
        repo::retire_accounts(&mut tx, key).await?
    } else {
        let (v, reason): (LedgerAccountInput, String) =
            http::correction(&old, patch, &["name", "kind"])?;
        validate_accounts(&mut tx, &v).await?;
        guard_accounts(&mut tx, &old, Some(&v)).await?;
        audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
        repo::update_accounts(&mut tx, key, &v).await?;
        one_accounts(&mut tx, &a, key).await?
    };
    tx.commit().await?;
    Ok(row)
}

pub async fn expense_categories(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: Option<&str>,
) -> Result<Vec<ExpenseCategory>> {
    rbac::check(&a.grants, MODULE, false)?;
    let rows = repo::expense_categories(tx, key).await?;
    Ok(rows)
}
pub async fn one_expense_categories(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    key: &str,
) -> Result<ExpenseCategory> {
    expense_categories(tx, a, Some(key))
        .await?
        .pop()
        .ok_or(MISSING)
}
pub async fn create_expense_categories(
    s: &App,
    h: &HeaderMap,
    v: ExpenseCategoryInput,
) -> Result<ExpenseCategory> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(original) = audit::original(&mut tx, &a.id, &key, "expense_categories", &v).await? {
        return Ok(original);
    }
    validate_expense_categories(&mut tx, &v).await?;
    let id = match repo::revive_expense_categories(&mut tx, &v).await? {
        Some(old) => {
            audit::log(&mut tx, &a.id, MODULE, &old, "RESTORE", Some(REVIVED)).await?;
            old
        }
        None if repo::retired_expense_category_named(&mut tx, &v.name).await? => {
            return Err(RETIRED_DIFFERENT)
        }
        None => {
            repo::insert_expense_categories(&mut tx, &key, &a.id, &v).await?;
            key.clone()
        }
    };
    let row = one_expense_categories(&mut tx, &a, &id).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "expense_categories", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn edit_expense_categories(
    s: &App,
    h: &HeaderMap,
    key: &str,
    patch: serde_json::Value,
    retire: bool,
) -> Result<ExpenseCategory> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let old = one_expense_categories(&mut tx, &a, key).await?;
    http::revision(h, &old.updated_at)?;
    let row = if retire {
        let reason: Retire = serde_json::from_value(patch).map_err(|_| INVALID)?;
        guard_expense_categories(&mut tx, &old, None).await?;
        audit::change(&mut tx, &a.id, MODULE, key, &reason.reason, &old).await?;
        repo::retire_expense_categories(&mut tx, key).await?
    } else {
        let (v, reason): (ExpenseCategoryInput, String) =
            http::correction(&old, patch, &["name", "classification", "zakat_allowed"])?;
        validate_expense_categories(&mut tx, &v).await?;
        guard_expense_categories(&mut tx, &old, Some(&v)).await?;
        audit::change(&mut tx, &a.id, MODULE, key, &reason, &old).await?;
        repo::update_expense_categories(&mut tx, key, &v).await?;
        one_expense_categories(&mut tx, &a, key).await?
    };
    tx.commit().await?;
    Ok(row)
}

async fn validate_accounts(_tx: &mut Tx<'_>, v: &LedgerAccountInput) -> Result<()> {
    if v.name.trim().is_empty()
        || v.name.trim() != v.name
        || !matches!(v.kind.as_str(), "cash_in_hand" | "bank")
    {
        return Err(INVALID);
    }
    Ok(())
}
async fn guard_accounts(
    tx: &mut Tx<'_>,
    old: &LedgerAccount,
    new: Option<&LedgerAccountInput>,
) -> Result<()> {
    if new.is_none_or(|v| v.kind != old.kind) && repo::account_used(tx, &old.id).await? {
        return Err(CONFLICT);
    }
    Ok(())
}
async fn validate_expense_categories(_tx: &mut Tx<'_>, v: &ExpenseCategoryInput) -> Result<()> {
    if v.name.trim().is_empty()
        || v.name.trim() != v.name
        || !matches!(v.classification.as_str(), "patient" | "administrative")
    {
        return Err(INVALID);
    }
    if v.classification == "administrative" && v.zakat_allowed
        || v.classification == "patient"
            && matches!(
                v.name.to_lowercase().as_str(),
                "salary" | "salaries" | "rent" | "utilities" | "office utilities" | "payroll"
            )
    {
        return Err(Error(422, "RULE_VIOLATION"));
    }
    Ok(())
}
async fn guard_expense_categories(
    tx: &mut Tx<'_>,
    old: &ExpenseCategory,
    new: Option<&ExpenseCategoryInput>,
) -> Result<()> {
    if matches!(
        old.name.as_str(),
        "Salaries" | "Rent" | "Utilities" | "Fuel/Generator" | "Office Supplies"
    ) && new.is_none_or(|v| v.name != old.name || v.classification != "administrative")
    {
        return Err(CONFLICT);
    }
    if old.name == "Patient Support"
        && new.is_none_or(|v| v.name != old.name || v.classification != "patient")
    {
        return Err(CONFLICT);
    }
    if repo::category_used(tx, &old.id).await?
        && new.is_none_or(|v| v.classification != old.classification || old.name != v.name)
    {
        return Err(CONFLICT);
    }
    Ok(())
}
pub async fn payment_accounts(s: &App, h: &HeaderMap) -> Result<Vec<PaymentAccount>> {
    let mut tx = s.db.begin().await?;
    let a = auth::actor(&mut tx, h, s).await?;
    if !["aid", "donations", "hr"]
        .iter()
        .any(|m| rbac::check(&a.grants, m, true).is_ok())
    {
        return Err(DENIED);
    }
    Ok(repo::accounts(&mut tx, None)
        .await?
        .into_iter()
        .map(|r| PaymentAccount {
            id: r.id,
            name: r.name,
            kind: r.kind,
        })
        .collect())
}
pub async fn check_payment(tx: &mut Tx<'_>, account: &str, method: &str) -> Result<()> {
    let row = repo::accounts(tx, Some(account))
        .await?
        .pop()
        .ok_or(INVALID)?;
    if (method == "cash") != (row.kind == "cash_in_hand") {
        return Err(Error(422, "RULE_VIOLATION"));
    }
    Ok(())
}
pub async fn aid_postings(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    ids: &[&str],
) -> Result<std::collections::HashMap<String, (Option<String>, bool)>> {
    rbac::check(&a.grants, "aid", false)?;
    let numbers = rbac::check(&a.grants, MODULE, false).is_ok();
    Ok(repo::postings(tx, ids)
        .await?
        .into_iter()
        .map(|(id, number, voided)| (id, (numbers.then_some(number), voided)))
        .collect())
}
pub async fn post_aid(tx: &mut Tx<'_>, a: &auth::Actor, aid: &str) -> Result<()> {
    rbac::check(&a.grants, "aid", true)?;
    let v = repo::expense(tx, aid, &a.id).await?;
    let category = repo::support_category(tx).await?;
    if category.classification != "patient" || v.fund == "zakat" && !category.zakat_allowed {
        return Err(Error(422, "RULE_VIOLATION"));
    }
    let year: i32 = v
        .paid_on
        .get(..4)
        .ok_or(INVALID)?
        .parse()
        .map_err(|_| INVALID)?;
    let (counter, n) = repo::next(tx, year, &a.id).await?;
    audit::log(
        tx,
        &a.id,
        MODULE,
        &counter,
        if n == 1 { "CREATE" } else { "UPDATE" },
        Some("expense sequence"),
    )
    .await?;
    let key = repo::post(
        tx,
        &a.id,
        aid,
        &v,
        &category.id,
        &format!("EXP-{year:04}-{n:04}"),
    )
    .await?;
    audit::log(
        tx,
        &a.id,
        MODULE,
        &key,
        "CREATE",
        Some("linked patient assistance"),
    )
    .await
}
use crate::modules::registration::service as reg;
use axum::Json;
use http::{Envelope, Filters};
pub async fn number(tx: &mut Tx<'_>, actor: &str, prefix: &str, date: &str) -> Result<String> {
    let year = date.get(..4).ok_or(INVALID)?.parse().map_err(|_| INVALID)?;
    let (counter, n) = repo::sequence(tx, prefix, year, actor).await?;
    audit::log(
        tx,
        actor,
        MODULE,
        &counter,
        if n == 1 { "CREATE" } else { "UPDATE" },
        Some(prefix),
    )
    .await?;
    Ok(format!("{prefix}-{year:04}-{n:04}"))
}
pub async fn post_link(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    source: &str,
    date: &str,
    payroll: bool,
) -> Result<()> {
    let module = if payroll { "hr" } else { "donations" };
    rbac::check(&a.grants, module, true)?;
    let n = number(tx, &a.id, if payroll { "EXP" } else { "INC" }, date).await?;
    let key = repo::linked_post(tx, &a.id, source, &n, date, payroll).await?;
    audit::log(tx, &a.id, MODULE, &key, "CREATE", Some(module)).await
}

pub async fn active_account(tx: &mut Tx<'_>, key: &str) -> Result<()> {
    repo::accounts(tx, Some(key)).await?.pop().ok_or(INVALID)?;
    Ok(())
}
/// Largest whole-paisa amount a JSON number carries exactly (2^53 - 1).
pub const SAFE_PAISA: i64 = 9_007_199_254_740_991;
/// Adds paisa without wrapping and refuses a total that a client could not hold exactly.
pub fn add_paisa(total: i64, n: i64) -> Result<i64> {
    total
        .checked_add(n)
        .filter(|t| (-SAFE_PAISA..=SAFE_PAISA).contains(t))
        .ok_or(Error(422, "AMOUNT_RANGE"))
}
pub fn positive(n: i64) -> Result<()> {
    if !(1..=1_000_000_000_000).contains(&n) {
        return Err(INVALID);
    }
    Ok(())
}
pub fn fund(f: &str) -> Result<()> {
    if !matches!(f, "zakat" | "general" | "sadaqah") {
        return Err(INVALID);
    }
    Ok(())
}
async fn get_voucher(tx: &mut Tx<'_>, key: &str) -> Result<Voucher> {
    let mut row = repo::ledger(tx, Some(key)).await?.pop().ok_or(MISSING)?;
    row.media_ids = reg::clinical_ids(tx, MODULE, key).await?;
    Ok(row)
}
pub async fn voucher(s: &App, h: &HeaderMap, key: &str) -> Result<Voucher> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    get_voucher(&mut tx, key).await
}
pub async fn vouchers(s: &App, h: &HeaderMap, f: Filters) -> Result<Json<Envelope<Vec<Voucher>>>> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    f.validate("account_id category_id fund from to limit cursor sort")?;
    if let Some(v) = &f.fund {
        fund(v)?
    }
    let page = http::SeekPage::new(s, &a, "voucher", &f)?;
    let rows = repo::ledger_page(&mut tx, &f, &page).await?;
    let mut out = page.finish(rows, |r| (&r.id, &r.created_at, &r.posted_on))?;
    let ids = out.data.iter().map(|r| r.id.as_str()).collect::<Vec<_>>();
    let mut media = reg::media_by_record(&mut tx, MODULE, &ids).await?;
    for r in &mut out.data {
        r.media_ids = media.remove(&r.id).unwrap_or_default();
    }
    Ok(out)
}
pub async fn add_voucher(s: &App, h: &HeaderMap, v: VoucherInput) -> Result<Voucher> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(row) = audit::original(&mut tx, &a.id, &key, "voucher", &v).await? {
        return Ok(row);
    }
    reg::event_date(&v.posted_on, "1900-01-01", true)?;
    positive(v.amount_paisa)?;
    fund(&v.fund)?;
    if v.payee.trim().is_empty() {
        return Err(INVALID);
    }
    active_account(&mut tx, &v.account_id).await?;
    let c = one_expense_categories(&mut tx, &a, &v.category_id).await?;
    if v.fund == "zakat" && (!c.zakat_allowed || c.classification != "patient") {
        return Err(Error(422, "RULE_VIOLATION"));
    }
    let n = number(&mut tx, &a.id, "EXP", &v.posted_on).await?;
    repo::manual(&mut tx, &a.id, &key, &n, &v).await?;
    reg::clinical_link(&mut tx, MODULE, &key, &a, &v.media_ids).await?;
    let row = get_voucher(&mut tx, &key).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "voucher", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn void_voucher(s: &App, h: &HeaderMap, key: &str, v: VoidInput) -> Result<VoucherVoid> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    if a.grants.get(MODULE).map(String::as_str) != Some("full_void") {
        return Err(DENIED);
    }
    let old = get_voucher(&mut tx, key).await?;
    http::revision(h, &old.updated_at)?;
    if v.reason.trim().is_empty() {
        return Err(INVALID);
    }
    if old.payroll_id.is_some() || old.void_reason.is_some() {
        return Err(CONFLICT);
    }
    let row = if old.kind.starts_with("transfer_") {
        if !a.admin {
            return Err(DENIED);
        }
        repo::reverse_transfer(&mut tx, &a.id, key, v.reason.trim()).await?
    } else {
        repo::reverse(&mut tx, &a.id, key, v.reason.trim()).await?
    };
    audit::log(&mut tx, &a.id, MODULE, key, "VOID", Some(&row.reason)).await?;
    tx.commit().await?;
    Ok(row)
}
/// Voids an approved salary run's voucher when its approval is undone (internal path; the cash
/// book void route keeps refusing payroll vouchers). Appends the reversal, keeps the original.
pub(crate) async fn void_payroll(
    tx: &mut Tx<'_>,
    actor: &str,
    voucher: &str,
    reason: &str,
) -> Result<()> {
    let row = repo::reverse(tx, actor, voucher, reason).await?;
    audit::log(tx, actor, MODULE, voucher, "VOID", Some(&row.reason)).await
}
pub async fn balances(s: &App, h: &HeaderMap, f: Filters) -> Result<Vec<Balance>> {
    let (mut tx, _) = auth::access(s, h, MODULE, false).await?;
    f.validate("as_of")?;
    let d = f.as_of.unwrap_or_else(|| reg::today().to_string());
    reg::event_date(&d, "1900-01-01", false)?;
    repo::balances(&mut tx, &d).await
}
use std::collections::BTreeMap;
pub async fn financial(tx: &mut Tx<'_>, a: &auth::Actor, f: &Filters) -> Result<Vec<Voucher>> {
    rbac::check(&a.grants, MODULE, false)?;
    f.validate("month format account_id category_id fund")?;
    if let Some(v) = &f.fund {
        fund(v)?
    }
    let month = f.period()?;
    repo::financial(tx, &month, f).await
}
pub async fn summary(
    tx: &mut Tx<'_>,
    a: &auth::Actor,
    f: &Filters,
) -> Result<BTreeMap<String, i64>> {
    rbac::check(&a.grants, "donations", false)?;
    f.validate("month")?;
    let mut totals = BTreeMap::from([("Donations".to_owned(), 0i64), ("Expenses".to_owned(), 0)]);
    for x in financial(tx, a, f).await? {
        let total = totals
            .entry(if x.kind == "income" {
                "Donations".into()
            } else {
                "Expenses".into()
            })
            .or_default();
        *total = add_paisa(*total, x.amount_paisa)?;
    }
    for b in repo::balances(tx, &format!("{}-31", f.period()?)).await? {
        let total = totals
            .entry(format!("{} Balance", title_case(&b.fund)))
            .or_default();
        *total = add_paisa(*total, b.balance_paisa)?;
    }
    Ok(totals
        .into_iter()
        .map(|(k, v)| (format!("{k} (PKR)"), v))
        .collect())
}
/// "zakat" -> "Zakat" for dashboard KPI titles.
fn title_case(fund: &str) -> String {
    let mut c = fund.chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

pub async fn transfer(s: &App, h: &HeaderMap, v: TransferInput) -> Result<Voucher> {
    let (mut tx, a) = auth::access(s, h, MODULE, true).await?;
    let key = http::key(h)?;
    if let Some(row) = audit::original(&mut tx, &a.id, &key, "transfer", &v).await? {
        return Ok(row);
    }
    reg::event_date(&v.transfer_date, "1900-01-01", true)?;
    fund(&v.fund_type)?;
    let (whole, fraction) = v.amount_pkr.split_once('.').unwrap_or((&v.amount_pkr, ""));
    if whole.is_empty()
        || fraction.len() > 2
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|c| c.is_ascii_digit())
        || v.from_account_id == v.to_account_id
    {
        return Err(INVALID);
    }
    let amount = format!("{whole}{fraction:0<2}")
        .parse::<i64>()
        .map_err(|_| INVALID)?;
    positive(amount)?;
    active_account(&mut tx, &v.from_account_id).await?;
    active_account(&mut tx, &v.to_account_id).await?;
    for date in [&v.transfer_date, &reg::today().to_string()] {
        if !repo::balances(&mut tx, date).await?.iter().any(|b| {
            b.account_id == v.from_account_id && b.fund == v.fund_type && b.balance_paisa >= amount
        }) {
            return Err(Error(422, "INSUFFICIENT_BALANCE"));
        }
    }
    let n = number(&mut tx, &a.id, "TRF", &v.transfer_date).await?;
    repo::transfer(&mut tx, &a.id, &key, &n, &v, amount).await?;
    let row = get_voucher(&mut tx, &key).await?;
    audit::created_record(&mut tx, &a.id, MODULE, &key, "transfer", &v, &row).await?;
    tx.commit().await?;
    Ok(row)
}

#[test]
fn paisa_totals_never_wrap_or_leave_the_exact_client_range() {
    assert_eq!(add_paisa(0, -1).unwrap(), -1);
    assert_eq!(add_paisa(SAFE_PAISA - 1, 1).unwrap(), SAFE_PAISA);
    assert_eq!(add_paisa(-SAFE_PAISA + 1, -1).unwrap(), -SAFE_PAISA);
    for (a, b) in [
        (SAFE_PAISA, 1),
        (-SAFE_PAISA, -1),
        (i64::MAX, 1),
        (i64::MIN, -1),
        (0, i64::MAX),
    ] {
        assert_eq!(add_paisa(a, b).unwrap_err().1, "AMOUNT_RANGE");
    }
}
