#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct BloodDonor {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub name: String,
    pub blood_group: String,
    pub phone: String,
    pub village_id: String,
    pub dob: String,
    pub gender: String,
    pub last_donation_date: Option<String>,
    pub next_eligible_date: Option<String>,
    pub status: String,
    pub reason: Option<String>,
    pub district_id: String,
    pub tehsil_id: String,
    pub area: String,
    pub reserved: Option<String>,
    pub ready: bool,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct BloodDonorInput {
    pub name: String,
    pub blood_group: String,
    pub phone: String,
    pub village_id: String,
    pub dob: String,
    pub gender: String,
    pub status: String,
    pub reason: Option<String>,
    /// Optional most recent donation before registration. Recorded as a donation history entry,
    /// which sets the next eligible date to 90 days later.
    #[serde(default)]
    #[ts(optional, type = "string | null")]
    pub last_donation_date: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct BloodDonation {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub donor_id: String,
    pub donated_on: String,
    pub facility: Option<String>,
    pub transfusion_id: Option<String>,
    pub notes: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct BloodDonationInput {
    pub donor_id: String,
    pub donated_on: String,
    pub facility: Option<String>,
    pub transfusion_id: Option<String>,
    pub notes: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Deferral {
    pub status: String,
    pub reason: String,
}
