use crate::core::rbac::Matrix;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct BrandingInput {
    pub organization: String,
    pub logo_png: Option<String>,
    pub remove_logo: bool,
    pub reason: String,
}
#[derive(Serialize, TS)]
pub struct Branding {
    pub organization: String,
    pub logo_url: Option<String>,
    pub mode: String,
    pub revision: String,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Login {
    pub username: String,
    pub password: String,
}
/// Forgotten password, from the sign-in screen: a Super Admin sets a new password with the
/// clinic recovery key printed on the recovery sheet. No session is needed.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Recover {
    pub username: String,
    /// The 64 hexadecimal characters of the recovery sheet; spaces and dashes are ignored.
    pub recovery_key: String,
    pub new_password: String,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct NewUser {
    pub username: String,
    pub password: String,
    pub role: String,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct EditUser {
    pub active: Option<bool>,
    pub username: Option<String>,
    pub role: Option<String>,
}
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Password {
    pub current_password: Option<String>,
    pub new_password: String,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct User {
    pub id: String,
    pub username: String,
    pub role: String,
    pub active: bool,
    pub created_at: String,
    pub created_by: String,
    pub updated_at: String,
}
#[derive(Serialize, TS)]
pub struct Account {
    pub user: User,
    pub permissions: Matrix,
}
#[derive(Serialize, TS)]
pub struct Session {
    pub token: String,
    pub user: User,
    pub permissions: Matrix,
    pub expires_at: String,
    pub mode: String,
}
#[derive(Serialize, TS, sqlx::FromRow)]
pub struct AuditLog {
    pub actor_label: String,
    pub record_label: String,
    /// Plain sentence of what happened, for example "Backup to this computer, verified".
    #[sqlx(default)]
    pub description: String,
    /// Area the entry belongs to: patients, blood_bank, medicines, accounting, donations, staff,
    /// administration or sign_in.
    #[sqlx(default)]
    pub area: String,
    #[serde(skip)]
    #[ts(skip)]
    #[sqlx(default)]
    pub backup_target: Option<String>,
    #[serde(skip)]
    #[ts(skip)]
    #[sqlx(default)]
    pub backup_operation: Option<String>,
    pub id: String,
    pub created_at: String,
    pub created_by: String,
    pub module: String,
    pub action: String,
    pub record_id: String,
    pub reason: Option<String>,
    pub trace_id: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Pick {
    pub kind: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct NativeSelection {
    pub selection_token: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Destination {
    pub target: String,
    pub selection_token: Option<String>,
    pub account: Option<String>,
    pub bucket: Option<String>,
    pub access: Option<String>,
    pub secret: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct BackupRequest {
    pub target: String,
    pub selection_token: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct RestoreRequest {
    pub selection_token: String,
    pub recovery_key: String,
    #[serde(default)]
    pub import_review: bool,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct ConfirmRestore {
    pub confirmation: bool,
    #[serde(default)]
    pub import_review: bool,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct RecoverySheet {
    pub recovery_key: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Reauth {
    pub password: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Activation {
    pub request_code: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct ConsentInput {
    pub consent_ref: String,
    pub operator: String,
    pub scope: String,
    pub expires_at: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Consent {
    pub id: String,
    pub expires_at: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct EndConsent {
    pub reason: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Ended {
    pub ended_at: String,
}
#[derive(Serialize, TS)]
pub struct Diagnostics {
    pub version: String,
    pub health: String,
    pub backup_status: crate::core::backup::BackupStatus,
}

#[derive(Serialize, TS)]
pub struct CurrentAccount {
    pub user: User,
    pub permissions: Matrix,
    pub license: crate::core::licensing::License,
}
/// Clinic settings a Super Admin keeps in Settings. Each is an owner-decision placeholder until
/// confirmed. A missing or empty value means "not set".
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Default, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ClinicSettings {
    /// D5: weekly off day, "monday" to "sunday" or "none". Default "sunday".
    pub weekly_off: Option<String>,
    /// D8: reminder line printed on the registration slip; not printed while empty.
    pub slip_reminder: Option<String>,
    /// D12: Hb reference line on the chart, g/dL; no line while empty.
    pub hb_reference_g_dl: Option<String>,
    /// D12: range check for a typed Hb reading, g/dL; no check while either end is empty.
    pub hb_check_low_g_dl: Option<String>,
    pub hb_check_high_g_dl: Option<String>,
    /// Pre-transfusion Hb target band, g/dL (typically 9 to 10.5), drawn on the Hb chart and the
    /// Home sparkline; no band while either end is empty.
    #[serde(default)]
    pub hb_target_low_g_dl: Option<String>,
    #[serde(default)]
    pub hb_target_high_g_dl: Option<String>,
    /// Months after the last ferritin result when Home lists the test as due; off while empty.
    #[serde(default)]
    pub ferritin_every_months: Option<String>,
}
/// Body of `PUT /clinic-settings`: the settings to change (omitted keys stay) and why.
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct ClinicSettingsInput {
    pub settings: ClinicSettings,
    pub reason: String,
}
/// Leftover recovery copies a Super Admin chose to remove (names from GET /backup/leftovers).
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct LeftoverCleanup {
    pub names: Vec<String>,
}
#[derive(Serialize, TS)]
pub struct CleanupResult {
    pub removed: Vec<crate::core::backup::inventory::Leftover>,
    pub remaining: Vec<crate::core::backup::inventory::Leftover>,
}
#[derive(Serialize, TS)]
pub struct Acknowledged {
    pub audit_id: String,
}
