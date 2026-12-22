use crate::modules::registration::models::*;
use crate::modules::{
    consultations::models::Consultation, labs::models::*, transfusions::models::Transfusion,
};
use serde::Serialize;
use ts_rs::TS;
#[derive(Serialize, TS)]
pub struct Profile {
    pub issues: Option<Vec<crate::modules::medicines::models::Issue>>,
    pub assistance: Option<Vec<crate::modules::aid::models::Aid>>,
    pub transfusions: Option<Vec<Transfusion>>,
    pub consultations: Option<Vec<Consultation>>,
    pub reports: Option<Vec<LabReport>>,
    pub orders: Option<Vec<LabOrder>>,
    pub categories: Vec<LabTestType>,
    pub metrics: Vec<LabMetric>,
    pub last_hb: Option<f64>,
    pub next_due: Option<String>,
    pub next_checkup: Option<String>,
    pub editable: Vec<String>,
    pub donor_access: bool,
    pub patient: Patient,
    pub documents: Vec<Document>,
    pub history: Vec<Support>,
    pub activity: Vec<Activity>,
    pub area: String,
    pub family: Option<Family>,
    pub siblings: Vec<PatientHit>,
    pub support: Option<Support>,
    pub age_months: i32,
    pub warnings: Vec<String>,
}

#[derive(Serialize, TS, sqlx::FromRow)]
pub struct Activity {
    pub date: String,
    pub event: String,
    pub actor: String,
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrintRequest {
    pub id: String,
    pub from: Option<chrono::NaiveDate>,
    pub to: Option<chrono::NaiveDate>,
    pub format: String,
    /// "full" (default) or "donor_safe" (complete patient file only).
    #[serde(default)]
    pub copy: Option<String>,
}
/// Query of `GET /patients/{id}/print`.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrintQuery {
    pub copy: Option<String>,
    pub from: Option<chrono::NaiveDate>,
    pub to: Option<chrono::NaiveDate>,
}
#[derive(Serialize, TS)]
pub struct Output {
    pub father_name: Option<String>,
    pub father_cnic: Option<String>,
    /// Family code printed on the registration slip; null on other templates.
    pub family_code: Option<String>,
    pub branding: String,
    pub as_of: String,
    pub sections: Profile,
    /// "full" or "donor_safe".
    pub copy: String,
    /// Plain names of what a donor-safe copy leaves out; empty on a full copy.
    pub hidden: Vec<String>,
}
