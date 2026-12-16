use super::models::*;

#[derive(sqlx::FromRow)]
pub struct Totals {
    pub id: String,
    pub children: u32,
    pub donors: u32,
    pub medicines: u32,
    pub labs: u32,
    pub blood: u32,
    pub aid: u32,
}

pub async fn totals(tx: &mut crate::core::Tx<'_>) -> crate::core::error::Result<Vec<Totals>> {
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
    )
    SELECT id,coalesce(sum(children),0) children,coalesce(sum(donors),0) donors,
      coalesce(sum(medicines),0) medicines,coalesce(sum(labs),0) labs,
      coalesce(sum(blood),0) blood,coalesce(sum(aid),0) aid
    FROM areas LEFT JOIN kids ON kids.village_id=areas.village LEFT JOIN donors ON donors.village_id=areas.village
    GROUP BY id ORDER BY id"#).fetch_all(&mut **tx).await?)
}
use crate::core::{error::*, http::Filter, *};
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
    let key = col.unwrap_or("id");
    let filter = match t {
        "tehsils" => f.district_id.as_ref(),
        "villages" => f.tehsil_id.as_ref(),
        _ => None,
    };
    Ok(sqlx::query_as(&format!("SELECT id,name,created_at,updated_at,created_by,{d},{v} FROM {t} WHERE deleted_at IS NULL AND id=coalesce(?,id) AND {key}=coalesce(?,{key}) AND name LIKE ? ORDER BY name COLLATE NOCASE,id LIMIT ? OFFSET ?")).bind(id).bind(filter).bind(format!("%{}%",f.q.as_deref().unwrap_or(""))).bind(f.limit()+1).bind(f.start()).fetch_all(&mut **tx).await?)
}
pub async fn one(tx: &mut Tx<'_>, t: &str, id: &str) -> Result<Location> {
    rows(tx, t, &Filter::default(), Some(id))
        .await?
        .pop()
        .ok_or(MISSING)
}
pub async fn dependent(tx: &mut Tx<'_>, t: &str, id: &str) -> Result<bool> {
    let sql=match t{"districts"=>"SELECT EXISTS(SELECT 1 FROM tehsils WHERE district_id=? AND deleted_at IS NULL)","tehsils"=>"SELECT EXISTS(SELECT 1 FROM villages WHERE tehsil_id=? AND deleted_at IS NULL)",_=>"SELECT EXISTS(SELECT 1 FROM patients WHERE village_id=?1 UNION ALL SELECT 1 FROM blood_donors WHERE village_id=?1)"};
    Ok(sqlx::query_scalar(sql)
        .bind(id)
        .fetch_one(&mut **tx)
        .await?)
}
