use super::models::*;
/// CBC readings in the order clinicians read them (names compared lower case without spaces).
pub const CBC_ORDER: [&str; 8] = [
    "hb",
    "wbc",
    "platelets",
    "rbc",
    "hct/pcv",
    "mcv",
    "mch",
    "mchc",
];
/// Names migration 008 gives the default categories and readings, and the sentence-case names a
/// new clinic starts with ("and" for "&"). Applied only by `seed_defaults`, which runs once in
/// first-run setup, so clinics that already have the 008 names (or renamed them) keep theirs.
pub const SENTENCE_CASE: [(&str, &str); 10] = [
    ("Serum Ferritin", "Serum ferritin"),
    ("Calcium & Endocrine", "Calcium and endocrine"),
    ("Hb Electrophoresis", "Hb electrophoresis"),
    ("Viral Screening", "Viral screening"),
    ("Total Bilirubin", "Total bilirubin"),
    ("Alkaline Phosphatase (ALP)", "Alkaline phosphatase (ALP)"),
    ("Serum Creatinine", "Serum creatinine"),
    ("Blood Urea", "Blood urea"),
    ("Serum Calcium", "Serum calcium"),
    ("Fasting Blood Sugar", "Fasting blood sugar"),
];
use crate::core::{error::*, *};
pub async fn lab_test_types(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<LabTestType>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT * FROM lab_test_types WHERE deleted_at IS NULL AND {} ORDER BY name,id",
        only("id", 1, key)
    )))
    .bind(key)
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn save_lab_test_type(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &LabTestTypeInput,
) -> Result<()> {
    sqlx::query("INSERT INTO lab_test_types(id,created_by,created_at,updated_at,name) VALUES(?1,?2,?3,?3,?4) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,name=excluded.name").bind(key).bind(actor).bind(now()).bind(&v.name).execute(&mut **tx).await?;
    Ok(())
}
pub async fn historical_metrics(tx: &mut Tx<'_>) -> Result<Vec<LabMetric>> {
    Ok(
        sqlx::query_as("SELECT * FROM lab_metrics ORDER BY display_order,name,id")
            .fetch_all(&mut **tx)
            .await?,
    )
}
pub async fn lab_metrics(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<LabMetric>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT * FROM lab_metrics WHERE deleted_at IS NULL AND {} ORDER BY display_order,name,id",
        only("id", 1, key)
    )))
    .bind(key)
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn restore_matching_metric(
    tx: &mut Tx<'_>,
    v: &LabMetricInput,
) -> Result<Option<String>> {
    Ok(sqlx::query_scalar("UPDATE lab_metrics SET deleted_at=NULL, updated_at=? WHERE test_type_id=? AND name=? AND unit=? AND deleted_at IS NOT NULL RETURNING id")
        .bind(now()).bind(&v.test_type_id).bind(&v.name).bind(&v.unit)
        .fetch_optional(&mut **tx).await?)
}
pub async fn save_lab_metric(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &LabMetricInput,
) -> Result<()> {
    sqlx::query("INSERT INTO lab_metrics(id,created_by,created_at,updated_at,test_type_id,name,unit) VALUES(?1,?2,?3,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,test_type_id=excluded.test_type_id,name=excluded.name,unit=excluded.unit").bind(key).bind(actor).bind(now()).bind(&v.test_type_id).bind(&v.name).bind(&v.unit).execute(&mut **tx).await?;
    Ok(())
}
pub async fn lab_orders(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
) -> Result<Vec<LabOrder>> {
    lab_orders_latest(tx, key, patient, -1).await
}
/// The newest `limit` rows in the same order as [`lab_orders`]; a negative limit reads them all.
pub async fn lab_orders_latest(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
    limit: i64,
) -> Result<Vec<LabOrder>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT * FROM lab_orders WHERE deleted_at IS NULL AND {} AND {} ORDER BY due_on DESC,created_at DESC,id LIMIT ?3", only("id", 1, key), only("patient_id", 2, patient)))).bind(key).bind(patient).bind(limit).fetch_all(&mut **tx).await?)
}
pub async fn close_open_orders(tx: &mut Tx<'_>, patient: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("UPDATE lab_orders SET deleted_at=?1,updated_at=?1 WHERE patient_id=?2 AND deleted_at IS NULL AND report_id IS NULL RETURNING id")
        .bind(now()).bind(patient).fetch_all(&mut **tx).await?)
}
pub async fn save_lab_order(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &LabOrderInput,
    report_id: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO lab_orders(id,created_by,created_at,updated_at,patient_id,test_type_id,due_on,report_id) VALUES(?1,?2,?3,?3,?4,?5,?6,?7) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,patient_id=excluded.patient_id,test_type_id=excluded.test_type_id,due_on=excluded.due_on,report_id=excluded.report_id").bind(key).bind(actor).bind(now()).bind(&v.patient_id).bind(&v.test_type_id).bind(&v.due_on).bind(report_id).execute(&mut **tx).await?;
    Ok(())
}
pub async fn clinical_page(
    tx: &mut Tx<'_>,
    q: &http::ClinicalFilter,
    seek: &http::Seek,
) -> Result<Vec<LabReport>> {
    let (from, to, status) = q.criteria();
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT * FROM lab_reports WHERE deleted_at IS NULL
        AND {} AND (?2 IS NULL OR test_date>=?2)
        AND (?3 IS NULL OR test_date<=?3) AND (?4 IS NULL OR ''=?4)
        AND (?5 IS NULL OR test_date<?5 OR (test_date=?5
            AND (created_at<?6 OR (created_at=?6 AND id>?7))))
        ORDER BY test_date DESC,created_at DESC,id LIMIT ?8",
        only("patient_id", 1, q.patient_id.as_deref())
    )))
    .bind(q.patient_id.as_deref())
    .bind(from)
    .bind(to)
    .bind(status)
    .bind(seek.after(0))
    .bind(seek.after(1))
    .bind(seek.after(2))
    .bind(seek.fetch())
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn lab_reports(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
) -> Result<Vec<LabReport>> {
    lab_reports_latest(tx, key, patient, -1).await
}
/// The newest `limit` rows in the same order as [`lab_reports`]; a negative limit reads them all.
pub async fn lab_reports_latest(
    tx: &mut Tx<'_>,
    key: Option<&str>,
    patient: Option<&str>,
    limit: i64,
) -> Result<Vec<LabReport>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT * FROM lab_reports WHERE deleted_at IS NULL AND {} AND {} ORDER BY test_date DESC,created_at DESC,id LIMIT ?3", only("id", 1, key), only("patient_id", 2, patient)))).bind(key).bind(patient).bind(limit).fetch_all(&mut **tx).await?)
}
pub async fn save_lab_report(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &LabReportInput,
) -> Result<()> {
    sqlx::query("INSERT INTO lab_reports(id,created_by,created_at,updated_at,patient_id,test_type_id,test_date,lab_name,notes,extra_data) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,patient_id=excluded.patient_id,test_type_id=excluded.test_type_id,test_date=excluded.test_date,lab_name=excluded.lab_name,notes=excluded.notes,extra_data=excluded.extra_data").bind(key).bind(actor).bind(now()).bind(&v.patient_id).bind(&v.test_type_id).bind(&v.test_date).bind(&v.lab_name).bind(&v.notes).bind(&v.extra_data).execute(&mut **tx).await?;
    Ok(())
}
pub async fn readings(
    tx: &mut Tx<'_>,
    ids: &[&str],
) -> Result<std::collections::HashMap<String, Vec<Reading>>> {
    use sqlx::{FromRow, Row};
    let mut groups = std::collections::HashMap::<String, Vec<Reading>>::new();
    if ids.is_empty() {
        return Ok(groups);
    }
    for row in sqlx::query("SELECT v.* FROM lab_report_values v LEFT JOIN lab_metrics m ON m.id=v.metric_id WHERE v.report_id IN (SELECT value FROM json_each(?)) AND v.deleted_at IS NULL ORDER BY coalesce(m.display_order,1000),lower(m.name),v.metric_id")
        .bind(serde_json::to_string(ids).map_err(|_| INTERNAL)?).fetch_all(&mut **tx).await? {
        groups.entry(row.try_get("report_id")?).or_default().push(Reading::from_row(&row)?);
    }
    Ok(groups)
}
pub async fn set_value(
    tx: &mut Tx<'_>,
    actor: &str,
    key: &str,
    v: &Reading,
) -> Result<(String, bool)> {
    Ok(sqlx::query_as("INSERT INTO lab_report_values(id,created_by,created_at,updated_at,report_id,metric_id,value,reference_low,reference_high,reference_source) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(report_id,metric_id) DO UPDATE SET updated_at=excluded.updated_at,deleted_at=NULL,value=excluded.value,reference_low=excluded.reference_low,reference_high=excluded.reference_high,reference_source=excluded.reference_source RETURNING id,created_at=updated_at").bind(id()).bind(actor).bind(now()).bind(key).bind(&v.metric_id).bind(v.value).bind(v.reference_low).bind(v.reference_high).bind(&v.reference_source).fetch_one(&mut **tx).await?)
}
pub async fn remove_value(tx: &mut Tx<'_>, key: &str, metric: &str) -> Result<String> {
    Ok(sqlx::query_scalar("UPDATE lab_report_values SET deleted_at=?1,updated_at=?1 WHERE report_id=?2 AND metric_id=?3 RETURNING id").bind(now()).bind(key).bind(metric).fetch_one(&mut **tx).await?)
}
pub async fn touch(tx: &mut Tx<'_>, key: &str) -> Result<()> {
    sqlx::query("UPDATE lab_reports SET updated_at=? WHERE id=?")
        .bind(now())
        .bind(key)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
/// Reports and orders per live category (the history `used_lab_test_type` guards).
pub async fn lab_type_usage(tx: &mut Tx<'_>) -> Result<Vec<LabTypeUsage>> {
    Ok(sqlx::query_as("SELECT t.id test_type_id, (SELECT count(*) FROM lab_reports r WHERE r.test_type_id=t.id) reports, (SELECT count(*) FROM lab_orders o WHERE o.test_type_id=t.id) orders FROM lab_test_types t WHERE t.deleted_at IS NULL ORDER BY t.name,t.id").fetch_all(&mut **tx).await?)
}
pub async fn used_lab_test_type(tx: &mut Tx<'_>, key: &str) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM lab_reports WHERE test_type_id=?1 UNION ALL SELECT 1 FROM lab_orders WHERE test_type_id=?1 UNION ALL SELECT 1 FROM lab_metrics WHERE test_type_id=?1 AND deleted_at IS NULL)").bind(key).fetch_one(&mut **tx).await?)
}
pub async fn retire_lab_test_type(tx: &mut Tx<'_>, key: &str) -> Result<LabTestType> {
    Ok(sqlx::query_as(
        "UPDATE lab_test_types SET deleted_at=?1,updated_at=?1 WHERE id=?2 RETURNING *",
    )
    .bind(now())
    .bind(key)
    .fetch_one(&mut **tx)
    .await?)
}
pub async fn copy_order(tx: &mut Tx<'_>, previous: &str, replacement: &str) -> Result<()> {
    sqlx::query("UPDATE lab_metrics SET display_order=(SELECT display_order FROM lab_metrics WHERE id=?) WHERE id=?")
        .bind(previous).bind(replacement).execute(&mut **tx).await?;
    Ok(())
}
pub async fn used_lab_metric(tx: &mut Tx<'_>, key: &str) -> Result<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM lab_report_values WHERE metric_id=?1)")
            .bind(key)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn retire_lab_metric(tx: &mut Tx<'_>, key: &str) -> Result<LabMetric> {
    Ok(
        sqlx::query_as(
            "UPDATE lab_metrics SET deleted_at=?1,updated_at=?1 WHERE id=?2 RETURNING *",
        )
        .bind(now())
        .bind(key)
        .fetch_one(&mut **tx)
        .await?,
    )
}

pub async fn default_ids(tx: &mut Tx<'_>) -> Result<Vec<String>> {
    Ok(
        sqlx::query_scalar("SELECT id FROM lab_test_types UNION ALL SELECT id FROM lab_metrics")
            .fetch_all(&mut **tx)
            .await?,
    )
}
pub async fn seed_defaults(tx: &mut Tx<'_>, actor: &str) -> Result<()> {
    for statement in include_str!("../../../migrations/008_lab_defaults.sql")
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        sqlx::query(statement)
            .persistent(false)
            .execute(&mut **tx)
            .await?;
    }
    sqlx::query("INSERT OR IGNORE INTO lab_test_types(id,created_at,updated_at,created_by,name) VALUES(?1,?2,?2,?3,'Other')").bind(id()).bind(now()).bind(actor).execute(&mut **tx).await?;
    // A new clinic's defaults in sentence case. Only rows this setup just inserted carry the
    // 008 names, and a name is left alone if the sentence-case one is already taken.
    for (from, to) in SENTENCE_CASE.iter() {
        sqlx::query("UPDATE lab_test_types SET name=?2 WHERE name=?1 AND NOT EXISTS(SELECT 1 FROM lab_test_types WHERE name=?2)")
            .bind(from).bind(to).execute(&mut **tx).await?;
        sqlx::query("UPDATE lab_metrics SET name=?2 WHERE name=?1 AND NOT EXISTS(SELECT 1 FROM lab_metrics m WHERE m.test_type_id=lab_metrics.test_type_id AND m.name=?2 AND m.unit=lab_metrics.unit)")
            .bind(from).bind(to).execute(&mut **tx).await?;
    }
    // 008 seeds MCV before RBC; new clinics get the reading order migration 010 gives older ones.
    for (position, label) in CBC_ORDER.iter().enumerate() {
        sqlx::query("UPDATE lab_metrics SET display_order=?1 WHERE replace(lower(trim(name)),' ','')=?2 AND test_type_id IN (SELECT id FROM lab_test_types WHERE lower(trim(name))='cbc')")
            .bind(position as i64 + 1).bind(label).execute(&mut **tx).await?;
    }
    Ok(())
}
/// A retired category with this exact name is brought back (AG 1.4); its retired metrics come
/// back one by one when they are added again. Returns its id.
pub async fn revive_lab_test_type(tx: &mut Tx<'_>, name: &str) -> Result<Option<String>> {
    Ok(sqlx::query_scalar("UPDATE lab_test_types SET deleted_at=NULL,updated_at=? WHERE name=? AND deleted_at IS NOT NULL RETURNING id")
        .bind(now()).bind(name).fetch_optional(&mut **tx).await?)
}
