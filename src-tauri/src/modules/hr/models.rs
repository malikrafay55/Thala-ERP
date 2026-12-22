#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct Staff {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub name: String,
    pub cnic: String,
    pub phone: String,
    pub address: String,
    pub designation: String,
    pub joined_on: String,
    pub status: String,
    #[ts(type = "number")]
    pub base_paisa: i64,
    pub staff_code: String,
    #[sqlx(skip)]
    pub media_ids: Vec<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct StaffInput {
    pub name: String,
    pub cnic: String,
    pub phone: String,
    pub address: String,
    pub designation: String,
    pub joined_on: String,
    pub status: String,
    #[ts(type = "number")]
    pub base_paisa: i64,
    #[serde(default)]
    pub media_ids: Vec<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct Attendance {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub staff_id: String,
    pub work_date: String,
    pub status: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct AttendanceInput {
    pub staff_id: String,
    pub work_date: String,
    pub status: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct AttendanceBatch {
    pub month: String,
    pub entries: Vec<AttendanceInput>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct PayrollRun {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub month: String,
    pub status: String,
    pub account_id: String,
    pub approved_by: Option<String>,
    pub approved_at: Option<String>,
    pub voided: bool,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct PayrollRunInput {
    pub month: String,
    pub account_id: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct PayrollItem {
    #[ts(type = "number")]
    pub absence_days: i64,
    pub possible_partial_month: bool,
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub run_id: String,
    pub staff_id: String,
    pub name: String,
    pub staff_code: String,
    #[ts(type = "number")]
    pub base_paisa: i64,
    #[ts(type = "number")]
    pub allowance_paisa: i64,
    #[ts(type = "number")]
    pub deduction_paisa: i64,
    #[ts(type = "number")]
    pub advance_paisa: i64,
    #[ts(type = "number")]
    pub net_paisa: i64,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Adjustment {
    #[ts(type = "number")]
    pub allowance_paisa: i64,
    #[ts(type = "number")]
    pub deduction_paisa: i64,
    #[ts(type = "number")]
    pub advance_paisa: i64,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Approval {
    pub confirmation: bool,
}
