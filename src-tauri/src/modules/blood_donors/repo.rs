use super::models::*;
use crate::core::{error::*, Tx};
use crate::core::{now, only};
pub async fn linked_donations(tx: &mut Tx<'_>, ids: &[&str]) -> Result<Vec<(String, String)>> {
    Ok(sqlx::query_as("SELECT transfusion_id, donor_id FROM blood_donations WHERE deleted_at IS NULL AND transfusion_id IN (SELECT value FROM json_each(?))")
        .bind(serde_json::to_string(ids).map_err(|_| INTERNAL)?).fetch_all(&mut **tx).await?)
}
pub async fn rows(tx: &mut Tx<'_>, key: Option<&str>, on: &str) -> Result<Vec<BloodDonor>> {
    use crate::modules::locations::models::AREA_LABEL;
    Ok(sqlx::query_as(&format!("WITH provisional AS (
        SELECT tr.actual_donor_id, max(tr.performed_on) AS last_use
        FROM transfusions tr
        WHERE tr.deleted_at IS NULL AND tr.performed_on IS NOT NULL AND tr.actual_donor_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM blood_donations bd WHERE bd.transfusion_id=tr.id
            AND bd.donor_id=tr.actual_donor_id AND bd.deleted_at IS NULL)
        GROUP BY tr.actual_donor_id
    ), availability AS (
        SELECT b.*, date(max(coalesce(last_use,''),coalesce(last_donation_date,'')),'+90 days') AS available_on
        FROM blood_donors b LEFT JOIN provisional ON provisional.actual_donor_id=b.id
    )
    SELECT b.id,b.created_at,b.updated_at,b.created_by,b.name,b.blood_group,b.phone,b.village_id,
    b.dob,b.gender,b.last_donation_date,b.available_on next_eligible_date,b.status,b.reason,t.district_id,v.tehsil_id,{AREA_LABEL} area,r.id reserved,(b.status='eligible' AND (b.available_on IS NULL OR b.available_on<=?1)) ready,CASE b.status WHEN 'permanently_deferred' THEN 'Permanently deferred' WHEN 'temporarily_deferred' THEN 'Temporarily deferred' END eligibility_note FROM availability b JOIN villages v ON b.village_id=v.id JOIN tehsils t ON v.tehsil_id=t.id JOIN districts d ON t.district_id=d.id LEFT JOIN transfusions r ON r.assigned_donor_id=b.id AND r.performed_on IS NULL AND r.deleted_at IS NULL AND r.cancelled_at IS NULL WHERE b.deleted_at IS NULL AND {} ORDER BY b.created_at DESC,b.id", only("b.id", 2, key))).bind(on).bind(key).fetch_all(&mut **tx).await?)
}
pub async fn save(tx: &mut Tx<'_>, actor: &str, key: &str, v: &BloodDonorInput) -> Result<()> {
    if !sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM villages WHERE id=? AND deleted_at IS NULL)",
    )
    .bind(&v.village_id)
    .fetch_one(&mut **tx)
    .await?
    {
        return Err(INVALID);
    }
    sqlx::query("INSERT INTO blood_donors(id,created_by,created_at,updated_at,name,blood_group,phone,village_id,dob,gender,status,reason) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8,?9,?10,?11) ON CONFLICT(id) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at,blood_group=excluded.blood_group,phone=excluded.phone,village_id=excluded.village_id,dob=excluded.dob,gender=excluded.gender,status=excluded.status,reason=excluded.reason").bind(key).bind(actor).bind(now()).bind(&v.name).bind(&v.blood_group).bind(&v.phone).bind(&v.village_id).bind(&v.dob).bind(&v.gender).bind(&v.status).bind(&v.reason).execute(&mut **tx).await?;
    Ok(())
}
pub async fn events(tx: &mut Tx<'_>, key: Option<&str>) -> Result<Vec<BloodDonation>> {
    Ok(sqlx::query_as(&format!(
        "SELECT * FROM blood_donations WHERE deleted_at IS NULL AND {} ORDER BY donated_on DESC,id",
        only("id", 1, key)
    ))
    .bind(key)
    .fetch_all(&mut **tx)
    .await?)
}
/// A donation may link only to a transfusion this donor gave for.
pub async fn check_link(tx: &mut Tx<'_>, v: &BloodDonationInput) -> Result<()> {
    if let Some(k) = &v.transfusion_id {
        if !sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM transfusions WHERE id=? AND actual_donor_id=? AND deleted_at IS NULL)").bind(k).bind(&v.donor_id).fetch_one(&mut **tx).await?{return Err(INVALID)}
    }
    Ok(())
}
pub async fn log(tx: &mut Tx<'_>, actor: &str, key: &str, v: &BloodDonationInput) -> Result<()> {
    check_link(tx, v).await?;
    sqlx::query("INSERT INTO blood_donations(id,created_by,created_at,updated_at,donor_id,donated_on,facility,transfusion_id,notes) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8)").bind(key).bind(actor).bind(now()).bind(&v.donor_id).bind(&v.donated_on).bind(&v.facility).bind(&v.transfusion_id).bind(&v.notes).execute(&mut **tx).await?;
    sqlx::query("UPDATE blood_donors SET updated_at=?,last_donation_date=(SELECT max(donated_on) FROM blood_donations WHERE donor_id=? AND deleted_at IS NULL) WHERE id=?").bind(now()).bind(&v.donor_id).bind(&v.donor_id).execute(&mut **tx).await?;
    Ok(())
}
pub async fn archive(
    tx: &mut Tx<'_>,
    key: &str,
    actor: &str,
    reason: &str,
    stamp: &str,
) -> Result<()> {
    let r = sqlx::query("UPDATE blood_donors SET deleted_at=?1,updated_at=?1,deleted_by=?2,delete_reason=?3 WHERE id=?4 AND deleted_at IS NULL")
        .bind(stamp).bind(actor).bind(reason).bind(key)
        .execute(&mut **tx).await?;
    if r.rows_affected() != 1 {
        return Err(MISSING);
    }
    Ok(())
}
#[derive(sqlx::FromRow, serde::Serialize)]
pub struct ArchivedDonor {
    pub id: String,
    pub name: String,
    pub blood_group: String,
    pub phone: String,
    pub village_id: String,
    pub status: String,
    pub updated_at: String,
}
pub async fn archived(tx: &mut Tx<'_>, key: &str) -> Result<ArchivedDonor> {
    Ok(sqlx::query_as("SELECT id,name,blood_group,phone,village_id,status,updated_at FROM blood_donors WHERE id=? AND deleted_at IS NOT NULL")
        .bind(key).fetch_one(&mut **tx).await?)
}
pub async fn restore(tx: &mut Tx<'_>, key: &str) -> Result<()> {
    sqlx::query("UPDATE blood_donors SET deleted_at=NULL,deleted_by=NULL,delete_reason=NULL,updated_at=? WHERE id=? AND deleted_at IS NOT NULL")
        .bind(now()).bind(key).execute(&mut **tx).await?;
    Ok(())
}
pub async fn deleted(tx: &mut Tx<'_>) -> Result<Vec<crate::core::audit::DeletedRecord>> {
    use crate::modules::locations::models::AREA_LABEL;
    Ok(sqlx::query_as(&format!("SELECT b.id,'blood_donor' kind,b.name,'Group '||b.blood_group||', '||b.phone detail,{AREA_LABEL} area,b.deleted_at,u.username deleted_by,b.delete_reason reason,b.updated_at FROM blood_donors b LEFT JOIN users u ON u.id=b.deleted_by LEFT JOIN villages v ON v.id=b.village_id LEFT JOIN tehsils t ON t.id=v.tehsil_id LEFT JOIN districts d ON d.id=t.district_id WHERE b.deleted_at IS NOT NULL ORDER BY b.deleted_at DESC,b.id"))
        .fetch_all(&mut **tx).await?)
}
/// Soft deletes `old` as replaced by `new` and recomputes both donors' last donation date.
pub async fn replace(
    tx: &mut Tx<'_>,
    actor: &str,
    old: &BloodDonation,
    new: &str,
    v: &DonationReplace,
) -> Result<()> {
    let stamp = now();
    sqlx::query("INSERT INTO blood_donations(id,created_by,created_at,updated_at,donor_id,donated_on,facility,transfusion_id,notes) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8)")
        .bind(new).bind(actor).bind(&stamp).bind(&v.donor_id).bind(&old.donated_on).bind(&old.facility).bind(&old.transfusion_id).bind(&old.notes)
        .execute(&mut **tx).await?;
    let r = sqlx::query("UPDATE blood_donations SET deleted_at=?1,updated_at=?1,replaced_by=?2,replace_reason=?3 WHERE id=?4 AND deleted_at IS NULL AND updated_at=?5")
        .bind(&stamp).bind(new).bind(v.reason.trim()).bind(&old.id).bind(&old.updated_at)
        .execute(&mut **tx).await?;
    if r.rows_affected() != 1 {
        return Err(Error(412, "STALE_VERSION"));
    }
    for donor in [&old.donor_id, &v.donor_id] {
        sqlx::query("UPDATE blood_donors SET updated_at=?1,last_donation_date=(SELECT max(donated_on) FROM blood_donations WHERE donor_id=?2 AND deleted_at IS NULL) WHERE id=?2")
            .bind(&stamp).bind(donor).execute(&mut **tx).await?;
    }
    Ok(())
}
/// Other live donations of `donor` near `on`: whether one is on the same day, and the closest
/// date of a live donation, or of a transfusion this donor gave for that has no donation linked,
/// within 89 days either side. `skip` is a donation being moved; `transfusion` is the visit a new
/// donation links to (that visit is the same gift). A transfusion on `on` itself is the same gift.
pub async fn spacing(
    tx: &mut Tx<'_>,
    donor: &str,
    on: &str,
    skip: Option<&str>,
    transfusion: Option<&str>,
) -> Result<(bool, Option<String>)> {
    Ok(sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM blood_donations WHERE donor_id=?1 AND deleted_at IS NULL AND donated_on=?2 AND id IS NOT ?3),
        (SELECT d FROM (
            SELECT donated_on d FROM blood_donations WHERE donor_id=?1 AND deleted_at IS NULL AND id IS NOT ?3
              AND donated_on<>?2 AND abs(julianday(donated_on)-julianday(?2))<90
            UNION ALL
            SELECT tr.performed_on FROM transfusions tr WHERE tr.actual_donor_id=?1 AND tr.deleted_at IS NULL
              AND tr.performed_on IS NOT NULL AND tr.performed_on<>?2 AND tr.id IS NOT ?4
              AND abs(julianday(tr.performed_on)-julianday(?2))<90
              AND NOT EXISTS(SELECT 1 FROM blood_donations bd WHERE bd.transfusion_id=tr.id
                AND bd.donor_id=tr.actual_donor_id AND bd.deleted_at IS NULL))
          ORDER BY abs(julianday(d)-julianday(?2)),d LIMIT 1)",
    )
    .bind(donor)
    .bind(on)
    .bind(skip)
    .bind(transfusion)
    .fetch_one(&mut **tx)
    .await?)
}
/// True when another live donation of this donor is dated before `dob`.
pub async fn donated_before(tx: &mut Tx<'_>, donor: &str, dob: &str) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM blood_donations WHERE donor_id=? AND deleted_at IS NULL AND donated_on<?)")
        .bind(donor).bind(dob).fetch_one(&mut **tx).await?)
}
