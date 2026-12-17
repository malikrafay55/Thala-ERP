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
    if let Some((owner,old))=sqlx::query_as::<_,(String,Option<String>)>("SELECT created_by,changes_json FROM audit_logs WHERE record_id=? AND action='CREATE' LIMIT 1").bind(key).fetch_optional(&mut **tx).await?{
return if owner==actor && old.as_ref()==Some(&snapshot){Ok(true)}else{Err(CONFLICT)}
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
    let Some((owner,stored))=sqlx::query_as::<_,(String,Option<String>)>("SELECT created_by,changes_json FROM audit_logs WHERE record_id=? AND action='CREATE' LIMIT 1").bind(key).fetch_optional(&mut **tx).await? else{return Ok(None)};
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
