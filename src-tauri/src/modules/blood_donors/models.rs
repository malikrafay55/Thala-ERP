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
    /// "Permanently deferred" or "Temporarily deferred" while the donor may not give blood; null
    /// when eligible. Owner decision D1: no end date is stored; staff clear a deferral by hand.
    #[serde(default)]
    pub eligibility_note: Option<String>,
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
    /// True when staff enter an old donation (dated before today) from paper records. Such an
    /// entry may fall within 90 days of another donation of this donor if `reason` says why;
    /// the reason is kept in the audit log. Without it, a donation within 90 days is refused
    /// with 409 DONOR_COOLDOWN.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "boolean | null")]
    pub historical: Option<bool>,
    /// Why an old donation within 90 days of another is entered. Needed with `historical`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "string | null")]
    pub reason: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Deferral {
    pub status: String,
    pub reason: String,
}
/// Change donor on a recorded donation: the donation moves to `donor_id` and the old row is kept,
/// soft deleted, with the reason.
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct DonationReplace {
    pub donor_id: String,
    pub reason: String,
}
