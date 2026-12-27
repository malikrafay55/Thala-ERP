use super::{auth::Actor, error::*};
use axum::{
    http::HeaderMap,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;
/// One native file dialog at a time for the whole app (backup folder or archive pick, report and
/// attachment save).
static DIALOG: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// Another file dialog is already open; the screen asks the user to finish that one first.
pub const DIALOG_OPEN: Error = Error(409, "DIALOG_OPEN");
/// Holds the dialog slot while a native dialog is open.
pub fn dialog_slot() -> Result<tokio::sync::MutexGuard<'static, ()>> {
    DIALOG.try_lock().map_err(|_| DIALOG_OPEN)
}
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
#[serde(deny_unknown_fields)]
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
    /// Audit log area (see `core::audit::AREAS`).
    pub area: Option<String>,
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
    limit: Option<usize>,
    cursor: Option<String>,
}
impl ClinicalFilter {
    fn validate(&self, dated: bool) -> Result<()> {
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
        Ok(())
    }
    /// Seek position for an event list ordered by event date descending, creation
    /// stamp descending, then id ascending. The cursor is bound to the endpoint,
    /// every filter and the signed-in user.
    pub(crate) fn seek(&self, s: &crate::App, a: &Actor, scope: &str) -> Result<Seek> {
        self.validate(true)?;
        Seek::new(
            s,
            a,
            scope,
            &(&self.patient_id, &self.from, &self.to, &self.status),
            self.cursor.as_deref(),
            self.limit,
            3,
        )
    }
    pub(crate) fn criteria(&self) -> (Option<&str>, Option<&str>, Option<&str>) {
        (
            self.from.as_deref(),
            self.to.as_deref(),
            self.status.as_deref(),
        )
    }
    /// Pages a list the service already holds in its documented order.
    /// Dated lists resume after the cursor's (date, created_at, id) tuple, so rows
    /// added or removed on earlier pages never shift later pages. Undated catalogs
    /// resume after the cursor row and report a stale cursor if it was removed.
    #[allow(clippy::too_many_arguments)]
    pub fn list<T: Serialize>(
        &self,
        s: &crate::App,
        a: &Actor,
        scope: &str,
        mut rows: Vec<T>,
        date: impl Fn(&T) -> &str,
        state: impl Fn(&T) -> &str,
        dated: bool,
        keys: impl Fn(&T) -> Vec<String>,
    ) -> Result<Json<Envelope<Vec<T>>>> {
        self.validate(dated)?;
        let seek = if dated {
            self.seek(s, a, scope)?
        } else {
            Seek::new(s, a, scope, &(), self.cursor.as_deref(), self.limit, 1)?
        };
        rows.retain(|x| {
            self.from.as_deref().is_none_or(|d| date(x) >= d)
                && self.to.as_deref().is_none_or(|d| date(x) <= d)
                && self.status.as_deref().is_none_or(|v| state(x) == v)
        });
        let rows = if dated {
            seek.descending(rows, &keys)
        } else {
            seek.positioned(rows, &keys)?
        };
        seek.finish(rows, keys)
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
        "donation_mismatch",
        "actual_donor_deferred",
        "cancelled_at",
        "cancelled_by",
        "cancel_reason",
        // Clinic-day times (0.1.10) change only through their own audited actions.
        "arrived_at",
        "started_at",
        "donor_arrived_at",
        "eligibility_note",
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
/// Malformed, tampered, cross-endpoint, cross-filter or cross-user cursor.
pub const BAD_CURSOR: Error = Error(400, "INVALID_CURSOR");
/// Cursor from an earlier run of the application, an older format, or older
/// than a session. The client restarts the list from its first page.
pub const STALE_CURSOR: Error = Error(410, "STALE_CURSOR");
const CURSOR_FORMAT: u8 = 1;
const CURSOR_LIFETIME_SECS: i64 = 12 * 60 * 60;
const CURSOR_MAX_LEN: usize = 1024;
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CursorToken {
    v: u8,
    r: String,
    t: i64,
    k: Vec<String>,
    s: String,
}
/// Seek pagination: the cursor carries the last row's whole sort tuple, id last,
/// signed with a key that only lives as long as this run of the application and
/// bound to the endpoint, its filters and the user. It holds no names or free
/// text. Authorization is not stored in it: every page is a normal request that
/// passes the caller's current session and grants again.
pub(crate) struct Seek {
    pub limit: usize,
    after: Option<Vec<String>>,
    signer: ring::hmac::Key,
    run: String,
    binding: Vec<u8>,
    arity: usize,
    now: i64,
}
impl Seek {
    pub fn new(
        s: &crate::App,
        a: &Actor,
        scope: &str,
        filters: &impl Serialize,
        cursor: Option<&str>,
        limit: Option<usize>,
        arity: usize,
    ) -> Result<Self> {
        Self::at(
            &s.key,
            &a.id,
            scope,
            filters,
            cursor,
            limit,
            arity,
            chrono::Utc::now().timestamp(),
        )
    }
    #[allow(clippy::too_many_arguments)]
    fn at(
        secret: &[u8; 32],
        user: &str,
        scope: &str,
        filters: &impl Serialize,
        cursor: Option<&str>,
        limit: Option<usize>,
        arity: usize,
        now: i64,
    ) -> Result<Self> {
        use sha2::{Digest, Sha256};
        let limit = limit.unwrap_or(25);
        if !(1..=100).contains(&limit) {
            return Err(INVALID);
        }
        let derive = |label: &[u8]| {
            Sha256::new()
                .chain_update(label)
                .chain_update(secret)
                .finalize()
        };
        let mut seek = Self {
            limit,
            after: None,
            signer: ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &derive(b"list cursor key")),
            run: hex::encode(&derive(b"list cursor run")[..8]),
            binding: serde_json::to_vec(&(scope, filters, user)).map_err(|_| INTERNAL)?,
            arity,
            now,
        };
        if let Some(raw) = cursor {
            seek.after = Some(seek.open(raw)?);
        }
        Ok(seek)
    }
    fn message(&self, issued: i64, keys: &[String]) -> Result<Vec<u8>> {
        serde_json::to_vec(&(CURSOR_FORMAT, &self.run, issued, keys, &self.binding))
            .map_err(|_| INTERNAL)
    }
    fn open(&self, raw: &str) -> Result<Vec<String>> {
        use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
        if raw.is_empty() || raw.len() > CURSOR_MAX_LEN {
            return Err(BAD_CURSOR);
        }
        let token: CursorToken = B64
            .decode(raw)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .ok_or(BAD_CURSOR)?;
        if token.v != CURSOR_FORMAT
            || token.r != self.run
            || self.now - token.t > CURSOR_LIFETIME_SECS
            || token.t - self.now > 300
        {
            return Err(STALE_CURSOR);
        }
        let tag = B64.decode(&token.s).map_err(|_| BAD_CURSOR)?;
        if token.k.len() != self.arity {
            return Err(BAD_CURSOR);
        }
        ring::hmac::verify(&self.signer, &self.message(token.t, &token.k)?, &tag)
            .map_err(|_| BAD_CURSOR)?;
        Ok(token.k)
    }
    fn seal(&self, keys: Vec<String>) -> Result<String> {
        use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
        if keys.len() != self.arity {
            return Err(INTERNAL);
        }
        let tag = ring::hmac::sign(&self.signer, &self.message(self.now, &keys)?);
        let token = CursorToken {
            v: CURSOR_FORMAT,
            r: self.run.clone(),
            t: self.now,
            s: B64.encode(tag.as_ref()),
            k: keys,
        };
        let raw = B64.encode(serde_json::to_vec(&token).map_err(|_| INTERNAL)?);
        if raw.len() > CURSOR_MAX_LEN {
            return Err(INTERNAL);
        }
        Ok(raw)
    }
    /// Sort key `i` of the row the previous page ended on, for SQL binding.
    pub fn after(&self, i: usize) -> Option<&str> {
        self.after
            .as_ref()
            .and_then(|k| k.get(i))
            .map(String::as_str)
    }
    /// SQL row limit: one extra row tells whether another page exists.
    pub fn fetch(&self) -> i64 {
        self.limit as i64 + 1
    }
    /// Rows strictly after the cursor in descending key order, id ascending last.
    pub fn descending<T>(&self, rows: Vec<T>, keys: &impl Fn(&T) -> Vec<String>) -> Vec<T> {
        let Some(after) = &self.after else {
            return rows.into_iter().take(self.limit + 1).collect();
        };
        rows.into_iter()
            .filter(|r| {
                let k = keys(r);
                let last = k.len() - 1;
                k.iter()
                    .zip(after)
                    .enumerate()
                    .map(|(i, (x, y))| if i == last { x.cmp(y) } else { y.cmp(x) })
                    .find(|o| o.is_ne())
                    .is_some_and(|o| o.is_gt())
            })
            .take(self.limit + 1)
            .collect()
    }
    /// Rows after the cursor row in the order given; a removed cursor row is stale.
    pub fn positioned<T>(&self, rows: Vec<T>, keys: &impl Fn(&T) -> Vec<String>) -> Result<Vec<T>> {
        let offset = match &self.after {
            None => 0,
            Some(after) => {
                rows.iter()
                    .position(|r| keys(r).last() == after.last())
                    .ok_or(STALE_CURSOR)?
                    + 1
            }
        };
        Ok(rows.into_iter().skip(offset).take(self.limit + 1).collect())
    }
    /// Trims the extra row and issues the cursor for the last returned row.
    pub fn finish<T: Serialize>(
        &self,
        mut rows: Vec<T>,
        keys: impl Fn(&T) -> Vec<String>,
    ) -> Result<Json<Envelope<Vec<T>>>> {
        let more = rows.len() > self.limit;
        rows.truncate(self.limit);
        let mut out = ok(rows);
        if more {
            let last = keys(out.data.last().ok_or(INTERNAL)?);
            out.meta.next_cursor = Some(self.seal(last)?);
        }
        Ok(out)
    }
}
/// Seek position for aid and voucher lists: (date or created_at) descending, id ascending.
pub(crate) struct SeekPage {
    pub limit: usize,
    pub date_order: bool,
    pub after: Option<(String, String)>,
    seek: Seek,
}
impl SeekPage {
    pub fn new(s: &crate::App, a: &Actor, scope: &str, f: &Filters) -> Result<Self> {
        if !matches!(f.sort.as_deref(), None | Some("created_at" | "date")) {
            return Err(INVALID);
        }
        let mut filters = f.clone();
        let cursor = filters.cursor.take();
        let limit = filters.limit.take();
        let seek = Seek::new(s, a, scope, &filters, cursor.as_deref(), limit, 2)?;
        Ok(Self {
            limit: seek.limit,
            date_order: f.sort.as_deref() == Some("date"),
            after: seek
                .after(0)
                .zip(seek.after(1))
                .map(|(a, b)| (a.into(), b.into())),
            seek,
        })
    }
    pub fn finish<T: Serialize>(
        &self,
        rows: Vec<T>,
        fields: impl Fn(&T) -> (&str, &str, &str),
    ) -> Result<Json<Envelope<Vec<T>>>> {
        self.seek.finish(rows, |r| {
            let (id, created, date) = fields(r);
            vec![
                if self.date_order { date } else { created }.to_owned(),
                id.to_owned(),
            ]
        })
    }
}
/// Patient directory lookup: free text is bounded and the cursor binds the
/// normalised query, the user and the (reg_no descending, id) position.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DirectoryFilter {
    pub q: Option<String>,
    /// active, transferred, completed_bmt or deceased.
    pub lifecycle: Option<String>,
    pub village_id: Option<String>,
    limit: Option<usize>,
    cursor: Option<String>,
}
/// Longest accepted directory query, in characters.
pub const DIRECTORY_QUERY_MAX: usize = 100;
impl DirectoryFilter {
    pub fn query(&self) -> Result<String> {
        let q = self.q.as_deref().unwrap_or("").trim();
        if q.chars().count() > DIRECTORY_QUERY_MAX {
            return Err(INVALID);
        }
        if self
            .lifecycle
            .as_deref()
            .is_some_and(|l| !matches!(l, "active" | "transferred" | "completed_bmt" | "deceased"))
            || self.village_id.as_deref().is_some_and(|v| v.len() > 64)
        {
            return Err(INVALID);
        }
        Ok(q.to_lowercase())
    }
    pub(crate) fn seek(&self, s: &crate::App, a: &Actor) -> Result<Seek> {
        Seek::new(
            s,
            a,
            "patients",
            &(self.query()?, &self.lifecycle, &self.village_id),
            self.cursor.as_deref(),
            self.limit,
            2,
        )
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
    /// Nearby donors: also list ready donors of other groups the child may receive.
    pub compatible: Option<bool>,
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
#[cfg(test)]
mod tests {
    use super::*;
    const SECRET: [u8; 32] = [7; 32];
    const NOW: i64 = 1_700_000_000;
    fn seek(user: &str, filters: &str, cursor: Option<&str>, now: i64) -> Result<Seek> {
        Seek::at(
            &SECRET,
            user,
            "transfusions",
            &filters,
            cursor,
            Some(2),
            3,
            now,
        )
    }
    fn issued(keys: [&str; 3]) -> String {
        let s = seek("user-a", "patient-1", None, NOW).unwrap();
        s.seal(keys.map(String::from).to_vec()).unwrap()
    }
    fn code(r: Result<Seek>) -> &'static str {
        r.err().map(|e| e.1).unwrap_or("OK")
    }
    #[test]
    fn cursors_round_trip_only_for_the_same_binding_run_and_lifetime() {
        let raw = issued(["2024-01-01", "2024-01-01T00:00:00Z", "id-9"]);
        let s = seek("user-a", "patient-1", Some(&raw), NOW + 60).unwrap();
        assert_eq!(
            (s.after(0), s.after(1), s.after(2), s.after(3)),
            (
                Some("2024-01-01"),
                Some("2024-01-01T00:00:00Z"),
                Some("id-9"),
                None
            )
        );
        assert!(!raw.contains("patient-1") && !raw.contains("user-a"));
        // Another user, another filter, another endpoint or another arity.
        assert_eq!(
            code(seek("user-b", "patient-1", Some(&raw), NOW)),
            "INVALID_CURSOR"
        );
        assert_eq!(
            code(seek("user-a", "patient-2", Some(&raw), NOW)),
            "INVALID_CURSOR"
        );
        let other = Seek::at(
            &SECRET,
            "user-a",
            "consultations",
            &"patient-1",
            Some(&raw),
            None,
            3,
            NOW,
        );
        assert_eq!(code(other), "INVALID_CURSOR");
        let short = Seek::at(
            &SECRET,
            "user-a",
            "transfusions",
            &"patient-1",
            Some(&raw),
            None,
            2,
            NOW,
        );
        assert_eq!(code(short), "INVALID_CURSOR");
        // Lifetime: twelve hours, and never from the future beyond clock skew.
        assert_eq!(
            code(seek("user-a", "patient-1", Some(&raw), NOW + 12 * 3600)),
            "OK"
        );
        assert_eq!(
            code(seek("user-a", "patient-1", Some(&raw), NOW + 12 * 3600 + 1)),
            "STALE_CURSOR"
        );
        assert_eq!(
            code(seek("user-a", "patient-1", Some(&raw), NOW - 301)),
            "STALE_CURSOR"
        );
        // A different run key (application restart) makes it stale, not forged.
        let restarted = Seek::at(
            &[8; 32],
            "user-a",
            "transfusions",
            &"patient-1",
            Some(&raw),
            None,
            3,
            NOW,
        );
        assert_eq!(code(restarted), "STALE_CURSOR");
        // Limits keep their documented range.
        for limit in [0, 101] {
            let r = Seek::at(&SECRET, "u", "s", &(), None, Some(limit), 1, NOW);
            assert_eq!(code(r), "INVALID_INPUT");
        }
    }
    #[test]
    fn malformed_altered_or_older_format_cursors_are_refused() {
        use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
        let raw = issued(["2024-01-01", "2024-01-01", "id-9"]);
        let mut token: serde_json::Value =
            serde_json::from_slice(&B64.decode(&raw).unwrap()).unwrap();
        let encode = |t: &serde_json::Value| B64.encode(t.to_string());
        let mut moved = token.clone();
        moved["k"][2] = "id-1".into();
        let mut renewed = token.clone();
        renewed["t"] = (NOW + 100).into();
        let mut extra = token.clone();
        extra["x"] = 1.into();
        for bad in [
            "".to_string(),
            "25".into(),
            "!!!".into(),
            B64.encode("[1,2,3]"),
            "A".repeat(1025),
            encode(&moved),
            encode(&renewed),
            encode(&extra),
        ] {
            assert_eq!(
                code(seek("user-a", "patient-1", Some(&bad), NOW)),
                "INVALID_CURSOR",
                "{bad:.24}"
            );
        }
        token["v"] = 2.into();
        assert_eq!(
            code(seek("user-a", "patient-1", Some(&encode(&token)), NOW)),
            "STALE_CURSOR"
        );
    }
    #[test]
    fn in_memory_pages_resume_strictly_after_the_cursor_tuple() {
        let rows: Vec<[&str; 3]> = vec![
            ["2024-01-03", "b", "1"],
            ["2024-01-02", "b", "2"],
            ["2024-01-02", "a", "1"],
            ["2024-01-02", "a", "3"],
            ["2024-01-01", "z", "0"],
        ];
        let keys = |r: &[&str; 3]| r.map(String::from).to_vec();
        let raw = issued(["2024-01-02", "a", "1"]);
        let s = seek("user-a", "patient-1", Some(&raw), NOW).unwrap();
        // The cursor row itself may be gone; position comes from the tuple alone.
        let mut without = rows.clone();
        without.remove(2);
        for list in [rows.clone(), without] {
            assert_eq!(
                s.descending(list, &keys),
                vec![["2024-01-02", "a", "3"], ["2024-01-01", "z", "0"]]
            );
        }
        let ids = |r: &[&str; 3]| vec![r[2].to_string()];
        let one = Seek::at(&SECRET, "u", "c", &(), None, Some(2), 1, NOW).unwrap();
        let raw = one.seal(vec!["2".into()]).unwrap();
        let one = Seek::at(&SECRET, "u", "c", &(), Some(&raw), Some(2), 1, NOW).unwrap();
        assert_eq!(one.positioned(rows.clone(), &ids).unwrap().len(), 3);
        let gone: Vec<_> = rows.into_iter().filter(|r| r[2] != "2").collect();
        assert_eq!(
            one.positioned(gone, &ids).err().map(|e| e.1),
            Some("STALE_CURSOR")
        );
    }
}
