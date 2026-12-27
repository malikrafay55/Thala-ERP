use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct FamilyInput {
    pub father_name: String,
    pub father_cnic: Option<String>,
    pub father_alive: bool,
    pub occupation: Option<String>,
    pub work_details: Option<String>,
    pub mother_name: Option<String>,
    pub mother_occupation: Option<String>,
    pub income_paisa: i32,
    pub members: i32,
    pub earners: i32,
    pub affected_children: i32,
    pub housing: String,
    pub tier: String,
    pub verification_notes: Option<String>,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct FamilyChange {
    pub family: FamilyInput,
    pub reason: String,
}
#[derive(Serialize, sqlx::FromRow, TS)]
pub struct Family {
    pub id: String,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
    pub family_code: String,
    pub father_name: String,
    pub father_cnic: Option<String>,
    pub father_alive: bool,
    pub occupation: Option<String>,
    pub work_details: Option<String>,
    pub mother_name: Option<String>,
    pub mother_occupation: Option<String>,
    pub income_paisa: i32,
    pub members: i32,
    pub earners: i32,
    pub affected_children: i32,
    pub housing: String,
    pub tier: String,
    pub verification_notes: Option<String>,
}
#[derive(Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct PatientInput {
    pub full_name: String,
    pub dob: String,
    pub gender: String,
    pub blood_group: String,
    pub b_form: Option<String>,
    pub village_id: String,
    pub address: String,
    pub phone: String,
    pub secondary_phone: Option<String>,
    pub lifecycle_status: String,
    pub status_date: String,
    pub status_note: Option<String>,
    pub diagnosis: String,
    pub diagnosed_on: Option<String>,
    pub diagnosis_center: Option<String>,
    pub previous_treatments: Option<String>,
    pub allergies: Option<String>,
    pub hep_b: Option<String>,
    pub hep_c: Option<String>,
    pub hiv: Option<String>,
    pub splenectomy: Option<String>,
    pub clinical_notes: Option<String>,
    pub extra_data: Option<String>,
}
#[derive(Serialize, sqlx::FromRow, TS)]
pub struct Patient {
    pub id: String,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
    pub reg_no: String,
    pub family_id: String,
    pub full_name: String,
    pub dob: String,
    pub gender: String,
    pub blood_group: String,
    pub b_form: Option<String>,
    pub village_id: String,
    pub address: String,
    pub phone: String,
    pub secondary_phone: Option<String>,
    pub lifecycle_status: String,
    pub status_date: String,
    pub status_note: Option<String>,
    pub diagnosis: String,
    pub diagnosed_on: Option<String>,
    pub diagnosis_center: Option<String>,
    pub previous_treatments: Option<String>,
    pub allergies: Option<String>,
    pub hep_b: Option<String>,
    pub hep_c: Option<String>,
    pub hiv: Option<String>,
    pub splenectomy: Option<String>,
    pub clinical_notes: Option<String>,
    pub extra_data: Option<String>,
}
#[derive(Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct SupportInput {
    pub effective_on: String,
    pub reason: String,
    pub free_medicines: bool,
    pub free_lab_tests: bool,
    pub blood_transfusion_support: bool,
    pub financial_assistance: bool,
    pub monthly_stipend_pkr: Option<i32>,
    pub notes: Option<String>,
}
#[derive(Clone, Serialize, sqlx::FromRow, TS)]
pub struct Support {
    #[sqlx(default)]
    pub actor: Option<String>,
    pub id: String,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
    pub patient_id: String,
    pub sequence_no: i32,
    pub effective_on: String,
    pub reason: String,
    pub free_medicines: bool,
    pub free_lab_tests: bool,
    pub blood_transfusion_support: bool,
    pub financial_assistance: bool,
    pub monthly_stipend_pkr: Option<i32>,
    pub notes: Option<String>,
}
#[derive(Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum FamilyChoice {
    Existing(FamilyLink),
    New(Box<FamilyInput>),
}
#[derive(Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct FamilyLink {
    pub id: String,
}
#[derive(Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Intake {
    pub patient: PatientInput,
    pub family: FamilyChoice,
    pub support: SupportInput,
    pub confirm_duplicate: Option<bool>,
    pub media_ids: Vec<String>,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct PatientHit {
    pub id: String,
    pub reg_no: String,
    pub full_name: String,
    pub father_name: String,
    pub village_id: String,
    pub blood_group: String,
    pub lifecycle_status: String,
    pub updated_at: String,
    /// "Village (Sub-area), Tehsil, District"
    pub area: String,
    pub free_medicines: bool,
    pub free_lab_tests: bool,
    pub blood_transfusion_support: bool,
    pub financial_assistance: bool,
    /// Next open transfusion due date. Null without transfusions view access, and null for a
    /// child who moved away, completed BMT or died (see `stopped`).
    pub next_due: Option<String>,
    /// True when the child is no longer active, so no next transfusion is shown.
    pub stopped: bool,
    /// Hb before the latest recorded transfusion, and its day. Null without transfusions
    /// view access, or when no transfusion with an Hb is recorded.
    pub last_hb: Option<f64>,
    pub last_hb_on: Option<String>,
    /// The child's current photo (GET /media/{id}); null when none was saved or the
    /// caller may not view registration records.
    pub photo_id: Option<String>,
}
/// What a new registration is checked against before it is saved (GET /patients/matches).
/// Every field is optional; a blank one is not compared.
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct MatchQuery {
    pub full_name: Option<String>,
    pub father_name: Option<String>,
    pub father_cnic: Option<String>,
    pub phone: Option<String>,
}
/// A registered child who may be the one being registered again.
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct PatientMatch {
    pub id: String,
    pub reg_no: String,
    pub full_name: String,
    pub father_name: String,
    /// Why it matched: `name_and_father`, `cnic` or `phone` (the strongest first).
    #[sqlx(skip)]
    pub reason: String,
    #[serde(skip)]
    #[ts(skip)]
    pub phone: String,
    #[serde(skip)]
    #[ts(skip)]
    pub secondary_phone: Option<String>,
    #[serde(skip)]
    #[ts(skip)]
    pub father_cnic: Option<String>,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Lifecycle {
    pub lifecycle_status: String,
    pub status_date: String,
    pub status_note: Option<String>,
}

#[derive(Serialize, TS, sqlx::FromRow)]
pub struct Document {
    pub original_name: Option<String>,
    pub id: String,
    pub purpose: String,
    pub mime: String,
    pub created_at: String,
    pub bytes: i32,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Links {
    pub media_ids: Vec<String>,
}
