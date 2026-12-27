use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Serialize, Deserialize, TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct MedicineInput {
    pub name: String,
    pub strength: String,
    pub unit: String,
    pub low_threshold: i32,
}
#[derive(Serialize, Deserialize, TS, sqlx::FromRow)]
pub struct Medicine {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub name: String,
    pub strength: String,
    pub unit: String,
    pub low_threshold: i32,
}
#[derive(Serialize, Deserialize, TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct BatchInput {
    pub medicine_id: String,
    pub batch_no: String,
    pub expires_on: String,
    pub received_on: String,
    pub source: String,
    pub received: i32,
}
#[derive(Serialize, Deserialize, TS, sqlx::FromRow)]
pub struct Batch {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub medicine_id: String,
    pub batch_no: String,
    pub expires_on: String,
    pub received_on: String,
    pub source: String,
    pub received: i32,
    pub remaining: i32,
}
#[derive(Serialize, Deserialize, TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct IssueInput {
    pub patient_id: String,
    pub batch_id: String,
    pub issued_on: String,
    pub dosage: String,
    pub quantity: i32,
    pub duration_days: i32,
    pub funding: String,
    /// Why Zakat-funded medicine is issued to a family that is not marked Zakat eligible.
    /// Required in that case (409 ZAKAT_NOT_ELIGIBLE without it) and kept in the audit log.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "string | null")]
    pub zakat_reason: Option<String>,
}
#[derive(Serialize, Deserialize, TS, sqlx::FromRow)]
pub struct Issue {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub patient_id: String,
    pub batch_id: String,
    pub issued_on: String,
    pub dosage: String,
    pub quantity: i32,
    pub duration_days: i32,
    pub funding: String,
    pub issued_by: String,
    pub medicine_id: String,
    pub name: String,
    pub strength: String,
    pub unit: String,
    pub batch_no: String,
    pub issuer: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Retire {
    pub reason: String,
}
#[derive(Serialize, TS)]
pub struct Stock {
    pub medicine_id: String,
    #[ts(type = "number")]
    pub remaining: i64,
    pub low: bool,
    pub batches: Vec<Batch>,
    pub expiring_ids: Vec<String>,
    pub expired_ids: Vec<String>,
    /// About how many days the usable stock lasts at the last 90 days' issue rate;
    /// null when nothing was issued in that time.
    #[ts(type = "number | null")]
    pub days_left: Option<i64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StockFilter {
    pub medicine_id: Option<String>,
    pub low: Option<bool>,
    pub expiring_days: Option<u16>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Period {
    pub month: String,
}
/// One medicine a child usually takes (GET /patients/{id}/usual-medicines): the newest issue of
/// each medicine given within 90 days of the child's latest issue, with the batch that expires
/// soonest among those still usable today.
#[derive(Serialize, TS)]
pub struct UsualMedicine {
    pub medicine_id: String,
    pub name: String,
    pub strength: String,
    pub unit: String,
    pub last_issued_on: String,
    pub dosage: String,
    pub quantity: i32,
    pub duration_days: i32,
    /// The last issue's fund, moved to match the batch: "in_kind" for a donated batch, and
    /// "general" when the last issue was in kind but the batch now is not.
    pub funding: String,
    /// Null when no batch of the medicine is usable today.
    pub batch_id: Option<String>,
    pub batch_no: Option<String>,
    pub expires_on: Option<String>,
    #[ts(type = "number")]
    pub batch_remaining: i64,
    /// Units of the medicine usable today, across all batches.
    #[ts(type = "number")]
    pub remaining: i64,
}
/// POST /patients/{id}/usual-medicines: every line issued in one transaction.
#[derive(Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct IssueUsual {
    pub items: Vec<IssueInput>,
}
#[derive(Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Repeat {
    pub month: String,
    pub items: Vec<IssueInput>,
}
