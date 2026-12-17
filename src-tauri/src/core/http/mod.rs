use super::error::*;
use axum::{
    http::HeaderMap,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;
#[derive(Serialize, TS)]
pub struct Envelope<T> {
    pub data: T,
    pub meta: Meta,
}
#[derive(Serialize, TS)]
pub struct Meta {
    pub request_id: String,
    pub next_cursor: Option<String>,
}
pub fn ok<T: Serialize>(data: T) -> Json<Envelope<T>> {
    Json(Envelope {
        data,
        meta: Meta {
            request_id: super::id(),
            next_cursor: None,
        },
    })
}
pub fn created<T: Serialize>(data: T, id: &str) -> Response {
    (
        axum::http::StatusCode::CREATED,
        [("location", id)],
        ok(data),
    )
        .into_response()
}
pub fn revision(h: &HeaderMap, current: &str) -> Result<()> {
    let given = h.get("if-match").ok_or(Error(428, "REVISION_REQUIRED"))?;
    if given != current {
        return Err(Error(412, "STALE_VERSION"));
    }
    Ok(())
}
pub fn key(h: &HeaderMap) -> Result<String> {
    let id = h
        .get("idempotency-key")
        .and_then(|k| k.to_str().ok())
        .and_then(|s| uuid::Uuid::parse_str(s).ok())
        .filter(|u| u.get_version_num() == 4)
        .ok_or(INVALID)?;
    Ok(id.to_string())
}
#[derive(Deserialize, Default)]
pub struct Filter {
    pub limit: Option<u32>,
    pub cursor: Option<u32>,
    pub q: Option<String>,
    pub district_id: Option<String>,
    pub tehsil_id: Option<String>,
    pub module: Option<String>,
    pub action: Option<String>,
    pub record_id: Option<String>,
    pub created_by: Option<String>,
}
impl Filter {
    pub fn limit(&self) -> u32 {
        self.limit.unwrap_or(25).clamp(1, 100)
    }
    pub fn start(&self) -> u32 {
        self.cursor.unwrap_or_default()
    }
}
pub fn page<T: Serialize>(mut rows: Vec<T>, f: &Filter) -> Json<Envelope<Vec<T>>> {
    let more = rows.len() > f.limit() as usize;
    rows.truncate(f.limit() as usize);
    let mut r = ok(rows);
    if more {
        r.meta.next_cursor = Some(f.start().saturating_add(f.limit()).to_string())
    }
    r
}
pub fn record<T: Serialize>(row: &T, revision: &str, url: Option<String>) -> Result<Response> {
    let mut res = if let Some(path) = url {
        created(row, &path)
    } else {
        ok(row).into_response()
    };
    res.headers_mut()
        .insert("etag", revision.parse().map_err(|_| INTERNAL)?);
    Ok(res)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClinicalFilter {
    pub patient_id: Option<String>,
    from: Option<String>,
    to: Option<String>,
    status: Option<String>,
    limit: Option<u32>,
    cursor: Option<u32>,
}
impl ClinicalFilter {
    pub fn list<T: Serialize>(
        &self,
        mut rows: Vec<T>,
        date: impl Fn(&T) -> &str,
        state: impl Fn(&T) -> &str,
        dated: bool,
    ) -> Result<Json<Envelope<Vec<T>>>> {
        if !dated
            && (self.patient_id.is_some()
                || self.from.is_some()
                || self.to.is_some()
                || self.status.is_some())
            || self
                .from
                .iter()
                .chain(&self.to)
                .any(|x| x.parse::<chrono::NaiveDate>().is_err())
            || self
                .from
                .as_ref()
                .zip(self.to.as_ref())
                .is_some_and(|(a, b)| a > b)
        {
            return Err(INVALID);
        }
        rows.retain(|x| {
            self.from.as_deref().is_none_or(|d| date(x) >= d)
                && self.to.as_deref().is_none_or(|d| date(x) <= d)
                && self.status.as_deref().is_none_or(|v| state(x) == v)
        });
        let f = Filter {
            limit: self.limit,
            cursor: self.cursor,
            ..Default::default()
        };
        Ok(page(
            rows.into_iter().skip(f.start() as usize).collect(),
            &f,
        ))
    }
}
pub fn correction<T: serde::de::DeserializeOwned>(
    old: &impl Serialize,
    mut patch: Value,
    allowed: &[&str],
) -> Result<(T, String)> {
    let mut value = serde_json::to_value(old).map_err(|_| INTERNAL)?;
    let current = value.as_object_mut().ok_or(INTERNAL)?;
    for k in [
        "id",
        "created_at",
        "created_by",
        "updated_at",
        "assigned_donor_id",
        "arrangement_status",
        "previous_id",
        "report_id",
        "values",
        "media_ids",
    ] {
        current.remove(k);
    }
    let edits = patch.as_object_mut().ok_or(INVALID)?;
    let reason = edits
        .remove("reason")
        .and_then(|r| r.as_str().map(str::to_owned))
        .filter(|s| !s.trim().is_empty())
        .ok_or(INVALID)?;
    if edits.is_empty() {
        return Err(INVALID);
    }
    for (k, v) in edits {
        if !allowed.contains(&k.as_str()) {
            return Err(INVALID);
        }
        current.insert(k.clone(), v.clone());
    }
    Ok((serde_json::from_value(value).map_err(|_| INVALID)?, reason))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResourceFilter {
    pub patient_id: Option<String>,
    from: Option<String>,
    to: Option<String>,
    q: Option<String>,
    sort: Option<String>,
    limit: Option<usize>,
    cursor: Option<String>,
}
impl ResourceFilter {
    pub fn select<T: Serialize>(
        &self,
        mut rows: Vec<T>,
        scope: &str,
        meta: impl Fn(&T) -> (&str, &str, &str),
    ) -> Result<Json<Envelope<Vec<T>>>> {
        use sha2::{Digest, Sha256};
        let limit = self.limit.unwrap_or(25);
        let directory = matches!(scope, "medicines" | "accounts" | "expense-categories");
        let sort = self.sort.as_deref().unwrap_or("created_at");
        if !(1..=100).contains(&limit)
            || self.patient_id.is_some() && !matches!(scope, "issues" | "aid")
            || directory && (self.from.is_some() || self.to.is_some())
            || !directory && self.q.is_some()
            || sort != "created_at" && sort != if directory { "name" } else { "date" }
            || self
                .from
                .iter()
                .chain(&self.to)
                .any(|s| s.parse::<chrono::NaiveDate>().is_err())
            || self
                .from
                .as_ref()
                .zip(self.to.as_ref())
                .is_some_and(|(a, b)| a > b)
        {
            return Err(INVALID);
        }
        let q = self.q.as_deref().unwrap_or("").trim().to_lowercase();
        rows.retain(|r| {
            let (_, _, value) = meta(r);
            self.from.as_deref().is_none_or(|d| value >= d)
                && self.to.as_deref().is_none_or(|d| value <= d)
                && value.to_lowercase().contains(&q)
        });
        rows.sort_by(|a, b| {
            let (id, created, value) = meta(a);
            let (other_id, other_created, other_value) = meta(b);
            match sort {
                "name" => value.cmp(other_value),
                "date" => other_value.cmp(value),
                _ => other_created.cmp(created),
            }
            .then(id.cmp(other_id))
        });
        let binding = serde_json::to_vec(&(scope, &self.patient_id, &self.from, &self.to, q, sort))
            .map_err(|_| INTERNAL)?;
        let token = |r: &T| {
            format!(
                "{:x}",
                Sha256::new()
                    .chain_update(&binding)
                    .chain_update(meta(r).0)
                    .finalize()
            )
        };
        let offset = if let Some(cursor) = &self.cursor {
            rows.iter()
                .position(|x| token(x) == *cursor)
                .ok_or(INVALID)?
                + 1
        } else {
            0
        };
        let mut result = ok(rows
            .into_iter()
            .skip(offset)
            .take(limit + 1)
            .collect::<Vec<_>>());
        if result.data.len() > limit {
            result.data.pop();
            result.meta.next_cursor = result.data.last().map(token);
        }
        Ok(result)
    }
}
#[derive(Default, serde::Deserialize, serde::Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Filters {
    pub sort: Option<String>,
    pub q: Option<String>,
    pub blood_group: Option<String>,
    pub district_id: Option<String>,
    pub tehsil_id: Option<String>,
    pub village_id: Option<String>,
    pub eligible_today: Option<bool>,
    pub donor_id: Option<String>,
    pub patient_id: Option<String>,
    pub status: Option<String>,
    pub supported_only: Option<bool>,
    pub support: Option<String>,
    pub window: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub bucket: Option<String>,
    pub arrangement_status: Option<String>,
    pub queue: Option<String>,
    pub month: Option<String>,
    pub year: Option<i32>,
    pub format: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
    pub account_id: Option<String>,
    pub category_id: Option<String>,
    pub fund: Option<String>,
    pub staff_id: Option<String>,
    pub as_of: Option<String>,
}
impl Filters {
    pub fn validate(&self, allowed: &str) -> Result<()> {
        let value = serde_json::to_value(self).map_err(|_| INTERNAL)?;
        if value
            .as_object()
            .ok_or(INTERNAL)?
            .iter()
            .any(|(k, v)| !v.is_null() && !allowed.split_whitespace().any(|x| x == k))
            || self
                .from
                .iter()
                .chain(&self.to)
                .any(|d| d.parse::<chrono::NaiveDate>().is_err() || d.len() != 10)
            || self
                .from
                .as_ref()
                .zip(self.to.as_ref())
                .is_some_and(|(a, b)| a > b)
        {
            return Err(INVALID);
        }
        Ok(())
    }
    pub fn order<T>(
        &self,
        rows: &mut [T],
        alternate: Option<&str>,
        meta: impl Fn(&T) -> (&str, &str, &str),
    ) -> Result<()> {
        let sort = self.sort.as_deref().unwrap_or("created_at");
        if sort != "created_at" && Some(sort) != alternate {
            return Err(INVALID);
        }
        rows.sort_by(|a, b| {
            let (i, c, v) = meta(a);
            let (j, d, w) = meta(b);
            match sort {
                "name" => v.cmp(w),
                "date" => w.cmp(v),
                _ => d.cmp(c),
            }
            .then(i.cmp(j))
        });
        Ok(())
    }
    pub fn area(&self, d: &str, t: &str, v: &str) -> bool {
        self.district_id.as_deref().is_none_or(|x| x == d)
            && self.tehsil_id.as_deref().is_none_or(|x| x == t)
            && self.village_id.as_deref().is_none_or(|x| x == v)
    }
    pub fn dated(&self, date: &str) -> bool {
        self.from.as_deref().is_none_or(|x| x <= date)
            && self.to.as_deref().is_none_or(|x| x >= date)
    }
    pub fn period(&self) -> Result<String> {
        let m = self.month.clone().unwrap_or_else(|| {
            (chrono::Utc::now() + chrono::Duration::hours(5))
                .format("%Y-%m")
                .to_string()
        });
        if format!("{m}-01").parse::<chrono::NaiveDate>().is_err() || m.len() != 7 {
            return Err(INVALID);
        }
        Ok(m)
    }
    pub fn page<T: Serialize>(
        mut self,
        scope: &str,
        rows: Vec<T>,
        id: impl Fn(&T) -> &str,
    ) -> Result<Json<Envelope<Vec<T>>>> {
        use sha2::{Digest, Sha256};
        let limit = self.limit.unwrap_or(25);
        if !(1..=100).contains(&limit) {
            return Err(INVALID);
        }
        let cursor = self.cursor.take();
        let seed = serde_json::to_vec(&(scope, self)).map_err(|_| INTERNAL)?;
        let tag = |x: &T| {
            format!(
                "{:x}",
                Sha256::new()
                    .chain_update(&seed)
                    .chain_update(id(x))
                    .finalize()
            )
        };
        let offset = if let Some(c) = cursor {
            rows.iter().position(|r| tag(r) == c).ok_or(INVALID)? + 1
        } else {
            0
        };
        let mut result = ok(rows
            .into_iter()
            .skip(offset)
            .take(limit + 1)
            .collect::<Vec<_>>());
        if result.data.len() > limit {
            result.data.pop();
            result.meta.next_cursor = result.data.last().map(tag)
        }
        Ok(result)
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OutputRequest {
    pub id: Option<String>,
    pub format: String,
    pub filters: Option<Filters>,
    pub from: Option<String>,
    pub to: Option<String>,
}
/// PATCH field that distinguishes "omitted" (keep the stored value) from null (clear it).
#[derive(Default, Debug, Clone, PartialEq)]
pub enum Patch<T> {
    #[default]
    Keep,
    Set(Option<T>),
}
impl<'de, T: Deserialize<'de>> Deserialize<'de> for Patch<T> {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        Option::<T>::deserialize(d).map(Patch::Set)
    }
}
