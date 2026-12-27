#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct DemandRow {
    pub group: String,
    pub active: u32,
    pub unscheduled: u32,
    pub overdue: u32,
    pub today_to_7: u32,
    pub day_8_to_14: u32,
    pub day_15_to_30: u32,
    pub gross_bags: u32,
    pub remaining_bags: u32,
    pub ready: u32,
    pub unassigned: u32,
    pub shortage: bool,
    /// With `window=7` only: bags needed and bags arranged on each of the next 7 days, today first.
    /// Overdue bookings count on today.
    #[serde(default)]
    pub by_day: Vec<DayDemand>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct DayDemand {
    pub date: String,
    pub bags: u32,
    pub arranged: u32,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct DemandChild {
    pub patient_id: String,
    pub reg_no: String,
    pub name: String,
    pub blood_group: String,
    pub village_id: String,
    pub district_id: String,
    pub tehsil_id: String,
    pub area: String,
    pub supported: bool,
    pub due_on: Option<String>,
    pub last_hb: Option<f64>,
    pub bags: u32,
    pub estimated: bool,
    pub arrangement_status: String,
    pub transfusion_id: Option<String>,
    pub assigned_donor_id: Option<String>,
    /// The assigned donor's name, so the board need not read every donor to show it.
    pub assigned_donor_name: Option<String>,
    pub updated_at: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Arrangement {
    pub arrangement_status: String,
    pub assigned_donor_id: Option<String>,
    pub reason: Option<String>,
}
pub use crate::modules::{blood_donors::models::BloodDonor, transfusions::models::Transfusion};
