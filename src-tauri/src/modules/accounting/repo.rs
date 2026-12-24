use super::models::*;
use crate::core::{error::*, *};
pub async fn accounts(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<LedgerAccount>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT m.* FROM accounts m WHERE m.deleted_at IS NULL AND {}  ORDER BY m.name,m.id",
        only("m.id", 1, key)
    )))
    .bind(key)
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn insert_accounts(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &LedgerAccountInput,
) -> Result<()> {
    sqlx::query("INSERT INTO accounts(id,created_at,updated_at,created_by,name,kind) VALUES(?1,?2,?2,?3,?4,?5)").bind(key).bind(now()).bind(actor).bind(&v.name).bind(&v.kind).execute(&mut **tx).await?;
    Ok(())
}
pub async fn update_accounts(tx: &mut Tx<'_>, key: &str, v: &LedgerAccountInput) -> Result<()> {
    sqlx::query("UPDATE accounts SET updated_at=?,name=?,kind=? WHERE id=?")
        .bind(now())
        .bind(&v.name)
        .bind(&v.kind)
        .bind(key)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
pub async fn retire_accounts(tx: &mut Tx<'_>, key: &str) -> Result<LedgerAccount> {
    Ok(
        sqlx::query_as("UPDATE accounts SET deleted_at=?1,updated_at=?1 WHERE id=?2 RETURNING *")
            .bind(now())
            .bind(key)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn expense_categories(
    tx: &mut Tx<'_>,
    key: Option<&str>,
) -> Result<Vec<ExpenseCategory>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT m.* FROM expense_categories m WHERE m.deleted_at IS NULL AND {}  ORDER BY m.name,m.id", only("m.id", 1, key)))).bind(key).fetch_all(&mut **tx).await?)
}
pub async fn insert_expense_categories(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &ExpenseCategoryInput,
) -> Result<()> {
    sqlx::query("INSERT INTO expense_categories(id,created_at,updated_at,created_by,name,classification,zakat_allowed) VALUES(?1,?2,?2,?3,?4,?5,?6)").bind(key).bind(now()).bind(actor).bind(&v.name).bind(&v.classification).bind(v.zakat_allowed).execute(&mut **tx).await?;
    Ok(())
}
pub async fn update_expense_categories(
    tx: &mut Tx<'_>,
    key: &str,
    v: &ExpenseCategoryInput,
) -> Result<()> {
    sqlx::query("UPDATE expense_categories SET updated_at=?,name=?,classification=?,zakat_allowed=? WHERE id=?").bind(now()).bind(&v.name).bind(&v.classification).bind(v.zakat_allowed).bind(key).execute(&mut **tx).await?;
    Ok(())
}
pub async fn retire_expense_categories(tx: &mut Tx<'_>, key: &str) -> Result<ExpenseCategory> {
    Ok(sqlx::query_as(
        "UPDATE expense_categories SET deleted_at=?1,updated_at=?1 WHERE id=?2 RETURNING *",
    )
    .bind(now())
    .bind(key)
    .fetch_one(&mut **tx)
    .await?)
}
pub async fn account_used(tx: &mut Tx<'_>, key: &str) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM transfer_entries WHERE account_id=?1 UNION ALL SELECT 1 FROM patient_financial_assistance WHERE account_id=?1 UNION ALL SELECT 1 FROM accounting_vouchers WHERE account_id=?1 UNION ALL SELECT 1 FROM donations WHERE account_id=?1 UNION ALL SELECT 1 FROM payroll_runs WHERE account_id=?1)").bind(key).fetch_one(&mut **tx).await?)
}
pub async fn category_used(tx: &mut Tx<'_>, key: &str) -> Result<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounting_vouchers WHERE category_id=?)")
            .bind(key)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn support_category(tx: &mut Tx<'_>) -> Result<ExpenseCategory> {
    Ok(sqlx::query_as(
        "SELECT * FROM expense_categories WHERE name='Patient Support' AND deleted_at IS NULL",
    )
    .fetch_one(&mut **tx)
    .await?)
}
pub async fn postings(tx: &mut Tx<'_>, ids: &[&str]) -> Result<Vec<(String, String, bool)>> {
    Ok(sqlx::query_as("SELECT v.aid_id,v.voucher_no,z.id IS NOT NULL FROM accounting_vouchers v
        LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE v.aid_id IN (SELECT value FROM json_each(?))")
        .bind(serde_json::to_string(ids).map_err(|_| INTERNAL)?).fetch_all(&mut **tx).await?)
}
pub async fn expense(tx: &mut Tx<'_>, aid: &str, actor: &str) -> Result<Expense> {
    Ok(sqlx::query_as("SELECT paid_on,account_id,amount_paisa,recipient,fund FROM patient_financial_assistance WHERE id=? AND created_by=? AND auto_post=1 AND deleted_at IS NULL").bind(aid).bind(actor).fetch_one(&mut **tx).await?)
}
pub async fn next(tx: &mut Tx<'_>, year: i32, actor: &str) -> Result<(String, i64)> {
    Ok(sqlx::query_as("INSERT INTO code_counters(id,created_at,updated_at,created_by,prefix,year,last_number) VALUES(?1,?2,?2,?3,'EXP',?4,1) ON CONFLICT(prefix,year) DO UPDATE SET updated_at=excluded.updated_at,last_number=last_number+1 RETURNING id,last_number").bind(id()).bind(now()).bind(actor).bind(year).fetch_one(&mut **tx).await?)
}
pub async fn post(
    tx: &mut Tx<'_>,
    actor: &str,
    aid: &str,
    v: &Expense,
    category: &str,
    number: &str,
) -> Result<String> {
    let key = id();
    sqlx::query("INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,account_id,fund,amount_paisa,category_id,payee,aid_id) VALUES(?1,?2,?2,?3,?4,?5,'expense',?6,?7,?8,?9,?10,?11)").bind(&key).bind(now()).bind(actor).bind(number).bind(&v.paid_on).bind(&v.account_id).bind(&v.fund).bind(v.amount_paisa).bind(category).bind(&v.recipient).bind(aid).execute(&mut **tx).await?;
    Ok(key)
}
/// Cash book rows: vouchers and both sides of each transfer. `{voucher}` and `{entry}` are the
/// conditions from `only` on bound parameter ?1 (one entry by id, or every entry).
const LEDGER:&str="SELECT v.id,v.created_at,v.updated_at,v.created_by,v.voucher_no,v.posted_on,v.kind,v.account_id,v.fund,v.amount_paisa,v.category_id,coalesce(v.payee,(SELECT d.name FROM donations n JOIN financial_donors d ON d.id=n.donor_id WHERE n.id=v.donation_id)) payee,v.notes,v.donation_id,v.aid_id,v.payroll_id,a.name account,c.name category,z.reason void_reason,z.created_at voided_at FROM accounting_vouchers v LEFT JOIN accounts a ON v.account_id=a.id LEFT JOIN expense_categories c ON c.id=v.category_id LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE {voucher} UNION ALL SELECT e.id,t.created_at,t.updated_at,t.created_by,t.voucher_no,t.posted_on,e.kind,e.account_id,t.fund,t.amount_paisa,NULL,CASE WHEN e.kind='transfer_out' THEN 'To ' ELSE 'From ' END||b.name,t.notes,NULL,NULL,NULL,a.name,NULL,z.reason,z.created_at FROM transfer_entries e JOIN transfers t ON t.id=e.transfer_id JOIN accounts a ON a.id=e.account_id JOIN accounts b ON b.id=e.other_id LEFT JOIN transfer_voids z ON z.voucher_id=t.id WHERE {entry}";
fn ledger_sql(key: Option<&str>) -> String {
    LEDGER
        .replace("{voucher}", &only("v.id", 1, key))
        .replace("{entry}", &only("e.id", 1, key))
}
pub async fn ledger(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<Voucher>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{} ORDER BY 6 DESC,2 DESC,1",
        ledger_sql(key)
    )))
    .bind(key)
    .fetch_all(&mut **tx)
    .await?)
}
/// Posted vouchers of `month` (YYYY-MM) that count as income or spending: no transfers,
/// no voided vouchers and no non-cash entries, optionally of one account, category or fund.
/// Filtered in SQL, oldest first (posted_on, created_at, id descending).
pub async fn financial(tx: &mut Tx<'_>, month: &str, f: &http::Filters) -> Result<Vec<Voucher>> {
    let vouchers = LEDGER
        .split(" UNION ALL ")
        .next()
        .unwrap_or_default()
        .replace(
            "{voucher}",
            "v.posted_on BETWEEN ?1||'-01' AND ?1||'-31' AND z.reason IS NULL AND v.kind<>'noncash'
             AND v.kind NOT LIKE 'transfer%' AND (?2 IS NULL OR v.account_id=?2)
             AND (?3 IS NULL OR v.category_id=?3) AND (?4 IS NULL OR v.fund=?4)",
        );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{vouchers} ORDER BY 6,2,1 DESC"
    )))
    .bind(month)
    .bind(&f.account_id)
    .bind(&f.category_id)
    .bind(&f.fund)
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn ledger_page(
    tx: &mut Tx<'_>,
    f: &http::Filters,
    page: &http::SeekPage,
) -> Result<Vec<Voucher>> {
    let stamp = if page.date_order {
        "posted_on"
    } else {
        "created_at"
    };
    let sql = format!(
        "SELECT * FROM ({}) WHERE (?2 IS NULL OR account_id=?2)
        AND (?3 IS NULL OR category_id=?3) AND (?4 IS NULL OR fund=?4)
        AND (?5 IS NULL OR posted_on>=?5) AND (?6 IS NULL OR posted_on<=?6)
        AND (?7 IS NULL OR {stamp}<?7 OR ({stamp}=?7 AND id>?8))
        ORDER BY {stamp} DESC,id LIMIT ?9",
        ledger_sql(None)
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(Option::<&str>::None)
        .bind(&f.account_id)
        .bind(&f.category_id)
        .bind(&f.fund)
        .bind(&f.from)
        .bind(&f.to)
        .bind(page.after.as_ref().map(|x| &x.0))
        .bind(page.after.as_ref().map(|x| &x.1))
        .bind((page.limit + 1) as i64)
        .fetch_all(&mut **tx)
        .await?)
}
pub async fn reverse(tx: &mut Tx<'_>, actor: &str, key: &str, reason: &str) -> Result<VoucherVoid> {
    Ok(sqlx::query_as("INSERT INTO voucher_voids(id,created_at,updated_at,created_by,voucher_id,reason) VALUES(?1,?2,?2,?3,?4,?5) RETURNING *").bind(id()).bind(now()).bind(actor).bind(key).bind(reason).fetch_one(&mut **tx).await?)
}
pub async fn manual(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    number: &str,
    v: &VoucherInput,
) -> Result<()> {
    sqlx::query("INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,account_id,fund,amount_paisa,category_id,payee,notes) VALUES(?1,?2,?2,?3,?4,?5,'expense',?6,?7,?8,?9,?10,?11)").bind(key).bind(now()).bind(actor).bind(number).bind(&v.posted_on).bind(&v.account_id).bind(&v.fund).bind(v.amount_paisa).bind(&v.category_id).bind(&v.payee).bind(&v.notes).execute(&mut **tx).await?;
    Ok(())
}
pub async fn linked_post(
    tx: &mut Tx<'_>,
    actor: &str,
    source: &str,
    number: &str,
    day: &str,
    payroll: bool,
) -> Result<String> {
    let key = id();
    let sql = if payroll {
        "INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,account_id,fund,amount_paisa,category_id,payee,payroll_id) SELECT ?1,?2,?2,?3,?4,?6,'expense',r.account_id,'general',(SELECT sum(net_paisa) FROM payroll_items WHERE run_id=r.id AND deleted_at IS NULL),c.id,'Payroll '||r.month,r.id FROM payroll_runs r JOIN expense_categories c ON c.name='Salaries' AND c.classification='administrative' AND c.deleted_at IS NULL JOIN accounts a ON a.id=r.account_id AND a.deleted_at IS NULL WHERE r.id=?5 AND r.status='approved' AND r.approved_by=?3"
    } else {
        "INSERT INTO accounting_vouchers(id,created_at,updated_at,created_by,voucher_no,posted_on,kind,account_id,fund,amount_paisa,donation_id) SELECT ?1,?2,?2,?3,?4,received_on,CASE WHEN method='in_kind' THEN 'noncash' ELSE 'income' END,account_id,fund,amount_paisa,id FROM donations WHERE id=?5 AND created_by=?3 AND received_on=?6 AND deleted_at IS NULL"
    };
    if sqlx::query(sql)
        .bind(&key)
        .bind(now())
        .bind(actor)
        .bind(number)
        .bind(source)
        .bind(day)
        .execute(&mut **tx)
        .await?
        .rows_affected()
        != 1
    {
        return Err(CONFLICT);
    }
    Ok(key)
}
pub async fn balances(tx: &mut Tx<'_>, on: &str) -> Result<Vec<Balance>> {
    Ok(sqlx::query_as("WITH funds(fund) AS (VALUES ('zakat'),('sadaqah'),('general')) SELECT a.id account_id,a.name account,f.fund,coalesce(sum(CASE WHEN v.kind='expense' THEN -v.amount_paisa ELSE v.amount_paisa END),0) +coalesce((SELECT sum(CASE WHEN e.kind='transfer_out' THEN -t.amount_paisa ELSE t.amount_paisa END) FROM transfer_entries e JOIN transfers t ON t.id=e.transfer_id LEFT JOIN transfer_voids z ON z.voucher_id=t.id WHERE z.id IS NULL AND e.account_id=a.id AND t.fund=f.fund AND t.posted_on<=?1),0) balance_paisa FROM accounts a CROSS JOIN funds f LEFT JOIN accounting_vouchers v ON v.account_id=a.id AND v.fund=f.fund AND v.posted_on<=?1 AND NOT EXISTS(SELECT 1 FROM voucher_voids z WHERE z.voucher_id=v.id) WHERE a.deleted_at IS NULL GROUP BY a.id,f.fund ORDER BY a.name,f.fund").bind(on).fetch_all(&mut **tx).await?)
}
pub async fn sequence(
    tx: &mut Tx<'_>,
    prefix: &str,
    year: i32,
    actor: &str,
) -> Result<(String, i64)> {
    Ok(sqlx::query_as("INSERT INTO code_counters(id,created_at,updated_at,created_by,prefix,year,last_number) VALUES(?1,?2,?2,?3,?4,?5,1) ON CONFLICT(prefix,year) DO UPDATE SET updated_at=excluded.updated_at,last_number=last_number+1 RETURNING id,last_number").bind(id()).bind(now()).bind(actor).bind(prefix).bind(year).fetch_one(&mut **tx).await?)
}

pub async fn transfer(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    n: &str,
    v: &TransferInput,
    amount: i64,
) -> Result<()> {
    sqlx::query("INSERT INTO transfers(id,incoming_id,created_at,updated_at,created_by,voucher_no,posted_on,source,destination,fund,amount_paisa,notes) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8,?9,?10,?11)").bind(key).bind(id()).bind(now()).bind(actor).bind(n).bind(&v.transfer_date).bind(&v.from_account_id).bind(&v.to_account_id).bind(&v.fund_type).bind(amount).bind(&v.notes).execute(&mut **tx).await?;
    Ok(())
}
pub async fn reverse_transfer(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    reason: &str,
) -> Result<VoucherVoid> {
    Ok(sqlx::query_as("INSERT INTO transfer_voids(id,created_at,updated_at,created_by,voucher_id,reason) SELECT ?1,?2,?2,?3,transfer_id,?4 FROM transfer_entries WHERE id=?5 RETURNING *").bind(id()).bind(now()).bind(actor).bind(reason).bind(key).fetch_one(&mut **tx).await?)
}
/// A retired account with this exact name and kind is brought back instead of a second account
/// (AG 1.4): its history stays on it. Returns its id.
pub async fn revive_accounts(tx: &mut Tx<'_>, v: &LedgerAccountInput) -> Result<Option<String>> {
    Ok(sqlx::query_scalar("UPDATE accounts SET deleted_at=NULL,updated_at=? WHERE name=? AND kind=? AND deleted_at IS NOT NULL RETURNING id")
        .bind(now()).bind(&v.name).bind(&v.kind).fetch_optional(&mut **tx).await?)
}
/// A retired category with this exact name and the same settings is brought back (AG 1.4).
pub async fn revive_expense_categories(
    tx: &mut Tx<'_>,
    v: &ExpenseCategoryInput,
) -> Result<Option<String>> {
    Ok(sqlx::query_scalar("UPDATE expense_categories SET deleted_at=NULL,updated_at=? WHERE name=? AND classification=? AND zakat_allowed=? AND deleted_at IS NOT NULL RETURNING id")
        .bind(now()).bind(&v.name).bind(&v.classification).bind(v.zakat_allowed).fetch_optional(&mut **tx).await?)
}
/// Whether a retired account holds `name` (accounts.name is unique across retired rows too).
pub async fn retired_account_named(tx: &mut Tx<'_>, name: &str) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM accounts WHERE name=? AND deleted_at IS NOT NULL)",
    )
    .bind(name)
    .fetch_one(&mut **tx)
    .await?)
}
/// Whether a retired expense category holds `name` (the name is unique across retired rows too).
pub async fn retired_expense_category_named(tx: &mut Tx<'_>, name: &str) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM expense_categories WHERE name=? AND deleted_at IS NOT NULL)",
    )
    .bind(name)
    .fetch_one(&mut **tx)
    .await?)
}
