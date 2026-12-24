use super::models::*;
use crate::core::{error::*, http::Filter, *};

#[derive(sqlx::FromRow)]
pub struct Totals {
    pub id: String,
    pub children: u32,
    pub donors: u32,
    pub financial_donors: u32,
    pub medicines: u32,
    pub labs: u32,
    pub blood: u32,
    pub aid: u32,
}

pub async fn totals(tx: &mut Tx<'_>) -> Result<Vec<Totals>> {
    // Aggregate at village level before rolling up, avoiding patient × donor fan-out.
    Ok(sqlx::query_as(r#"
    WITH areas AS (
      SELECT d.id, v.id village FROM districts d LEFT JOIN tehsils t ON t.district_id=d.id
        LEFT JOIN villages v ON v.tehsil_id=t.id WHERE d.deleted_at IS NULL
      UNION ALL SELECT t.id,v.id FROM tehsils t LEFT JOIN villages v ON v.tehsil_id=t.id WHERE t.deleted_at IS NULL
      UNION ALL SELECT id,id FROM villages WHERE deleted_at IS NULL
    ), packages AS (
      SELECT *,row_number() OVER(PARTITION BY patient_id ORDER BY effective_on DESC,sequence_no DESC) rn
      FROM patient_support_history WHERE effective_on<=date('now','+5 hours')
    ), kids AS (
      SELECT village_id,count(*) children,sum(free_medicines) medicines,sum(free_lab_tests) labs,
        sum(blood_transfusion_support) blood,sum(financial_assistance) aid
      FROM patients p LEFT JOIN packages s ON s.patient_id=p.id AND rn=1
      WHERE p.deleted_at IS NULL GROUP BY village_id
    ), donors AS (
      SELECT village_id,count(*) donors FROM blood_donors WHERE deleted_at IS NULL GROUP BY village_id
    ), givers AS (
      SELECT village_id,count(*) financial_donors FROM financial_donors
      WHERE deleted_at IS NULL AND village_id IS NOT NULL GROUP BY village_id
    )
    SELECT id,coalesce(sum(children),0) children,coalesce(sum(donors),0) donors,
      coalesce(sum(financial_donors),0) financial_donors,
      coalesce(sum(medicines),0) medicines,coalesce(sum(labs),0) labs,
      coalesce(sum(blood),0) blood,coalesce(sum(aid),0) aid
    FROM areas LEFT JOIN kids ON kids.village_id=areas.village LEFT JOIN donors ON donors.village_id=areas.village
      LEFT JOIN givers ON givers.village_id=areas.village
    GROUP BY id ORDER BY id"#).fetch_all(&mut **tx).await?)
}
pub fn parent(t: &str) -> Result<Option<(&'static str, &'static str)>> {
    match t {
        "districts" => Ok(None),
        "tehsils" => Ok(Some(("districts", "district_id"))),
        "villages" => Ok(Some(("tehsils", "tehsil_id"))),
        _ => Err(MISSING),
    }
}
pub async fn rows(tx: &mut Tx<'_>, t: &str, f: &Filter, id: Option<&str>) -> Result<Vec<Location>> {
    let col = parent(t)?.map(|p| p.1);
    let d = if col == Some("district_id") {
        "district_id"
    } else {
        "NULL AS district_id"
    };
    let v = if col == Some("tehsil_id") {
        "tehsil_id"
    } else {
        "NULL AS tehsil_id"
    };
    let (sub, order, search) = if t == "villages" {
        (
            "sub_area",
            "name COLLATE NOCASE,coalesce(sub_area,'') COLLATE NOCASE,id",
            "(name LIKE ?3 OR coalesce(sub_area,'') LIKE ?3)",
        )
    } else {
        (
            "NULL AS sub_area",
            "sort_order,name COLLATE NOCASE,id",
            "name LIKE ?3",
        )
    };
    let key = col.unwrap_or("id");
    let filter = match t {
        "tehsils" => f.district_id.as_ref(),
        "villages" => f.tehsil_id.as_ref(),
        _ => None,
    };
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT id,name,created_at,updated_at,created_by,{d},{v},{sub} FROM {t} WHERE deleted_at IS NULL AND id=coalesce(?1,id) AND {key}=coalesce(?2,{key}) AND {search} ORDER BY {order} LIMIT ?4 OFFSET ?5"))).bind(id).bind(filter).bind(format!("%{}%",f.q.as_deref().unwrap_or(""))).bind(f.limit()+1).bind(f.start()).fetch_all(&mut **tx).await?)
}
pub async fn one(tx: &mut Tx<'_>, t: &str, id: &str) -> Result<Location> {
    rows(tx, t, &Filter::default(), Some(id))
        .await?
        .pop()
        .ok_or(MISSING)
}
pub async fn dependent(tx: &mut Tx<'_>, t: &str, id: &str) -> Result<bool> {
    let sql=match t{"districts"=>"SELECT EXISTS(SELECT 1 FROM tehsils WHERE district_id=?1 AND deleted_at IS NULL UNION ALL SELECT 1 FROM financial_donors WHERE district_id=?1)","tehsils"=>"SELECT EXISTS(SELECT 1 FROM villages WHERE tehsil_id=?1 AND deleted_at IS NULL UNION ALL SELECT 1 FROM financial_donors WHERE tehsil_id=?1)",_=>"SELECT EXISTS(SELECT 1 FROM patients WHERE village_id=?1 UNION ALL SELECT 1 FROM blood_donors WHERE village_id=?1 UNION ALL SELECT 1 FROM financial_donors WHERE village_id=?1)"};
    Ok(sqlx::query_scalar(sql)
        .bind(id)
        .fetch_one(&mut **tx)
        .await?)
}
/// Another active place under the same parent with the same trimmed, case-insensitive name
/// (and, for villages, the same qualifier).
pub async fn clash(
    tx: &mut Tx<'_>,
    t: &str,
    parent: Option<&str>,
    name: &str,
    sub_area: Option<&str>,
    except: Option<&str>,
) -> Result<bool> {
    let sql = match t {
        "districts" => "SELECT EXISTS(SELECT 1 FROM districts WHERE lower(trim(name))=lower(trim(?2)) AND id<>coalesce(?4,'') AND ?1 IS NULL AND ?3 IS NULL)",
        "tehsils" => "SELECT EXISTS(SELECT 1 FROM tehsils WHERE district_id=?1 AND lower(trim(name))=lower(trim(?2)) AND id<>coalesce(?4,'') AND ?3 IS NULL)",
        _ => "SELECT EXISTS(SELECT 1 FROM villages WHERE deleted_at IS NULL AND tehsil_id=?1 AND lower(trim(name))=lower(trim(?2)) AND lower(trim(coalesce(sub_area,'')))=lower(trim(coalesce(?3,''))) AND id<>coalesce(?4,''))",
    };
    Ok(sqlx::query_scalar(sql)
        .bind(parent)
        .bind(name)
        .bind(sub_area)
        .bind(except)
        .fetch_one(&mut **tx)
        .await?)
}
pub async fn tehsil_of(tx: &mut Tx<'_>, village: &str) -> Result<String> {
    Ok(
        sqlx::query_scalar("SELECT tehsil_id FROM villages WHERE id=? AND deleted_at IS NULL")
            .bind(village)
            .fetch_one(&mut **tx)
            .await?,
    )
}
pub async fn district_of(tx: &mut Tx<'_>, tehsil: &str) -> Result<String> {
    Ok(
        sqlx::query_scalar("SELECT district_id FROM tehsils WHERE id=? AND deleted_at IS NULL")
            .bind(tehsil)
            .fetch_one(&mut **tx)
            .await?,
    )
}
/// Record ids that reference a village, including archived ones so a later restore stays valid.
pub async fn referencing(tx: &mut Tx<'_>, table: &str, village: &str) -> Result<Vec<String>> {
    let table = match table {
        "patients" => "patients",
        "blood_donors" => "blood_donors",
        "financial_donors" => "financial_donors",
        _ => return Err(INVALID),
    };
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT id FROM {table} WHERE village_id=? ORDER BY id"
    )))
    .bind(village)
    .fetch_all(&mut **tx)
    .await?)
}
pub async fn move_village(
    tx: &mut Tx<'_>,
    table: &str,
    source: &str,
    target: &str,
    stamp: &str,
) -> Result<()> {
    let table = match table {
        "patients" => "patients",
        "blood_donors" => "blood_donors",
        "financial_donors" => "financial_donors",
        _ => return Err(INVALID),
    };
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE {table} SET village_id=?1,updated_at=?2 WHERE village_id=?3"
    )))
    .bind(target)
    .bind(stamp)
    .bind(source)
    .execute(&mut **tx)
    .await?;
    Ok(())
}
pub async fn retire_merged(tx: &mut Tx<'_>, source: &str, target: &str, stamp: &str) -> Result<()> {
    sqlx::query("UPDATE villages SET deleted_at=?1,updated_at=?1,merged_into=?2 WHERE id=?3 AND deleted_at IS NULL")
        .bind(stamp)
        .bind(target)
        .bind(source)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[derive(sqlx::FromRow)]
pub struct Place {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub sub_area: Option<String>,
    pub sort_order: i64,
}
pub async fn places(tx: &mut Tx<'_>, t: &str) -> Result<Vec<Place>> {
    let sql = match t {
        "districts" => "SELECT id,name,NULL parent_id,NULL sub_area,sort_order FROM districts WHERE deleted_at IS NULL ORDER BY sort_order,name COLLATE NOCASE,id",
        "tehsils" => "SELECT id,name,district_id parent_id,NULL sub_area,sort_order FROM tehsils WHERE deleted_at IS NULL ORDER BY sort_order,name COLLATE NOCASE,id",
        "villages" => "SELECT id,name,tehsil_id parent_id,sub_area,0 sort_order FROM villages WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE,id",
        _ => return Err(INVALID),
    };
    Ok(sqlx::query_as(sql).fetch_all(&mut **tx).await?)
}
#[derive(sqlx::FromRow)]
pub struct Child {
    pub village_id: String,
    pub medicines: bool,
    pub labs: bool,
    pub blood: bool,
    pub aid: bool,
    pub due_soon: bool,
}
/// Active, non-archived children with their current support package and whether an open
/// transfusion falls due within the next 30 days (overdue included).
pub async fn children(tx: &mut Tx<'_>, today: &str) -> Result<Vec<Child>> {
    Ok(sqlx::query_as(r#"
    SELECT p.village_id,
      coalesce(s.free_medicines,0) medicines,coalesce(s.free_lab_tests,0) labs,
      coalesce(s.blood_transfusion_support,0) blood,coalesce(s.financial_assistance,0) aid,
      EXISTS(SELECT 1 FROM transfusions r WHERE r.patient_id=p.id AND r.performed_on IS NULL
        AND r.deleted_at IS NULL AND r.cancelled_at IS NULL AND r.due_on IS NOT NULL AND r.due_on<=date(?1,'+30 days')) due_soon
    FROM patients p
    LEFT JOIN patient_support_history s ON s.id=(SELECT id FROM patient_support_history
      WHERE patient_id=p.id AND effective_on<=?1 ORDER BY effective_on DESC,sequence_no DESC LIMIT 1)
    WHERE p.deleted_at IS NULL AND p.lifecycle_status='active'"#)
    .bind(today)
    .fetch_all(&mut **tx)
    .await?)
}
#[derive(sqlx::FromRow)]
pub struct Giver {
    pub district_id: Option<String>,
    pub tehsil_id: Option<String>,
    pub village_id: Option<String>,
    pub country: Option<String>,
    pub paisa: i64,
}
/// Active NGO donors with their non-voided cash and bank donations.
pub async fn givers(tx: &mut Tx<'_>) -> Result<Vec<Giver>> {
    Ok(sqlx::query_as(
        r#"
    SELECT f.district_id,f.tehsil_id,f.village_id,f.country,
      coalesce((SELECT sum(d.amount_paisa) FROM donations d
        JOIN accounting_vouchers a ON a.donation_id=d.id
        WHERE d.donor_id=f.id AND d.deleted_at IS NULL AND d.method<>'in_kind'
          AND NOT EXISTS(SELECT 1 FROM voucher_voids z WHERE z.voucher_id=a.id)),0) paisa
    FROM financial_donors f WHERE f.deleted_at IS NULL"#,
    )
    .fetch_all(&mut **tx)
    .await?)
}
