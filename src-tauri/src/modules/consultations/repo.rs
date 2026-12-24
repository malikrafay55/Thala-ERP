use super::models::*;
use crate::core::{error::*, *};
pub async fn clinical_page(
    tx: &mut Tx<'_>,
    q: &http::ClinicalFilter,
    seek: &http::Seek,
) -> Result<Vec<Consultation>> {
    let (from, to, status) = q.criteria();
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT * FROM doctor_consultations WHERE deleted_at IS NULL
        AND {} AND (?2 IS NULL OR coalesce(completed_on,scheduled_on)>=?2)
        AND (?3 IS NULL OR coalesce(completed_on,scheduled_on)<=?3) AND (?4 IS NULL OR status=?4)
        AND (?5 IS NULL OR coalesce(completed_on,scheduled_on)<?5 OR (coalesce(completed_on,scheduled_on)=?5
            AND (created_at<?6 OR (created_at=?6 AND id>?7))))
        ORDER BY coalesce(completed_on,scheduled_on) DESC,created_at DESC,id LIMIT ?8", only("patient_id", 1, q.patient_id.as_deref()))))
        .bind(q.patient_id.as_deref()).bind(from).bind(to).bind(status)
        .bind(seek.after(0)).bind(seek.after(1)).bind(seek.after(2))
        .bind(seek.fetch()).fetch_all(&mut **tx).await?)
}
pub async fn doctor_consultations(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
) -> Result<Vec<Consultation>> {
    doctor_consultations_latest(tx, key, patient, -1).await
}
/// The newest `limit` rows in the same order as [`doctor_consultations`]; a negative limit reads them all.
pub async fn doctor_consultations_latest(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
    limit: i64,
) -> Result<Vec<Consultation>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT * FROM doctor_consultations WHERE deleted_at IS NULL AND {} AND {} ORDER BY coalesce(completed_on,scheduled_on) DESC,created_at DESC,id LIMIT ?3", only("id", 1, key), only("patient_id", 2, patient)))).bind(key).bind(patient).bind(limit).fetch_all(&mut **tx).await?)
}
pub async fn save_doctor_consultation(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &ConsultationInput,
    previous_id: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO doctor_consultations(id,created_by,created_at,updated_at,patient_id,scheduled_on,status,doctor,facility,purpose,completed_on,weight_kg,height_cm,instructions,treatment,follow_up_on,previous_id) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,patient_id=excluded.patient_id,scheduled_on=excluded.scheduled_on,status=excluded.status,doctor=excluded.doctor,facility=excluded.facility,purpose=excluded.purpose,completed_on=excluded.completed_on,weight_kg=excluded.weight_kg,height_cm=excluded.height_cm,instructions=excluded.instructions,treatment=excluded.treatment,follow_up_on=excluded.follow_up_on,previous_id=excluded.previous_id").bind(key).bind(actor).bind(now()).bind(&v.patient_id).bind(&v.scheduled_on).bind(&v.status).bind(&v.doctor).bind(&v.facility).bind(&v.purpose).bind(&v.completed_on).bind(v.weight_kg).bind(v.height_cm).bind(&v.instructions).bind(&v.treatment).bind(&v.follow_up_on).bind(previous_id).execute(&mut **tx).await?;
    Ok(())
}

/// Closes scheduled visits of the same doctor, facility and purpose that a completion replaces:
/// those due on or before the completion day, and the booking it names by date when it is early.
pub async fn supersede(
    tx: &mut Tx<'_>,
    visit: &ConsultationInput,
    day: &str,
) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("UPDATE doctor_consultations SET deleted_at=?1,updated_at=?1 WHERE patient_id=?2 AND deleted_at IS NULL AND status='scheduled' AND (scheduled_on<=?3 OR scheduled_on=?7) AND trim(doctor)=trim(?4) COLLATE NOCASE AND trim(facility)=trim(?5) COLLATE NOCASE AND trim(purpose)=trim(?6) COLLATE NOCASE RETURNING id")
        .bind(now()).bind(&visit.patient_id).bind(day).bind(&visit.doctor).bind(&visit.facility).bind(&visit.purpose).bind(&visit.scheduled_on).fetch_all(&mut **tx).await?)
}
