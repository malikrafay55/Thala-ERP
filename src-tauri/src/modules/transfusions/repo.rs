use super::models::*;
use crate::core::{error::*, *};
/// The visit list page: newest visit or due date first. Without a child it walks index
/// ix_transfusions_clinical_day (migration 017) instead of sorting every visit.
pub(crate) fn clinical_sql(patient: Option<&str>) -> String {
    format!("SELECT * FROM transfusions WHERE deleted_at IS NULL
        AND {} AND (?2 IS NULL OR coalesce(performed_on,due_on)>=?2)
        AND (?3 IS NULL OR coalesce(performed_on,due_on)<=?3) AND (?4 IS NULL OR arrangement_status=?4)
        AND (?5 IS NULL OR coalesce(performed_on,due_on)<?5 OR (coalesce(performed_on,due_on)=?5
            AND (created_at<?6 OR (created_at=?6 AND id>?7))))
        ORDER BY coalesce(performed_on,due_on) DESC,created_at DESC,id LIMIT ?8", only("patient_id", 1, patient))
}
pub async fn clinical_page(
    tx: &mut Tx<'_>,
    q: &http::ClinicalFilter,
    seek: &http::Seek,
) -> Result<Vec<Transfusion>> {
    let (from, to, status) = q.criteria();
    Ok(
        sqlx::query_as(sqlx::AssertSqlSafe(clinical_sql(q.patient_id.as_deref())))
            .bind(q.patient_id.as_deref())
            .bind(from)
            .bind(to)
            .bind(status)
            .bind(seek.after(0))
            .bind(seek.after(1))
            .bind(seek.after(2))
            .bind(seek.fetch())
            .fetch_all(&mut **tx)
            .await?,
    )
}
pub async fn transfusions(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
) -> Result<Vec<Transfusion>> {
    transfusions_latest(tx, key, patient, -1).await
}
/// The newest `limit` rows in the same order as [`transfusions`]; a negative limit reads them all.
pub async fn transfusions_latest(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
    limit: i64,
) -> Result<Vec<Transfusion>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT * FROM transfusions WHERE deleted_at IS NULL AND {} AND {} ORDER BY coalesce(performed_on,due_on) DESC,created_at DESC,id LIMIT ?3", only("id", 1, key), only("patient_id", 2, patient)))).bind(key).bind(patient).bind(limit).fetch_all(&mut **tx).await?)
}
pub async fn save_transfusion(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &TransfusionInput,
    arrangement_status: &str,
    assigned_donor_id: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO transfusions(id,created_by,created_at,updated_at,patient_id,due_on,performed_on,facility,pre_hb,transfused_group,quantity,unit,actual_donor_id,reaction,reaction_notes,mismatch_reason,next_due_on,arrangement_status,assigned_donor_id) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,patient_id=excluded.patient_id,due_on=excluded.due_on,performed_on=excluded.performed_on,facility=excluded.facility,pre_hb=excluded.pre_hb,transfused_group=excluded.transfused_group,quantity=excluded.quantity,unit=excluded.unit,actual_donor_id=excluded.actual_donor_id,reaction=excluded.reaction,reaction_notes=excluded.reaction_notes,mismatch_reason=excluded.mismatch_reason,next_due_on=excluded.next_due_on,arrangement_status=excluded.arrangement_status,assigned_donor_id=excluded.assigned_donor_id").bind(key).bind(actor).bind(now()).bind(&v.patient_id).bind(&v.due_on).bind(&v.performed_on).bind(&v.facility).bind(v.pre_hb).bind(&v.transfused_group).bind(v.quantity).bind(&v.unit).bind(&v.actual_donor_id).bind(&v.reaction).bind(&v.reaction_notes).bind(&v.mismatch_reason).bind(&v.next_due_on).bind(arrangement_status).bind(assigned_donor_id).execute(&mut **tx).await?;
    Ok(())
}
pub async fn donor(tx: &mut Tx<'_>, key: &str) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM blood_donors WHERE id=? AND deleted_at IS NULL)",
    )
    .bind(key)
    .fetch_one(&mut **tx)
    .await?)
}

pub async fn supersede(
    tx: &mut Tx<'_>,
    patient: &str,
    scheduled: Option<&str>,
) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("UPDATE transfusions SET deleted_at=?1,updated_at=?1 WHERE patient_id=?2 AND deleted_at IS NULL AND performed_on IS NULL AND cancelled_at IS NULL AND due_on=?3 RETURNING id")
        .bind(now()).bind(patient).bind(scheduled).fetch_all(&mut **tx).await?)
}
pub async fn cancel(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    revision: &str,
    reason: &str,
) -> Result<()> {
    let r = sqlx::query("UPDATE transfusions SET cancelled_at=?1,cancelled_by=?2,cancel_reason=?3,updated_at=?1 WHERE id=?4 AND updated_at=?5 AND performed_on IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL")
        .bind(now()).bind(actor).bind(reason).bind(key).bind(revision)
        .execute(&mut **tx).await?;
    if r.rows_affected() != 1 {
        return Err(CONFLICT);
    }
    Ok(())
}
/// The three clinic-day times of an open booking: when the child came in, when the transfusion
/// began in the chair and when the committed donor came in.
#[derive(Clone, Default, PartialEq)]
pub struct Times {
    pub arrived_at: Option<String>,
    pub started_at: Option<String>,
    pub donor_arrived_at: Option<String>,
}
/// Writes the clinic-day times of an open booking at the revision the caller read.
pub async fn stage(tx: &mut Tx<'_>, key: &str, t: &Times, revision: &str) -> Result<()> {
    let r = sqlx::query("UPDATE transfusions SET arrived_at=?1,started_at=?2,donor_arrived_at=?3,updated_at=?4 WHERE id=?5 AND updated_at=?6 AND performed_on IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL")
        .bind(&t.arrived_at).bind(&t.started_at).bind(&t.donor_arrived_at).bind(now()).bind(key).bind(revision)
        .execute(&mut **tx).await?;
    if r.rows_affected() != 1 {
        return Err(CONFLICT);
    }
    Ok(())
}
/// Clears the clinic-day times of an open booking (it moved to another day); true when any was set.
pub async fn clear_times(tx: &mut Tx<'_>, key: &str) -> Result<bool> {
    let r = sqlx::query("UPDATE transfusions SET arrived_at=NULL,started_at=NULL,donor_arrived_at=NULL WHERE id=?1 AND performed_on IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL
        AND (arrived_at IS NOT NULL OR started_at IS NOT NULL OR donor_arrived_at IS NOT NULL)")
        .bind(key).execute(&mut **tx).await?;
    Ok(r.rows_affected() == 1)
}
/// True when an open booking holds a donor committed (not yet blood arranged).
pub async fn donor_committed(tx: &mut Tx<'_>, key: &str) -> Result<bool> {
    Ok(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM transfusions WHERE id=?1 AND arrangement_status='donor_committed' AND assigned_donor_id IS NOT NULL AND performed_on IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL")
        .bind(key).fetch_one(&mut **tx).await? > 0)
}
pub async fn deferred_donors(tx: &mut Tx<'_>, ids: &[&str]) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("SELECT id FROM blood_donors WHERE status<>'eligible' AND id IN (SELECT value FROM json_each(?))")
        .bind(serde_json::to_string(ids).map_err(|_| INTERNAL)?).fetch_all(&mut **tx).await?)
}
#[cfg(test)]
mod tests {
    /// R1 #9: the whole-clinic visit list, first page and later pages, reads index
    /// ix_transfusions_clinical_day in order with no sort of every visit.
    #[tokio::test]
    async fn the_visit_list_pages_through_its_index_without_sorting() {
        let db = crate::core::db::memory().await.unwrap();
        for after in [None, Some(("2026-01-01", "t", "x"))] {
            let plan: Vec<String> = sqlx::query(sqlx::AssertSqlSafe(format!(
                "EXPLAIN QUERY PLAN {}",
                super::clinical_sql(None)
            )))
            .bind(None::<String>)
            .bind(None::<String>)
            .bind(None::<String>)
            .bind(None::<String>)
            .bind(after.map(|a| a.0))
            .bind(after.map(|a| a.1))
            .bind(after.map(|a| a.2))
            .bind(26)
            .fetch_all(&db)
            .await
            .unwrap()
            .iter()
            .map(|r| sqlx::Row::get::<String, _>(r, 3))
            .collect();
            let plan = plan.join("; ");
            assert!(
                plan.contains("ix_transfusions_clinical_day") && !plan.contains("TEMP B-TREE"),
                "{plan}"
            );
        }
    }
}
