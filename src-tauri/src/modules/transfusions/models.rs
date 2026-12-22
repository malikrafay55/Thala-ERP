use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Serialize, Deserialize, TS, Default)]
#[serde(deny_unknown_fields)]
pub struct TransfusionInput {
    #[serde(default)]
    pub patient_id: String,
    pub due_on: Option<String>,
    pub performed_on: Option<String>,
    pub facility: Option<String>,
    pub pre_hb: Option<f64>,
    pub transfused_group: Option<String>,
    pub quantity: Option<f64>,
    pub unit: Option<String>,
    pub actual_donor_id: Option<String>,
    pub reaction: Option<String>,
    pub reaction_notes: Option<String>,
    pub mismatch_reason: Option<String>,
    pub next_due_on: Option<String>,
    #[serde(default)]
    pub media_ids: Vec<String>,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct Transfusion {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub patient_id: String,
    pub due_on: Option<String>,
    pub performed_on: Option<String>,
    pub facility: Option<String>,
    pub pre_hb: Option<f64>,
    pub transfused_group: Option<String>,
    pub quantity: Option<f64>,
    pub unit: Option<String>,
    pub actual_donor_id: Option<String>,
    pub reaction: Option<String>,
    pub reaction_notes: Option<String>,
    pub mismatch_reason: Option<String>,
    pub next_due_on: Option<String>,
    pub arrangement_status: String,
    pub assigned_donor_id: Option<String>,
    #[sqlx(skip)]
    pub donation_mismatch: bool,
    #[sqlx(skip)]
    pub media_ids: Vec<String>,
}
#[derive(TS, Serialize)]
pub struct Suggestion {
    pub next_due_on: Option<String>,
    pub interval_days: Option<i32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Performed {
    pub performed_on: String,
}
