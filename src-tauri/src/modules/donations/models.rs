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
