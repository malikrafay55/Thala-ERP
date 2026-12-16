use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    App,
};
use axum::http::HeaderMap;
pub async fn access<'a>(s: &'a App, h: &HeaderMap, write: bool) -> Result<(Tx<'a>, auth::Actor)> {
    let mut tx = if write {
        s.db.begin_with("BEGIN IMMEDIATE").await?
    } else {
        s.db.begin().await?
    };
    let a = auth::actor(&mut tx, h, s).await?;
    rbac::check(&a.grants, "locations", write)?;
    Ok((tx, a))
}
pub async fn save(
    s: &App,
    h: &HeaderMap,
    t: &str,
    existing: Option<String>,
    p: PlaceInput,
    retire: bool,
) -> Result<Location> {
    let (mut tx, a) = access(s, h, true).await?;
    let parent = repo::parent(t)?;
    if (t != "tehsils" && p.district_id.is_some()) || (t != "villages" && p.tehsil_id.is_some()) {
        return Err(INVALID);
    }
    let update = existing.is_some();
    let uid = match existing {
        Some(x) => x,
        None => http::key(h)?,
    };
    let before = if update {
        let row = repo::one(&mut tx, t, &uid).await?;
        http::revision(h, &row.updated_at)?;
        Some(row)
    } else {
        None
    };
    let stamp = now();
    if retire {
        if p.reason.as_deref().unwrap_or("").trim().is_empty() {
            return Err(INVALID);
        }
        if repo::dependent(&mut tx, t, &uid).await? {
            return Err(CONFLICT);
        }
        sqlx::query(&format!(
            "UPDATE {t} SET deleted_at=?1,updated_at=?1 WHERE id=?2"
        ))
        .bind(&stamp)
        .bind(&uid)
        .execute(&mut *tx)
        .await?;
    } else {
        let n = p.name.as_deref().ok_or(INVALID)?.trim();
        if n.is_empty() || n.len() > 120 {
            return Err(INVALID);
        }
        let (col, value) = match parent {
            Some((pt, c)) => {
                let key = if pt == "districts" {
                    p.district_id.as_ref()
                } else {
                    p.tehsil_id.as_ref()
                };
                if !update {
                    repo::one(&mut tx, pt, key.ok_or(INVALID)?).await?;
                }
                (format!(",{c}"), key)
            }
            None => (String::new(), None),
        };
        if update {
            if p.district_id.is_some() || p.tehsil_id.is_some() {
                return Err(INVALID);
            }
            sqlx::query(&format!("UPDATE {t} SET name=?,updated_at=? WHERE id=?"))
                .bind(n)
                .bind(&stamp)
                .bind(&uid)
                .execute(&mut *tx)
                .await?;
        } else {
            if let Ok(row) = repo::one(&mut tx, t, &uid).await {
                if row.name == n
                    && row.created_by == a.id
                    && row.district_id == p.district_id
                    && row.tehsil_id == p.tehsil_id
                {
                    return Ok(row);
                }
                return Err(CONFLICT);
            }
            let extra = if value.is_some() { ",?5" } else { "" };
            let sql=format!("INSERT INTO {t}(id,created_at,updated_at,created_by,name{col}) VALUES(?1,?2,?2,?3,?4{extra})");
            let mut q = sqlx::query(&sql)
                .bind(&uid)
                .bind(&stamp)
                .bind(&a.id)
                .bind(n);
            if let Some(k) = value {
                q = q.bind(k)
            }
            q.execute(&mut *tx).await?;
        }
    }
    audit::log(
        &mut tx,
        &a.id,
        "locations",
        &uid,
        if retire {
            "STATUS_CHANGE"
        } else if update {
            "UPDATE"
        } else {
            "CREATE"
        },
        p.reason.as_deref(),
    )
    .await?;
    let row = if retire {
        before.ok_or(MISSING)?
    } else {
        repo::one(&mut tx, t, &uid).await?
    };
    tx.commit().await?;
    Ok(row)
}
pub async fn counts(s: &App, h: &HeaderMap) -> Result<Vec<Counts>> {
    let (mut tx, a) = access(s, h, false).await?;
    let patients = rbac::check(&a.grants, "registration", false).is_ok();
    let donors = rbac::check(&a.grants, "blood_donors", false).is_ok();
    Ok(repo::totals(&mut tx)
        .await?
        .into_iter()
        .map(|r| Counts {
            id: r.id,
            children: patients.then_some(r.children),
            donors: donors.then_some(r.donors),
            by_support: patients.then(|| {
                std::collections::BTreeMap::from([
                    ("free_medicines".into(), r.medicines),
                    ("free_lab_tests".into(), r.labs),
                    ("blood_transfusion_support".into(), r.blood),
                    ("financial_assistance".into(), r.aid),
                ])
            }),
        })
        .collect())
}
