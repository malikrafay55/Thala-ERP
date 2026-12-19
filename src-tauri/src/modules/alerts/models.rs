#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct AlertSource {
    pub kind: String,
    pub id: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct AlertRow {
    pub source: AlertSource,
    pub medicine_id: Option<String>,
    pub due_on: Option<String>,
    pub bucket: String,
    pub summary: String,
    pub patient_id: Option<String>,
    pub updated_at: String,
    pub contacts: Vec<Reminder>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct Reminder {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub transfusion_id: Option<String>,
    pub consultation_id: Option<String>,
    pub lab_order_id: Option<String>,
    pub contacted_at: String,
    pub notes: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Contact {
    pub source: AlertSource,
    pub notes: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Reschedule {
    pub source: AlertSource,
    pub due_on: String,
    pub reason: String,
}

#[derive(serde::Serialize, ts_rs::TS, Default)]
pub struct AlertSummary {
    pub critical_count: u32,
    pub warning_count: u32,
    pub upcoming_count: u32,
    pub total_count: u32,
    pub transfusions: u32,
    pub consultations: u32,
    pub lab_tests: u32,
    pub medicine_stock: u32,
    pub preview: Vec<AlertPreview>,
}
#[derive(serde::Serialize, ts_rs::TS)]
pub struct AlertPreview {
    pub title: String,
    pub queue: String,
    pub severity: String,
    pub target: String,
}
