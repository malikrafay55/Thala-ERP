use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Serialize, Deserialize, TS, Default)]
#[serde(deny_unknown_fields)]
pub struct LabTestTypeInput {
    pub name: String,
}
#[derive(Serialize, Deserialize, TS, sqlx::FromRow)]
pub struct LabTestType {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub name: String,
}
/// How much history uses one lab category. A category with reports or orders cannot be retired.
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct LabTypeUsage {
    pub test_type_id: String,
    #[ts(type = "number")]
    pub reports: i64,
    #[ts(type = "number")]
    pub orders: i64,
}
#[derive(Serialize, Deserialize, TS, Default)]
#[serde(deny_unknown_fields)]
pub struct LabMetricInput {
    pub test_type_id: String,
    pub name: String,
    pub unit: String,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct LabMetric {
    pub deleted_at: Option<String>,
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub test_type_id: String,
    pub name: String,
    pub unit: String,
}
#[derive(Serialize, Deserialize, TS, Default)]
#[serde(deny_unknown_fields)]
pub struct LabOrderInput {
    pub patient_id: String,
    pub test_type_id: String,
    pub due_on: String,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct LabOrder {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub patient_id: String,
    pub test_type_id: String,
    pub due_on: String,
    pub report_id: Option<String>,
}
#[derive(Serialize, Deserialize, TS, Default)]
#[serde(deny_unknown_fields)]
pub struct LabReportInput {
    pub patient_id: String,
    pub test_type_id: String,
    pub test_date: String,
    pub lab_name: String,
    pub notes: Option<String>,
    pub extra_data: Option<String>,
    #[serde(default)]
    pub media_ids: Vec<String>,
    #[serde(default)]
    pub values: Vec<Reading>,
    pub order_id: Option<String>,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct LabReport {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub patient_id: String,
    pub test_type_id: String,
    pub test_date: String,
    pub lab_name: String,
    pub notes: Option<String>,
    pub extra_data: Option<String>,
    #[sqlx(skip)]
    pub media_ids: Vec<String>,
    #[sqlx(skip)]
    pub values: Vec<Reading>,
}
#[derive(Serialize, Deserialize, TS, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct Reading {
    pub metric_id: String,
    pub value: f64,
    pub reference_low: Option<f64>,
    pub reference_high: Option<f64>,
    pub reference_source: Option<String>,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Values {
    pub values: Vec<Reading>,
    pub reason: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub report_ids: String,
}
#[derive(Serialize, TS)]
pub struct Comparison {
    pub date: String,
    pub metric_id: String,
    pub value: f64,
    pub unit: String,
    pub flag: Option<String>,
}
