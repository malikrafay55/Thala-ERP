use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Serialize, Deserialize, TS, Default)]
#[serde(deny_unknown_fields)]
pub struct ConsultationInput {
    pub patient_id: String,
    pub scheduled_on: String,
    pub status: String,
    pub doctor: String,
    pub facility: String,
    pub purpose: String,
    pub completed_on: Option<String>,
    pub weight_kg: Option<f64>,
    pub height_cm: Option<f64>,
    pub instructions: Option<String>,
    pub treatment: Option<String>,
    pub follow_up_on: Option<String>,
    #[serde(default)]
    pub media_ids: Vec<String>,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct Consultation {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub patient_id: String,
    pub scheduled_on: String,
    pub status: String,
    pub doctor: String,
    pub facility: String,
    pub purpose: String,
    pub completed_on: Option<String>,
    pub weight_kg: Option<f64>,
    pub height_cm: Option<f64>,
    pub instructions: Option<String>,
    pub treatment: Option<String>,
    pub follow_up_on: Option<String>,
    pub previous_id: Option<String>,
    #[sqlx(skip)]
    pub media_ids: Vec<String>,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct VisitStatus {
    pub status: String,
    pub scheduled_on: Option<String>,
    pub reason: String,
    pub completed_on: Option<String>,
    pub weight_kg: Option<f64>,
    pub height_cm: Option<f64>,
    pub instructions: Option<String>,
    pub treatment: Option<String>,
    pub follow_up_on: Option<String>,
    #[serde(default)]
    pub media_ids: Vec<String>,
}
#[derive(Serialize, TS)]
pub struct Growth {
    pub date: String,
    pub weight_kg: Option<f64>,
    pub height_cm: Option<f64>,
}
