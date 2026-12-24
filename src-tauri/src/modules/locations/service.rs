use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::blood_donors::service as donors,
    App,
};
use axum::http::HeaderMap;
use std::collections::{BTreeMap, HashMap};
pub const DUPLICATE_PLACE: Error = Error(409, "DUPLICATE_PLACE");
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
fn qualifier(v: Option<&str>) -> Result<Option<String>> {
    let v = v.map(str::trim).filter(|x| !x.is_empty());
    if v.is_some_and(|x| x.chars().count() > 120) {
        return Err(INVALID);
    }
    Ok(v.map(String::from))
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
    if (t != "tehsils" && p.district_id.is_some())
        || (t != "villages" && (p.tehsil_id.is_some() || p.sub_area != http::Patch::Keep))
    {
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
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "UPDATE {t} SET deleted_at=?1,updated_at=?1 WHERE id=?2"
        )))
        .bind(&stamp)
        .bind(&uid)
        .execute(&mut *tx)
        .await?;
    } else {
        // An edit that omits the name keeps it (for example, only changing a village sub-area).
        let n = match (p.name.as_deref(), before.as_ref()) {
            (Some(x), _) => x.trim(),
            (None, Some(old)) => old.name.as_str(),
            (None, None) => return Err(INVALID),
        };
        if n.is_empty() || n.chars().count() > 120 {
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
            let old = before.as_ref().ok_or(MISSING)?;
            let sub = match &p.sub_area {
                http::Patch::Set(v) => qualifier(v.as_deref())?,
                http::Patch::Keep => old.sub_area.clone(),
            };
            let scope = old.district_id.as_deref().or(old.tehsil_id.as_deref());
            if repo::clash(&mut tx, t, scope, n, sub.as_deref(), Some(&uid)).await? {
                return Err(DUPLICATE_PLACE);
            }
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "UPDATE {t} SET name=?,updated_at=?{} WHERE id=?",
                if t == "villages" { ",sub_area=?" } else { "" }
            )))
            .bind(n)
            .bind(&stamp)
            .bind_if(t == "villages", sub.clone())
            .bind(&uid)
            .execute(&mut *tx)
            .await?;
        } else {
            let sub = match &p.sub_area {
                http::Patch::Set(v) => qualifier(v.as_deref())?,
                http::Patch::Keep => None,
            };
            if let Ok(row) = repo::one(&mut tx, t, &uid).await {
                if row.name == n
                    && row.created_by == a.id
                    && row.district_id == p.district_id
                    && row.tehsil_id == p.tehsil_id
                    && row.sub_area == sub
                {
                    return Ok(row);
                }
                return Err(CONFLICT);
            }
            if repo::clash(
                &mut tx,
                t,
                value.map(String::as_str),
                n,
                sub.as_deref(),
                None,
            )
            .await?
            {
                return Err(DUPLICATE_PLACE);
            }
            let (extra, subcol, subval) = match (value.is_some(), t == "villages") {
                (true, true) => (",?5", ",sub_area", ",?6"),
                (true, false) => (",?5", "", ""),
                _ => ("", "", ""),
            };
            let sql=format!("INSERT INTO {t}(id,created_at,updated_at,created_by,name{col}{subcol}) VALUES(?1,?2,?2,?3,?4{extra}{subval})");
            let mut q = sqlx::query(sqlx::AssertSqlSafe(sql.to_owned()))
                .bind(&uid)
                .bind(&stamp)
                .bind(&a.id)
                .bind(n);
            if let Some(k) = value {
                q = q.bind(k)
            }
            if t == "villages" {
                q = q.bind(sub)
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
/// Binds a value only when the statement includes its placeholder.
trait BindIf<'q> {
    fn bind_if(self, when: bool, v: Option<String>) -> Self;
}
impl<'q> BindIf<'q> for sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments> {
    fn bind_if(self, when: bool, v: Option<String>) -> Self {
        if when {
            self.bind(v)
        } else {
            self
        }
    }
}
pub async fn counts(s: &App, h: &HeaderMap) -> Result<Vec<Counts>> {
    let (mut tx, a) = access(s, h, false).await?;
    let patients = rbac::check(&a.grants, "registration", false).is_ok();
    let donors = rbac::check(&a.grants, "blood_donors", false).is_ok();
    let givers = rbac::check(&a.grants, "donations", false).is_ok();
    Ok(repo::totals(&mut tx)
        .await?
        .into_iter()
        .map(|r| Counts {
            id: r.id,
            children: patients.then_some(r.children),
            donors: donors.then_some(r.donors),
            financial_donors: givers.then_some(r.financial_donors),
            by_support: patients.then(|| {
                BTreeMap::from([
                    ("free_medicines".into(), r.medicines),
                    ("free_lab_tests".into(), r.labs),
                    ("blood_transfusion_support".into(), r.blood),
                    ("financial_assistance".into(), r.aid),
                ])
            }),
        })
        .collect())
}
/// Merges a duplicate or misspelt village into another village of the same tehsil.
/// Every child, blood donor and NGO donor (archived ones included) moves to the target in one
/// transaction; the source is retired with a pointer to the survivor.
pub async fn merge(s: &App, h: &HeaderMap, m: MergeInput) -> Result<MergeResult> {
    let (mut tx, a) = access(s, h, true).await?;
    a.require_admin()?;
    if m.reason.trim().is_empty() || m.source_village_id == m.target_village_id {
        return Err(INVALID);
    }
    let source = repo::one(&mut tx, "villages", &m.source_village_id).await?;
    let target = repo::one(&mut tx, "villages", &m.target_village_id).await?;
    if source.tehsil_id != target.tehsil_id {
        return Err(Error(422, "RULE_VIOLATION"));
    }
    let stamp = now();
    let mut moved = [0u32; 3];
    for (i, (table, module)) in [
        ("patients", "registration"),
        ("blood_donors", "blood_donors"),
        ("financial_donors", "donations"),
    ]
    .into_iter()
    .enumerate()
    {
        let ids = repo::referencing(&mut tx, table, &source.id).await?;
        repo::move_village(&mut tx, table, &source.id, &target.id, &stamp).await?;
        for record in &ids {
            audit::change(
                &mut tx,
                &a.id,
                module,
                record,
                &format!("Village merged: {}", m.reason.trim()),
                &serde_json::json!({ "village_id": source.id }),
            )
            .await?;
        }
        moved[i] = ids.len() as u32;
    }
    repo::retire_merged(&mut tx, &source.id, &target.id, &stamp).await?;
    let snapshot = serde_json::json!({
        "source": source,
        "target_village_id": target.id,
        "patients": moved[0],
        "blood_donors": moved[1],
        "financial_donors": moved[2],
    })
    .to_string();
    sqlx::query("INSERT INTO audit_logs(id,created_at,updated_at,created_by,module,record_id,action,reason,trace_id,changes_json) VALUES(?1,?2,?2,?3,'locations',?4,'MERGE',?5,?6,?7)")
        .bind(id()).bind(&stamp).bind(&a.id).bind(&source.id).bind(m.reason.trim()).bind(id()).bind(snapshot)
        .execute(&mut *tx).await?;
    let target = repo::one(&mut tx, "villages", &target.id).await?;
    tx.commit().await?;
    Ok(MergeResult {
        target,
        patients: moved[0],
        blood_donors: moved[1],
        financial_donors: moved[2],
    })
}
/// Validates an optional AJK placement (district, tehsil, village) for another slice.
/// Any provided level must be active and sit under the provided parent.
pub async fn check_placement(
    tx: &mut Tx<'_>,
    district: Option<&str>,
    tehsil: Option<&str>,
    village: Option<&str>,
) -> Result<()> {
    if let Some(v) = village {
        let t = repo::tehsil_of(tx, v).await.map_err(|_| INVALID)?;
        if tehsil != Some(t.as_str()) {
            return Err(INVALID);
        }
    }
    if let Some(t) = tehsil {
        let d = repo::district_of(tx, t).await.map_err(|_| INVALID)?;
        if district != Some(d.as_str()) {
            return Err(INVALID);
        }
    }
    if let Some(d) = district {
        repo::one(tx, "districts", d).await.map_err(|_| INVALID)?;
    }
    Ok(())
}
#[derive(Default, Clone, Copy)]
struct Tally {
    children: u32,
    medicines: u32,
    labs: u32,
    blood: u32,
    aid: u32,
    demand: u32,
    donors: u32,
    eligible: u32,
    givers: u32,
    paisa: i64,
}
impl Tally {
    fn add(&mut self, o: &Tally) {
        self.children += o.children;
        self.medicines += o.medicines;
        self.labs += o.labs;
        self.blood += o.blood;
        self.aid += o.aid;
        self.demand += o.demand;
        self.donors += o.donors;
        self.eligible += o.eligible;
        self.givers += o.givers;
        self.paisa += o.paisa;
    }
}
struct Grants {
    children: bool,
    donors: bool,
    demand: bool,
    givers: bool,
}
fn summary(p: &repo::Place, t: &Tally, g: &Grants, outside: bool) -> AreaSummary {
    AreaSummary {
        id: p.id.clone(),
        name: p.name.clone(),
        parent_id: p.parent_id.clone(),
        sub_area: p.sub_area.clone(),
        sort_order: p.sort_order,
        outside_ajk: outside,
        active_children: g.children.then_some(t.children),
        children_by_support: g.children.then(|| {
            BTreeMap::from([
                ("free_medicines".into(), t.medicines),
                ("free_lab_tests".into(), t.labs),
                ("blood_transfusion_support".into(), t.blood),
                ("financial_assistance".into(), t.aid),
            ])
        }),
        blood_donors_total: g.donors.then_some(t.donors),
        blood_donors_eligible_today: g.donors.then_some(t.eligible),
        upcoming_blood_demand_30d: g.demand.then_some(t.demand),
        financial_donors_count: g.givers.then_some(t.givers),
        total_donations_pkr: g.givers.then_some(t.paisa / 100),
    }
}
/// District, tehsil and village totals of active (non-archived) records for the AJK Area Map,
/// plus a separate summary of records outside AJK. Each section needs its source module's view
/// grant; forbidden sections are null.
pub async fn map_summary(s: &App, h: &HeaderMap) -> Result<MapSummary> {
    let (mut tx, a) = access(s, h, false).await?;
    let can = |m| rbac::check(&a.grants, m, false).is_ok();
    let g = Grants {
        children: can("registration"),
        donors: can("blood_donors"),
        demand: can("demand"),
        givers: can("donations"),
    };
    let today = crate::modules::registration::service::today().to_string();
    let districts = repo::places(&mut tx, "districts").await?;
    let tehsils = repo::places(&mut tx, "tehsils").await?;
    let villages = repo::places(&mut tx, "villages").await?;
    let village_parent: HashMap<&str, &str> = villages
        .iter()
        .filter_map(|v| Some((v.id.as_str(), v.parent_id.as_deref()?)))
        .collect();
    let tehsil_parent: HashMap<&str, &str> = tehsils
        .iter()
        .filter_map(|t| Some((t.id.as_str(), t.parent_id.as_deref()?)))
        .collect();
    let mut by_village: HashMap<String, Tally> = HashMap::new();
    let mut direct_tehsil: HashMap<String, Tally> = HashMap::new();
    let mut direct_district: HashMap<String, Tally> = HashMap::new();
    if g.children || g.demand {
        for c in repo::children(&mut tx, &today).await? {
            let e = by_village.entry(c.village_id).or_default();
            e.children += 1;
            e.medicines += u32::from(c.medicines);
            e.labs += u32::from(c.labs);
            e.blood += u32::from(c.blood);
            e.aid += u32::from(c.aid);
            e.demand += u32::from(c.due_soon);
        }
    }
    if g.donors {
        for d in donors::pool(&mut tx).await? {
            let e = by_village.entry(d.village_id).or_default();
            e.donors += 1;
            e.eligible += u32::from(d.ready && d.reserved.is_none());
        }
    }
    let outside_id = districts
        .iter()
        .find(|d| d.name.eq_ignore_ascii_case(OUTSIDE_AJK))
        .map(|d| d.id.clone());
    let mut outside = Tally::default();
    let mut countries: BTreeMap<String, CountryTotal> = BTreeMap::new();
    if g.givers {
        for f in repo::givers(&mut tx).await? {
            let one = Tally {
                givers: 1,
                paisa: f.paisa,
                ..Default::default()
            };
            let district = f.district_id.clone().or_else(|| {
                let t = f.tehsil_id.as_deref().or_else(|| {
                    f.village_id
                        .as_deref()
                        .and_then(|v| village_parent.get(v).copied())
                })?;
                tehsil_parent.get(t).map(|d| d.to_string())
            });
            let placed_in_ajk = district.is_some() && district != outside_id;
            if !placed_in_ajk {
                outside.add(&one);
                let country = f
                    .country
                    .as_deref()
                    .map(str::trim)
                    .filter(|c| !c.is_empty())
                    .unwrap_or("Not recorded")
                    .to_string();
                let row = countries.entry(country.clone()).or_insert(CountryTotal {
                    country,
                    ..Default::default()
                });
                row.financial_donors += 1;
                row.total_donations_pkr += f.paisa;
            }
            match (&f.village_id, &f.tehsil_id, &district) {
                (Some(v), _, _) => by_village.entry(v.clone()).or_default().add(&one),
                (None, Some(t), _) => direct_tehsil.entry(t.clone()).or_default().add(&one),
                (None, None, Some(d)) => direct_district.entry(d.clone()).or_default().add(&one),
                _ => {}
            }
        }
    }
    let mut tehsil_totals: HashMap<String, Tally> = direct_tehsil;
    for v in &villages {
        if let (Some(t), Some(x)) = (&v.parent_id, by_village.get(&v.id)) {
            tehsil_totals.entry(t.clone()).or_default().add(x);
        }
    }
    let mut district_totals: HashMap<String, Tally> = direct_district;
    for t in &tehsils {
        if let (Some(d), Some(x)) = (&t.parent_id, tehsil_totals.get(&t.id)) {
            district_totals.entry(d.clone()).or_default().add(x);
        }
    }
    let zero = Tally::default();
    let is_outside = |d: &str| outside_id.as_deref() == Some(d);
    let outside_district = outside_id
        .as_ref()
        .and_then(|d| district_totals.get(d))
        .copied()
        .unwrap_or_default();
    let summary_out = OutsideSummary {
        active_children: g.children.then_some(outside_district.children),
        blood_donors_total: g.donors.then_some(outside_district.donors),
        financial_donors_count: g.givers.then_some(outside.givers),
        total_donations_pkr: g.givers.then_some(outside.paisa / 100),
        by_country: g.givers.then(|| {
            countries
                .into_values()
                .map(|mut c| {
                    c.total_donations_pkr /= 100;
                    c
                })
                .collect()
        }),
    };
    let result = MapSummary {
        as_of: today,
        districts: districts
            .iter()
            .map(|d| {
                summary(
                    d,
                    district_totals.get(&d.id).unwrap_or(&zero),
                    &g,
                    is_outside(&d.id),
                )
            })
            .collect(),
        tehsils: tehsils
            .iter()
            .map(|t| {
                summary(
                    t,
                    tehsil_totals.get(&t.id).unwrap_or(&zero),
                    &g,
                    t.parent_id.as_deref().is_some_and(is_outside),
                )
            })
            .collect(),
        villages: villages
            .iter()
            .map(|v| {
                let out = v
                    .parent_id
                    .as_deref()
                    .and_then(|t| tehsil_parent.get(t))
                    .is_some_and(|d| is_outside(d));
                summary(v, by_village.get(&v.id).unwrap_or(&zero), &g, out)
            })
            .collect(),
        outside_ajk_summary: summary_out,
    };
    tx.commit().await?;
    Ok(result)
}
