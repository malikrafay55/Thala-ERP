use crate::modules::alerts::models::AlertRow;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// `GET /home/today`: the children booked or seen today, in queue order.
#[derive(Serialize, Deserialize, TS, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct HomeToday {
    pub date: String,
    pub counts: QueueCounts,
    pub rows: Vec<QueueRow>,
    /// The next day after today with open bookings, for an empty day.
    pub next_booking: Option<NextBooking>,
}
#[derive(Serialize, Deserialize, TS, Clone, Default, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct QueueCounts {
    /// Bookings due today, whatever their state.
    pub booked: u32,
    pub waiting: u32,
    pub in_chair: u32,
    /// Due today and not here yet.
    pub not_here: u32,
    /// Due on one of the last 14 days and not here today.
    pub overdue: u32,
    pub done: u32,
}
#[derive(Serialize, Deserialize, TS, Clone, Default, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct NextBooking {
    pub date: String,
    pub count: u32,
}
/// One booking on today's queue. `state` is `waiting`, `in_chair`, `not_here`, `overdue` (an
/// earlier day's booking not here today) or `done`.
#[derive(Serialize, Deserialize, TS, Clone, Default, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct QueueRow {
    pub transfusion_id: String,
    pub patient_id: String,
    pub name: String,
    pub reg_no: String,
    pub place: String,
    pub blood_group: String,
    pub due_on: Option<String>,
    pub arrived_at: Option<String>,
    pub started_at: Option<String>,
    pub performed_on: Option<String>,
    pub arrangement_status: String,
    /// Null without view on blood donors.
    pub assigned_donor_name: Option<String>,
    pub donor_arrived_at: Option<String>,
    pub updated_at: String,
    /// Latest photo; only with registration view.
    pub photo_id: Option<String>,
    /// Parent's phone; only with registration view.
    pub phone: Option<String>,
    #[sqlx(skip)]
    pub state: String,
    /// Up to the last 6 pre-transfusion Hb values, oldest first.
    #[sqlx(skip)]
    pub hb_recent: Vec<f64>,
}
/// `GET /home/follow-up`: the alert rows Home lists, with the extra facts it shows.
#[derive(Serialize, Deserialize, TS, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct FollowUp {
    pub rows: Vec<AlertRow>,
    /// Records left out because a date on them cannot be read (legacy data): chelator issues and
    /// children whose last ferritin or registration date is unreadable. Home tells a manager.
    pub left_out: u32,
}
/// `GET /home/month`: the month so far. Each part is null without view on its module.
#[derive(Serialize, Deserialize, TS, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct MonthSoFar {
    /// "2026-12".
    pub month: String,
    pub transfusions: Option<u32>,
    /// Transfusions last month from its first day to the same day of the month.
    pub transfusions_prev_to_date: Option<u32>,
    /// Transfusions in each of the last 8 weeks, Monday first, this week last.
    pub weekly: Option<Vec<WeekCount>>,
    pub hb_mix: Option<HbMix>,
    pub active: Option<u32>,
    pub registered: Option<u32>,
    pub checkups: Option<u32>,
    pub lab_tests: Option<u32>,
    #[ts(type = "number | null")]
    pub donations_paisa: Option<i64>,
    #[ts(type = "number | null")]
    pub spent_paisa: Option<i64>,
    pub spend_by_category: Option<Vec<CategorySpend>>,
}
#[derive(Serialize, Deserialize, TS, Clone, Default, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WeekCount {
    pub week_start: String,
    pub count: u32,
}
/// Latest pre-transfusion Hb of each active child, in four bands: under 7, 7 to 8, 8 to the
/// guide's low end (9 when unset) and from it up. `guide_low` is where the top band starts, never
/// below 8; at 8 the third band is always empty.
#[derive(Serialize, Deserialize, TS, Clone, Default, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct HbMix {
    pub guide_low: f64,
    pub under_7: u32,
    pub from_7_to_8: u32,
    pub from_8_to_guide: u32,
    pub guide_and_over: u32,
}
#[derive(Serialize, Deserialize, TS, Clone, Default, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct CategorySpend {
    pub category: String,
    #[ts(type = "number")]
    pub amount_paisa: i64,
}
/// One step of the first-run checklist. `step` is `admin`, `branding`, `backup`, `clinic`,
/// `staff`, `medicines` or `child`.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct SetupStep {
    pub step: String,
    pub done: bool,
}
