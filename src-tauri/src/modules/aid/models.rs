use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Serialize, Deserialize, TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct AidInput {
    pub patient_id: String,
    pub paid_on: String,
    pub kind: String,
    #[ts(type = "number")]
    pub amount_paisa: i64,
    pub fund: String,
    pub method: String,
    pub account_id: String,
    pub recipient: String,
    pub notes: Option<String>,
    #[serde(default = "enabled")]
    pub auto_post: bool,
    #[serde(default)]
    pub media_ids: Vec<String>,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct Aid {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub patient_id: String,
    pub paid_on: String,
    pub kind: String,
    #[ts(type = "number")]
    pub amount_paisa: i64,
    pub fund: String,
    pub method: String,
    pub account_id: String,
    pub recipient: String,
    pub notes: Option<String>,
    pub auto_post: bool,
    #[sqlx(skip)]
    pub media_ids: Vec<String>,
    #[sqlx(skip)]
    pub voided: bool,
    #[sqlx(skip)]
    pub voucher_no: Option<String>,
}
fn enabled() -> bool {
    true
}
