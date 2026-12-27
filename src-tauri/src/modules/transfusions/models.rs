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
    /// Set when an open booking was cancelled with a reason; a cancelled booking is history, not
    /// the open booking.
    pub cancelled_at: Option<String>,
    pub cancelled_by: Option<String>,
    pub cancel_reason: Option<String>,
    /// When the child came in for this open booking (UTC timestamp); cleared by an undo.
    pub arrived_at: Option<String>,
    /// When the transfusion began in the chair; needs `arrived_at`.
    pub started_at: Option<String>,
    /// When the committed donor came in. Null when the reader may not see donors.
    pub donor_arrived_at: Option<String>,
    #[sqlx(skip)]
    pub donation_mismatch: bool,
    /// The recorded actual donor is temporarily or permanently deferred (owner decision D2: warn,
    /// allow). False when the reader may not see donors.
    #[sqlx(skip)]
    pub actual_donor_deferred: bool,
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
/// Reason codes for cancelling an open booking. Owner decision D3: placeholder wording until
/// confirmed; the list lives in `service::CANCEL_REASONS`.
#[derive(Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct CancelBooking {
    /// One of `transfused_elsewhere`, `booked_by_mistake`, `child_stopped`, `other`.
    pub reason: String,
    /// Required when `reason` is `other`; optional extra words otherwise.
    #[serde(default)]
    #[ts(optional, type = "string | null")]
    pub note: Option<String>,
}
/// One cancellation reason as offered to staff.
#[derive(Serialize, TS)]
pub struct CancelReason {
    pub code: String,
    pub label: String,
    pub note_required: bool,
}
/// Body of `POST /transfusions/{id}/arrive`, `/start` and `/donor-arrived`. `undo` clears the
/// time a mistaken tap set and needs a reason, which is audited.
#[derive(Serialize, Deserialize, TS, Default)]
#[serde(deny_unknown_fields)]
pub struct Stage {
    #[serde(default)]
    #[ts(optional)]
    pub undo: Option<bool>,
    #[serde(default)]
    #[ts(optional, type = "string | null")]
    pub reason: Option<String>,
}
