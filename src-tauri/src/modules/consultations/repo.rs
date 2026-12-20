use super::models::*;
use crate::core::{error::*, *};
pub async fn doctor_consultations(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
) -> Result<Vec<Consultation>> {
    Ok(sqlx::query_as("SELECT * FROM doctor_consultations WHERE deleted_at IS NULL AND (?1 IS NULL OR id=?1) AND (?2 IS NULL OR patient_id=?2) ORDER BY coalesce(completed_on,scheduled_on) DESC,created_at DESC,id").bind(key).bind(patient).fetch_all(&mut **tx).await?)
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

pub async fn supersede(tx: &mut Tx<'_>, patient: &str, day: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("UPDATE doctor_consultations SET deleted_at=?1,updated_at=?1 WHERE patient_id=?2 AND deleted_at IS NULL AND status='scheduled' AND scheduled_on<=?3 RETURNING id")
        .bind(now()).bind(patient).bind(day).fetch_all(&mut **tx).await?)
}
