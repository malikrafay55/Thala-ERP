#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct FinancialDonor {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub city: Option<String>,
    pub country: Option<String>,
    pub kind: String,
    #[ts(type = "number")]
    pub pledge_paisa: i64,
    pub pledge_start: Option<String>,
    pub pledge_end: Option<String>,
    pub district_id: Option<String>,
    pub tehsil_id: Option<String>,
    pub village_id: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct FinancialDonorInput {
    pub name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub city: Option<String>,
    pub country: Option<String>,
    pub kind: String,
    #[ts(type = "number")]
    pub pledge_paisa: i64,
    pub pledge_start: Option<String>,
    pub pledge_end: Option<String>,
    /// Optional AJK placement for local donors. City and country remain for diaspora donors.
    #[serde(default)]
    #[ts(optional, type = "string | null")]
    pub district_id: Option<String>,
    #[serde(default)]
    #[ts(optional, type = "string | null")]
    pub tehsil_id: Option<String>,
    #[serde(default)]
    #[ts(optional, type = "string | null")]
    pub village_id: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct Donation {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub donor_id: String,
    pub received_on: String,
    #[ts(type = "number")]
    pub amount_paisa: i64,
    pub fund: String,
    pub method: String,
    pub account_id: Option<String>,
    pub reference: Option<String>,
    pub notes: Option<String>,
    pub receipt_no: String,
    pub donor: String,
    pub voided: bool,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct DonationInput {
    pub donor_id: String,
    pub received_on: String,
    #[ts(type = "number")]
    pub amount_paisa: i64,
    pub fund: String,
    pub method: String,
    pub account_id: Option<String>,
    pub reference: Option<String>,
    pub notes: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Pledge {
    pub donor_id: String,
    pub name: String,
    #[ts(type = "number")]
    pub due_paisa: i64,
    #[ts(type = "number")]
    pub paid_paisa: i64,
}
/// One monthly pledge with a payment falling due: the first month the payments so far do not
/// cover ends on `due_on` and `amount_paisa` is still owed for it; `owed_paisa` is still owed for
/// all `months` open months that fall due by the window's end (at least that first one).
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct PledgeDue {
    pub donor_id: String,
    pub name: String,
    pub due_on: String,
    #[ts(type = "number")]
    pub amount_paisa: i64,
    #[ts(type = "number")]
    pub owed_paisa: i64,
    pub months: u32,
}
/// Query of `GET /pledges/due`: days ahead of today, 0 to 62 (default 14).
#[derive(serde::Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct DueWindow {
    pub days: Option<i64>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Statement {
    pub donor: String,
    pub year: i32,
    pub donations: Vec<Donation>,
    #[ts(type = "Record<string, number>")]
    pub totals_by_fund: std::collections::BTreeMap<String, i64>,
    #[ts(type = "number")]
    pub in_kind_paisa: i64,
}
