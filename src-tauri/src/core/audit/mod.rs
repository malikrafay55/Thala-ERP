use super::{error::Result, id, now, Tx};
pub async fn log(
    tx: &mut Tx<'_>,
    actor: &str,
    module: &str,
    record: &str,
    action: &str,
    reason: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8)")
.bind(id()).bind(now()).bind(actor).bind(module).bind(record).bind(action).bind(reason).bind(id()).execute(&mut **tx).await?;
    Ok(())
}

pub async fn correction<T: serde::Serialize>(
    tx: &mut Tx<'_>,
    actor: &str,
    record: &str,
    reason: &str,
    previous: &T,
) -> Result<()> {
    change(tx, actor, "registration", record, reason, previous).await
}
pub async fn change<T: serde::Serialize>(
    tx: &mut Tx<'_>,
    actor: &str,
    module: &str,
    record: &str,
    reason: &str,
    previous: &T,
) -> Result<()> {
    if reason.trim().is_empty() {
        return Err(super::error::INVALID);
    }
    let before = serde_json::to_string(previous).map_err(|_| super::error::INTERNAL)?;
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id,changes_json) VALUES(?1,?2,?2,?3,?8,?4,'UPDATE',?5,?6,?7)").bind(id()).bind(now()).bind(actor).bind(record).bind(reason).bind(id()).bind(before).bind(module).execute(&mut **tx).await?;
    Ok(())
}
/// Status change (cancellation, undo) with a required reason and a snapshot of the record before it.
pub async fn status<T: serde::Serialize>(
    tx: &mut Tx<'_>,
    actor: &str,
    module: &str,
    record: &str,
    reason: &str,
    previous: &T,
) -> Result<()> {
    if reason.trim().is_empty() {
        return Err(super::error::INVALID);
    }
    let before = serde_json::to_string(previous).map_err(|_| super::error::INTERNAL)?;
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id,changes_json) VALUES(?1,?2,?2,?3,?4,?5,'STATUS_CHANGE',?6,?7,?8)")
        .bind(id()).bind(now()).bind(actor).bind(module).bind(record).bind(reason.trim()).bind(id()).bind(before)
        .execute(&mut **tx).await?;
    Ok(())
}
/// The CREATE entry of a record, by record id alone (index audit_record, migration 018).
pub const CREATE_ENTRY: &str =
    "SELECT created_by,changes_json FROM audit_logs WHERE record_id=? AND action='CREATE' LIMIT 1";
pub async fn replay<T: serde::Serialize>(
    tx: &mut Tx<'_>,
    actor: &str,
    module: &str,
    key: &str,
    kind: &str,
    input: &T,
) -> Result<bool> {
    use super::error::*;
    let snapshot = serde_json::to_string(&(kind, input)).map_err(|_| INTERNAL)?;
    if let Some((owner, old)) = sqlx::query_as::<_, (String, Option<String>)>(CREATE_ENTRY)
        .bind(key)
        .fetch_optional(&mut **tx)
        .await?
    {
        return if owner == actor && old.as_ref() == Some(&snapshot) {
            Ok(true)
        } else {
            Err(CONFLICT)
        };
    }
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,trace_id,changes_json) VALUES(?1,?2,?2,?3,?4,?5,'CREATE',?6,?7)").bind(id()).bind(now()).bind(actor).bind(module).bind(key).bind(id()).bind(snapshot).execute(&mut **tx).await?;
    Ok(false)
}
// Keep the initial response for mutable resources, even after a later edit or deduction.
pub async fn original<T: serde::de::DeserializeOwned>(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    kind: &str,
    input: &impl serde::Serialize,
) -> Result<Option<T>> {
    use super::error::*;
    let Some((owner, stored)) = sqlx::query_as::<_, (String, Option<String>)>(CREATE_ENTRY)
        .bind(key)
        .fetch_optional(&mut **tx)
        .await?
    else {
        return Ok(None);
    };
    let snapshot = stored.ok_or(CONFLICT)?;
    let (name, request, response): (String, serde_json::Value, T) =
        serde_json::from_str(&snapshot).map_err(|_| CONFLICT)?;
    if actor != owner
        || kind != name
        || request != serde_json::to_value(input).map_err(|_| INTERNAL)?
    {
        return Err(CONFLICT);
    }
    Ok(Some(response))
}
pub async fn created_record(
    tx: &mut Tx<'_>,
    actor: &str,
    module: &str,
    key: &str,
    kind: &str,
    input: &impl serde::Serialize,
    row: &impl serde::Serialize,
) -> Result<()> {
    let snapshot =
        serde_json::to_string(&(kind, input, row)).map_err(|_| super::error::INTERNAL)?;
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,trace_id,changes_json) VALUES(?1,?2,?2,?3,?4,?5,'CREATE',?6,?7)").bind(id()).bind(now()).bind(actor).bind(module).bind(key).bind(super::id()).bind(snapshot).execute(&mut **tx).await?;
    Ok(())
}
/// Archive or restore entry with a snapshot of the record before the change.
pub async fn archival<T: serde::Serialize>(
    tx: &mut Tx<'_>,
    actor: &str,
    module: &str,
    record: &str,
    restore: bool,
    reason: &str,
    previous: &T,
) -> Result<()> {
    if reason.trim().is_empty() {
        return Err(super::error::INVALID);
    }
    let before = serde_json::to_string(previous).map_err(|_| super::error::INTERNAL)?;
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id,changes_json) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9)")
        .bind(id()).bind(now()).bind(actor).bind(module).bind(record)
        .bind(if restore { "RESTORE" } else { "SOFT_DELETE" })
        .bind(reason.trim()).bind(id()).bind(before)
        .execute(&mut **tx).await?;
    Ok(())
}
/// Body of every archive (soft delete) and restore request.
#[derive(serde::Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct ArchiveInput {
    pub reason: String,
}
/// Result of archiving a child or donor.
#[derive(serde::Serialize, ts_rs::TS)]
pub struct Archived {
    pub id: String,
    pub kind: String,
    pub deleted_at: String,
}
/// One soft-deleted child or donor as listed in Administration → Deleted Records.
#[derive(serde::Serialize, ts_rs::TS, sqlx::FromRow)]
pub struct DeletedRecord {
    pub id: String,
    /// patient, blood_donor or financial_donor
    pub kind: String,
    pub name: String,
    /// Registration number, blood group or donor type, depending on kind.
    pub detail: String,
    pub area: Option<String>,
    pub deleted_at: String,
    pub deleted_by: Option<String>,
    pub reason: Option<String>,
    pub updated_at: String,
}

/// Audit log areas offered as a filter, each with the modules it covers.
pub const AREAS: [(&str, &str, &[&str]); 8] = [
    (
        "patients",
        "Patients",
        &[
            "registration",
            "profile",
            "transfusions",
            "labs",
            "consultations",
            "aid",
        ],
    ),
    ("blood_bank", "Blood bank", &["blood_donors", "demand"]),
    ("medicines", "Medicine stock", &["medicines"]),
    ("accounting", "Accounting", &["accounting"]),
    ("donations", "Financial donors", &["donations"]),
    ("staff", "Staff", &["hr"]),
    (
        "administration",
        "Administration",
        &["administration", "locations", "alerts", "dashboard"],
    ),
    ("sign_in", "Sign-in", &["auth"]),
];
pub fn area_modules(area: &str) -> Option<&'static [&'static str]> {
    AREAS.iter().find(|(k, ..)| *k == area).map(|(_, _, m)| *m)
}
pub fn area_of(module: &str) -> &'static str {
    AREAS
        .iter()
        .find(|(_, _, m)| m.contains(&module))
        .map_or("administration", |(k, ..)| k)
}
fn backup_place(target: &str) -> &'static str {
    match target {
        "local" => "this computer",
        "usb" => "the USB drive",
        "cloud" => "cloud storage",
        "sync_folder" => "the sync folder",
        _ => "another place",
    }
}
/// Fills the plain description and area of one audit entry from its module, action, reason and
/// readable record label. Never shows raw ids or action codes.
pub fn describe(e: &mut crate::modules::administration::models::AuditLog) {
    e.area = area_of(&e.module).into();
    let reason = e.reason.as_deref().unwrap_or("").trim();
    let label = e.record_label.clone();
    e.description = if let (Some(target), Some(op)) = (&e.backup_target, &e.backup_operation) {
        let place = backup_place(target);
        let kind = match op.as_str() {
            "daily" => format!("Daily backup to {place}"),
            "migration" => format!("Backup to {place} before an upgrade"),
            "safety" => format!("Safety backup to {place}"),
            "restore" => format!("Restore from {place}"),
            _ => format!("Backup to {place}"),
        };
        match (e.action.as_str(), reason) {
            (_, r) if r.starts_with("desktop update to ") => {
                format!(
                    "Desktop update {} approved, {}",
                    r.trim_start_matches("desktop update to ")
                        .trim_end_matches(" approved"),
                    kind.to_lowercase()
                )
            }
            ("CREATE", _) => format!("{kind} requested"),
            ("STATUS_CHANGE", "verified") => format!("{kind}, verified"),
            ("STATUS_CHANGE", "failed") => format!("{kind} failed"),
            ("STATUS_CHANGE", "queued") => format!("{kind}, will try again"),
            ("STATUS_CHANGE", "running") => format!("{kind} started"),
            ("RESTORE", _) => format!("{kind} applied"),
            (_, r) if !r.is_empty() => format!("{kind}: {r}"),
            _ => kind,
        }
    } else if e.module == "auth" {
        match (e.action.as_str(), reason) {
            ("CREATE", _) => "Signed in".into(),
            ("STATUS_CHANGE", "revoked") => "Sign-in ended".into(),
            ("UPDATE", _) => "Sign-in renewed".into(),
            _ => format!("Sign-in changed{}", tail(reason)),
        }
    } else if e.action == "VENDOR_SUPPORT" {
        if reason.starts_with('{') {
            "Support access granted for diagnostics".into()
        } else if reason == "health viewed" {
            "Support viewed the health check".into()
        } else {
            format!("Support access ended{}", tail(reason))
        }
    } else if e.record_label == "Licence" {
        format!("Licence {}", reason.trim_start_matches("license "))
    } else if reason.starts_with("Booking cancelled")
        || reason.starts_with("Salary approval undone")
        || reason.starts_with("Donation moved")
        || reason.starts_with("Migration 010")
    {
        format!("{label}: {reason}")
    } else if let (Some(user), Some((module, level))) = (
        label.strip_prefix("Permissions of "),
        reason.split_once(' '),
    ) {
        format!(
            "Permission for {user}: {} set to {}",
            module_label(module),
            level_label(level)
        )
    } else if reason == "CSV export requested" {
        "CSV file saved".into()
    } else {
        let verb = match e.action.as_str() {
            "CREATE" => "Added",
            "UPDATE" => "Changed",
            "STATUS_CHANGE" => "Status changed",
            "VOID" => "Cancelled",
            "RESTORE" => "Restored",
            "SOFT_DELETE" => "Deleted",
            "MERGE" => "Merged",
            _ => "Recorded",
        };
        let pretty = match (e.module.as_str(), reason) {
            ("transfusions", "Linked donation requires separate correction") => {
                "The linked blood donation is still on the original donor; use Change donor".into()
            }
            (_, "approved and posted") => "Approved and posted to the cash book".into(),
            (_, r) => r.to_string(),
        };
        format!("{verb}: {label}{}", tail(&pretty))
    };
}
/// Plain name of a permission area, as Settings shows it (src/features/administration/permissions.ts).
fn module_label(module: &str) -> &str {
    match module {
        "registration" => "Register and edit children",
        "profile" => "Patient records",
        "transfusions" => "Transfusions and bookings",
        "labs" => "Lab reports",
        "consultations" => "Checkups",
        "medicines" => "Medicine stock",
        "aid" => "Financial aid to families",
        "demand" => "Blood demand",
        "blood_donors" => "Blood donors",
        "alerts" => "Alerts and reminders",
        "locations" => "Areas and villages",
        "dashboard" => "Dashboard and reports",
        "donations" => "NGO donors and donations",
        "accounting" => "Cash book and accounts",
        "hr" => "Staff, attendance and salaries",
        "administration" => "Backups, audit log and deleted records",
        other => other,
    }
}
fn level_label(level: &str) -> &str {
    match level {
        "none" => "No access",
        "view" => "View only",
        "edit" => "View and edit",
        "full_void" => "Edit, cancel and delete",
        other => other,
    }
}
fn tail(reason: &str) -> String {
    if reason.is_empty() {
        String::new()
    } else {
        format!(", {reason}")
    }
}

#[cfg(test)]
mod tests {
    use crate::modules::administration::models::AuditLog;
    fn entry(
        module: &str,
        action: &str,
        reason: Option<&str>,
        label: &str,
        backup: Option<(&str, &str)>,
    ) -> String {
        let mut e = AuditLog {
            actor_label: "admin (Super Admin)".into(),
            record_label: label.into(),
            description: String::new(),
            area: String::new(),
            backup_target: backup.map(|b| b.0.into()),
            backup_operation: backup.map(|b| b.1.into()),
            id: String::new(),
            created_at: String::new(),
            created_by: String::new(),
            module: module.into(),
            action: action.into(),
            record_id: String::new(),
            reason: reason.map(String::from),
            trace_id: String::new(),
        };
        super::describe(&mut e);
        assert!(!e.area.is_empty());
        e.description
    }
    #[test]
    fn permission_and_clinic_settings_entries_read_in_plain_words() {
        assert_eq!(
            entry(
                "administration",
                "UPDATE",
                Some("hr full_void"),
                "Permissions of clerk",
                None
            ),
            "Permission for clerk: Staff, attendance and salaries set to Edit, cancel and delete"
        );
        assert_eq!(
            entry(
                "administration",
                "UPDATE",
                Some("Clinic schedule"),
                "Clinic settings",
                None
            ),
            "Changed: Clinic settings, Clinic schedule"
        );
    }
    #[test]
    fn every_kind_of_entry_reads_as_a_plain_sentence() {
        let cases = [
            (
                entry(
                    "administration",
                    "STATUS_CHANGE",
                    Some("verified"),
                    "Record",
                    Some(("local", "manual")),
                ),
                "Backup to this computer, verified",
            ),
            (
                entry(
                    "administration",
                    "STATUS_CHANGE",
                    Some("failed"),
                    "Record",
                    Some(("cloud", "daily")),
                ),
                "Daily backup to cloud storage failed",
            ),
            (
                entry(
                    "administration",
                    "CREATE",
                    Some("manual"),
                    "Record",
                    Some(("usb", "manual")),
                ),
                "Backup to the USB drive requested",
            ),
            (
                entry(
                    "administration",
                    "RESTORE",
                    Some("x"),
                    "Record",
                    Some(("sync_folder", "restore")),
                ),
                "Restore from the sync folder applied",
            ),
            (
                entry(
                    "administration",
                    "UPDATE",
                    Some("desktop update to 0.1.7 approved"),
                    "Record",
                    Some(("local", "safety")),
                ),
                "Desktop update 0.1.7 approved, safety backup to this computer",
            ),
            (
                entry("auth", "CREATE", None, "Sign-in session of admin", None),
                "Signed in",
            ),
            (
                entry(
                    "auth",
                    "STATUS_CHANGE",
                    Some("revoked"),
                    "Sign-in session of admin",
                    None,
                ),
                "Sign-in ended",
            ),
            (
                entry("auth", "UPDATE", None, "Sign-in session of admin", None),
                "Sign-in renewed",
            ),
            (
                entry(
                    "administration",
                    "VENDOR_SUPPORT",
                    Some("{\"scope\":\"diagnostics\"}"),
                    "Support session",
                    None,
                ),
                "Support access granted for diagnostics",
            ),
            (
                entry(
                    "administration",
                    "VENDOR_SUPPORT",
                    Some("health viewed"),
                    "Support session",
                    None,
                ),
                "Support viewed the health check",
            ),
            (
                entry(
                    "administration",
                    "VENDOR_SUPPORT",
                    Some("Done"),
                    "Support session",
                    None,
                ),
                "Support access ended, Done",
            ),
            (
                entry(
                    "hr",
                    "STATUS_CHANGE",
                    Some("Salary approval undone: Wrong month"),
                    "Salary 2026-12",
                    None,
                ),
                "Salary 2026-12: Salary approval undone: Wrong month",
            ),
            (
                entry(
                    "hr",
                    "STATUS_CHANGE",
                    Some("approved and posted"),
                    "Salary 2026-12",
                    None,
                ),
                "Status changed: Salary 2026-12, Approved and posted to the cash book",
            ),
            (
                entry(
                    "transfusions",
                    "STATUS_CHANGE",
                    Some("Booking cancelled: Booked by mistake"),
                    "Transfusion for A (R-1) due 2026-12-01",
                    None,
                ),
                "Transfusion for A (R-1) due 2026-12-01: Booking cancelled: Booked by mistake",
            ),
            (
                entry(
                    "blood_donors",
                    "UPDATE",
                    Some("Donation moved to B: Wrong card"),
                    "Blood donation by A on 2026-12-01",
                    None,
                ),
                "Blood donation by A on 2026-12-01: Donation moved to B: Wrong card",
            ),
            (
                entry(
                    "labs",
                    "UPDATE",
                    Some("Migration 010: CBC reading order"),
                    "RBC",
                    None,
                ),
                "RBC: Migration 010: CBC reading order",
            ),
            (
                entry("labs", "CREATE", None, "Serum Ferritin", None),
                "Added: Serum Ferritin",
            ),
            (
                entry(
                    "dashboard",
                    "CREATE",
                    Some("CSV export requested"),
                    "Record",
                    None,
                ),
                "CSV file saved",
            ),
            (
                entry(
                    "administration",
                    "STATUS_CHANGE",
                    Some("license mode active: signed (was demo)"),
                    "Licence",
                    None,
                ),
                "Licence mode active: signed (was demo)",
            ),
        ];
        for (got, want) in cases {
            assert_eq!(got, want);
        }
    }
    #[test]
    fn areas_cover_every_module_once() {
        let mut seen = vec![];
        for (_, _, modules) in super::AREAS {
            seen.extend(modules.iter().copied());
        }
        for m in crate::core::rbac::MODULES {
            assert_eq!(seen.iter().filter(|x| **x == m).count(), 1, "{m}");
        }
        assert_eq!(super::area_of("auth"), "sign_in");
        assert_eq!(super::area_modules("staff"), Some(&["hr"][..]));
        assert!(super::area_modules("nowhere").is_none());
    }
}
