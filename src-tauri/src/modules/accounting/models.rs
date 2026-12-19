use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Serialize, Deserialize, TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct LedgerAccountInput {
    pub name: String,
    pub kind: String,
}
#[derive(Serialize, Deserialize, TS, sqlx::FromRow)]
pub struct LedgerAccount {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub name: String,
    pub kind: String,
}
#[derive(Serialize, Deserialize, TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct ExpenseCategoryInput {
    pub name: String,
    pub classification: String,
    pub zakat_allowed: bool,
}
#[derive(Serialize, Deserialize, TS, sqlx::FromRow)]
pub struct ExpenseCategory {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub name: String,
    pub classification: String,
    pub zakat_allowed: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Retire {
    pub reason: String,
}
#[derive(Serialize, TS)]
pub struct PaymentAccount {
    pub id: String,
    pub name: String,
    pub kind: String,
}
#[derive(sqlx::FromRow)]
pub struct Expense {
    pub paid_on: String,
    pub account_id: String,
    pub amount_paisa: i64,
    pub recipient: String,
    pub fund: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct Voucher {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub voucher_no: String,
    pub posted_on: String,
    pub kind: String,
    pub account_id: Option<String>,
    pub fund: String,
    #[ts(type = "number")]
    pub amount_paisa: i64,
    pub category_id: Option<String>,
    pub payee: Option<String>,
    pub notes: Option<String>,
    pub donation_id: Option<String>,
    pub aid_id: Option<String>,
    pub payroll_id: Option<String>,
    pub account: Option<String>,
    pub category: Option<String>,
    pub void_reason: Option<String>,
    pub voided_at: Option<String>,
    #[sqlx(skip)]
    pub media_ids: Vec<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct VoucherInput {
    pub posted_on: String,
    pub account_id: String,
    pub fund: String,
    #[ts(type = "number")]
    pub amount_paisa: i64,
    pub category_id: String,
    pub payee: String,
    pub notes: Option<String>,
    #[serde(default)]
    pub media_ids: Vec<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct VoucherVoid {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub voucher_id: String,
    pub reason: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct VoidInput {
    pub reason: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
#[derive(sqlx::FromRow)]
pub struct Balance {
    pub account_id: String,
    pub account: String,
    pub fund: String,
    #[ts(type = "number")]
    pub balance_paisa: i64,
}

#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct TransferInput {
    pub transfer_date: String,
    pub from_account_id: String,
    pub to_account_id: String,
    pub fund_type: String,
    pub amount_pkr: String,
    pub notes: Option<String>,
}
