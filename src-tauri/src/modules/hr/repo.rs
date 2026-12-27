use super::models::*;
use crate::core::{error::*, Tx};
use crate::core::{id, now, only};
pub async fn directory(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<Staff>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT * FROM staff WHERE deleted_at IS NULL AND {} ORDER BY name,id",
        only("id", 1, key)
    )))
    .bind(key)
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn insert(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    v: &StaffInput,
    code: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO staff(id,created_at,updated_at,created_by,name,cnic,phone,address,designation,joined_on,status,base_paisa,staff_code) VALUES(?1,?2,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)").bind(key).bind(now()).bind(actor).bind(&v.name).bind(&v.cnic).bind(&v.phone).bind(&v.address).bind(&v.designation).bind(&v.joined_on).bind(&v.status).bind(v.base_paisa).bind(code).execute(&mut **tx).await?;
    Ok(())
}
pub async fn update(tx: &mut Tx<'_>, key: &str, v: &StaffInput) -> Result<()> {
    sqlx::query("UPDATE staff SET updated_at=?,name=?,cnic=?,phone=?,address=?,designation=?,joined_on=?,status=?,base_paisa=? WHERE id=?").bind(now()).bind(&v.name).bind(&v.cnic).bind(&v.phone).bind(&v.address).bind(&v.designation).bind(&v.joined_on).bind(&v.status).bind(v.base_paisa).bind(key).execute(&mut **tx).await?;
    Ok(())
}
pub async fn earlier(tx: &mut Tx<'_>, key: &str, date: &str) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM staff_attendance WHERE staff_id=?1 AND work_date<?2 UNION ALL SELECT 1 FROM payroll_items i JOIN payroll_runs r ON r.id=i.run_id WHERE i.staff_id=?1 AND r.month<substr(?2,1,7))").bind(key).bind(date).fetch_one(&mut **tx).await?)
}
pub async fn attendance(
    tx: &mut Tx<'_>,
    month: &str,
    staff: Option<&str>,
) -> Result<Vec<Attendance>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT * FROM staff_attendance WHERE deleted_at IS NULL AND work_date BETWEEN ?1||'-01' AND ?1||'-31' AND {} ORDER BY work_date,staff_id", only("staff_id", 2, staff)))).bind(month).bind(staff).fetch_all(&mut **tx).await?)
}
pub async fn attendance_locked(tx: &mut Tx<'_>, month: &str) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM payroll_runs WHERE month=? AND status='approved' AND deleted_at IS NULL)").bind(month).fetch_one(&mut **tx).await?)
}
pub async fn mark(tx: &mut Tx<'_>, actor: &str, v: &AttendanceInput) -> Result<Attendance> {
    Ok(sqlx::query_as("INSERT INTO staff_attendance(id,created_at,updated_at,created_by,staff_id,work_date,status) VALUES(?1,?2,?2,?3,?4,?5,?6) ON CONFLICT(staff_id,work_date) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at,deleted_at=NULL RETURNING *").bind(id()).bind(now()).bind(actor).bind(&v.staff_id).bind(&v.work_date).bind(&v.status).fetch_one(&mut **tx).await?)
}
pub async fn runs(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<PayrollRun>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT r.*,z.id IS NOT NULL voided,(SELECT coalesce(sum(i.net_paisa),0) FROM payroll_items i WHERE i.run_id=r.id AND i.deleted_at IS NULL) total_paisa,(SELECT count(*) FROM payroll_items i WHERE i.run_id=r.id AND i.deleted_at IS NULL) staff_count FROM payroll_runs r LEFT JOIN accounting_vouchers v ON v.payroll_id=r.id LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE r.deleted_at IS NULL AND {} ORDER BY r.month DESC", only("r.id", 1, key)))).bind(key).fetch_all(&mut **tx).await?)
}
pub async fn draft(tx: &mut Tx<'_>, actor: &str, key: &str, v: &PayrollRunInput) -> Result<()> {
    sqlx::query("INSERT INTO payroll_runs(id,created_at,updated_at,created_by,month,status,account_id) VALUES(?1,?2,?2,?3,?4,'draft',?5)").bind(key).bind(now()).bind(actor).bind(&v.month).bind(&v.account_id).execute(&mut **tx).await?;
    Ok(())
}
pub async fn snapshot(tx: &mut Tx<'_>, actor: &str, key: &str, m: &Staff) -> Result<String> {
    let item = id();
    sqlx::query("INSERT INTO payroll_items(id,created_at,updated_at,created_by,run_id,staff_id,base_paisa,allowance_paisa,deduction_paisa,advance_paisa) VALUES(?1,?2,?2,?3,?4,?5,?6,0,0,0)").bind(&item).bind(now()).bind(actor).bind(key).bind(&m.id).bind(m.base_paisa).execute(&mut **tx).await?;
    Ok(item)
}
pub async fn items(
    tx: &mut Tx<'_>,
    run: Option<&str>,
    key: Option<&str>,
) -> Result<Vec<PayrollItem>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT i.*,s.name,s.staff_code,
        (SELECT count(*) FROM staff_attendance a WHERE a.staff_id=i.staff_id AND a.deleted_at IS NULL AND a.work_date BETWEEN r.month||'-01' AND r.month||'-31' AND a.status='absent') AS absent_days,
        (SELECT count(*) FROM staff_attendance a WHERE a.staff_id=i.staff_id AND a.deleted_at IS NULL AND a.work_date BETWEEN r.month||'-01' AND r.month||'-31' AND a.status='half_day') AS half_days,
        (s.joined_on > r.month||'-01' OR s.status='resigned') AS possible_partial_month
        FROM payroll_items i JOIN staff s ON i.staff_id=s.id JOIN payroll_runs r ON r.id=i.run_id WHERE i.deleted_at IS NULL AND {} AND {} ORDER BY s.name,i.id", only("i.run_id", 1, run), only("i.id", 2, key)))).bind(run).bind(key).fetch_all(&mut **tx).await?)
}
pub async fn adjust(tx: &mut Tx<'_>, old: &PayrollItem, v: &Adjustment) -> Result<()> {
    let time = now();
    sqlx::query("UPDATE payroll_items SET updated_at=?,allowance_paisa=?,deduction_paisa=?,advance_paisa=? WHERE id=?").bind(&time).bind(v.allowance_paisa).bind(v.deduction_paisa).bind(v.advance_paisa).bind(&old.id).execute(&mut **tx).await?;
    if sqlx::query("UPDATE payroll_runs SET updated_at=? WHERE id=? AND status='draft'")
        .bind(time)
        .bind(&old.run_id)
        .execute(&mut **tx)
        .await?
        .rows_affected()
        != 1
    {
        return Err(CONFLICT);
    }
    Ok(())
}
pub async fn approve(tx: &mut Tx<'_>, key: &str, actor: &str) -> Result<()> {
    if sqlx::query("UPDATE payroll_runs SET updated_at=?1,approved_at=?1,approved_by=?2,status='approved' WHERE id=?3 AND status='draft'").bind(now()).bind(actor).bind(key).execute(&mut **tx).await?.rows_affected()!=1{return Err(CONFLICT)}
    Ok(())
}

pub async fn next_code(tx: &mut Tx<'_>) -> Result<String> {
    Ok(
        // One more than the highest STF number ever given, archived staff included, so a code is
        // never reused even after a gap (count(*)+1 could repeat an existing code).
        sqlx::query_scalar("SELECT printf('STF-%04d',coalesce(max(CAST(substr(staff_code,5) AS INTEGER)),0)+1) FROM staff WHERE staff_code GLOB 'STF-[0-9]*'")
            .fetch_one(&mut **tx)
            .await?,
    )
}
/// Soft deletes an approved run as undone, with who and why. Fails when it changed meanwhile.
pub async fn undo(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    revision: &str,
    reason: &str,
) -> Result<()> {
    let stamp = now();
    if sqlx::query("UPDATE payroll_runs SET deleted_at=?1,updated_at=?1,deleted_by=?2,delete_reason=?3 WHERE id=?4 AND status='approved' AND deleted_at IS NULL AND updated_at=?5")
        .bind(&stamp).bind(actor).bind(reason).bind(key).bind(revision)
        .execute(&mut **tx).await?.rows_affected() != 1
    {
        return Err(CONFLICT);
    }
    Ok(())
}
pub async fn voucher_of(tx: &mut Tx<'_>, run: &str) -> Result<Option<String>> {
    Ok(
        sqlx::query_scalar("SELECT id FROM accounting_vouchers WHERE payroll_id=?")
            .bind(run)
            .fetch_optional(&mut **tx)
            .await?,
    )
}
/// Non-deleted attendance marks of a month, counted by staff and status.
pub async fn month_counts(
    tx: &mut Tx<'_>,
    month: &str,
) -> Result<Vec<(String, String, i64, String)>> {
    Ok(sqlx::query_as("SELECT staff_id,status,count(*),max(work_date) FROM staff_attendance WHERE deleted_at IS NULL AND work_date BETWEEN ?1||'-01' AND ?1||'-31' GROUP BY staff_id,status")
        .bind(month).fetch_all(&mut **tx).await?)
}
pub async fn marked_days(tx: &mut Tx<'_>, month: &str) -> Result<Vec<(String, String)>> {
    Ok(sqlx::query_as("SELECT staff_id,work_date FROM staff_attendance WHERE deleted_at IS NULL AND work_date BETWEEN ?1||'-01' AND ?1||'-31'")
        .bind(month).fetch_all(&mut **tx).await?)
}
pub async fn runs_with_deleted(tx: &mut Tx<'_>, key: &str) -> Result<Option<PayrollRun>> {
    Ok(sqlx::query_as("SELECT r.*,z.id IS NOT NULL voided,(SELECT coalesce(sum(i.net_paisa),0) FROM payroll_items i WHERE i.run_id=r.id AND i.deleted_at IS NULL) total_paisa,(SELECT count(*) FROM payroll_items i WHERE i.run_id=r.id AND i.deleted_at IS NULL) staff_count FROM payroll_runs r LEFT JOIN accounting_vouchers v ON v.payroll_id=r.id LEFT JOIN voucher_voids z ON z.voucher_id=v.id WHERE r.id=?")
        .bind(key).fetch_optional(&mut **tx).await?)
}
/// Staff who have at least one attendance mark in `month` (resigned staff are paid for it).
pub async fn marked_in(tx: &mut Tx<'_>, month: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar("SELECT DISTINCT staff_id FROM staff_attendance WHERE deleted_at IS NULL AND work_date BETWEEN ?1||'-01' AND ?1||'-31'")
        .bind(month).fetch_all(&mut **tx).await?)
}
