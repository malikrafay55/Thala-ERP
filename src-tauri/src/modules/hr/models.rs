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
    /// Sum of the run's net salaries in whole paisa, and how many staff it pays.
    #[serde(default)]
    #[ts(type = "number")]
    pub total_paisa: i64,
    #[serde(default)]
    pub staff_count: u32,
}
/// Body of `POST /payroll-runs/{id}/undo`.
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct PayrollUndo {
    pub reason: String,
}
/// One staff member's attendance in a month, counted by the server.
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct StaffAttendanceSummary {
    pub staff_id: String,
    pub name: String,
    pub staff_code: String,
    /// First and last day counted: joining date or the 1st, and the month end, today or (for a
    /// resigned member, since no resignation date is stored) the last marked day.
    pub from: String,
    pub to: String,
    #[ts(type = "number")]
    pub present: i64,
    #[ts(type = "number")]
    pub absent: i64,
    #[ts(type = "number")]
    pub paid_leave: i64,
    #[ts(type = "number")]
    pub half_days: i64,
    #[ts(type = "number")]
    pub public_holidays: i64,
    #[ts(type = "number")]
    pub weekly_off: i64,
    /// Days in the counted range that are not the weekly off day and have no mark.
    #[ts(type = "number")]
    pub unmarked_working_days: i64,
}
/// `GET /attendance/summary?month=YYYY-MM`.
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct AttendanceSummary {
    pub month: String,
    /// True while an approved salary run exists for the month.
    pub locked: bool,
    pub lock_message: Option<String>,
    /// The clinic's weekly off day (owner decision D5, default "sunday"), or "none".
    pub weekly_off_day: String,
    pub rows: Vec<StaffAttendanceSummary>,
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
    /// Whole days marked absent in the run's month (advisory; salary amounts stay manual).
    #[ts(type = "number")]
    #[serde(default)]
    pub absent_days: i64,
    /// Days marked half day in the run's month; a half day is not a whole absence.
    #[ts(type = "number")]
    #[serde(default)]
    pub half_days: i64,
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
