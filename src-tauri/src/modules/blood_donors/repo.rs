use super::models::*;
use crate::core::now;
use crate::core::{error::*, Tx};
pub async fn rows(tx: &mut Tx<'_>, key: Option<&str>, on: &str) -> Result<Vec<BloodDonor>> {
    Ok(sqlx::query_as("SELECT b.*,t.district_id,v.tehsil_id,v.name||', '||t.name||', '||d.name area,r.id reserved,(b.status='eligible' AND (b.next_eligible_date IS NULL OR b.next_eligible_date<=?1)) ready FROM blood_donors b JOIN villages v ON b.village_id=v.id JOIN tehsils t ON v.tehsil_id=t.id JOIN districts d ON t.district_id=d.id LEFT JOIN transfusions r ON r.assigned_donor_id=b.id AND r.performed_on IS NULL AND r.deleted_at IS NULL WHERE b.deleted_at IS NULL AND (?2 IS NULL OR b.id=?2) ORDER BY b.created_at DESC,b.id").bind(on).bind(key).fetch_all(&mut **tx).await?)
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
    Ok(sqlx::query_as("SELECT * FROM blood_donations WHERE deleted_at IS NULL AND (?1 IS NULL OR id=?1) ORDER BY donated_on DESC,id").bind(key).fetch_all(&mut **tx).await?)
}
pub async fn log(tx: &mut Tx<'_>, actor: &str, key: &str, v: &BloodDonationInput) -> Result<()> {
    if let Some(k) = &v.transfusion_id {
        if !sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM transfusions WHERE id=? AND actual_donor_id=? AND deleted_at IS NULL)").bind(k).bind(&v.donor_id).fetch_one(&mut **tx).await?{return Err(INVALID)}
    }
    sqlx::query("INSERT INTO blood_donations(id,created_by,created_at,updated_at,donor_id,donated_on,facility,transfusion_id,notes) VALUES(?1,?2,?3,?3,?4,?5,?6,?7,?8)").bind(key).bind(actor).bind(now()).bind(&v.donor_id).bind(&v.donated_on).bind(&v.facility).bind(&v.transfusion_id).bind(&v.notes).execute(&mut **tx).await?;
    sqlx::query("UPDATE blood_donors SET updated_at=?,last_donation_date=(SELECT max(donated_on) FROM blood_donations WHERE donor_id=? AND deleted_at IS NULL) WHERE id=?").bind(now()).bind(&v.donor_id).bind(&v.donor_id).execute(&mut **tx).await?;
    Ok(())
}
