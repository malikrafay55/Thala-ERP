pub use super::repo::{family, history, hits, patient};
use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    App,
};
use axum::http::HeaderMap;
pub fn today() -> chrono::NaiveDate {
    (chrono::Utc::now() + chrono::Duration::hours(5)).date_naive()
}
/// The clinic day (Karachi, UTC+5) a stored UTC stamp falls on; None when it cannot be read.
pub fn clinic_day(stamp: &str) -> Option<chrono::NaiveDate> {
    chrono::DateTime::parse_from_rfc3339(stamp)
        .ok()
        .map(|t| (t.with_timezone(&chrono::Utc) + chrono::Duration::hours(5)).date_naive())
}
pub fn digits(s: &str) -> String {
    s.chars().filter(char::is_ascii_digit).collect()
}
pub fn normalized(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}
pub fn date(s: &str) -> Result<chrono::NaiveDate> {
    chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| INVALID)
}
fn validate_family(f: &mut FamilyInput) -> Result<()> {
    f.father_name = f
        .father_name
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if let Some(mother) = &mut f.mother_name {
        *mother = mother.split_whitespace().collect::<Vec<_>>().join(" ");
    }
    if f.father_name.trim().is_empty()
        || f.members < 1
        || f.income_paisa < 0
        || !(0..=f.members).contains(&f.earners)
        || !(0..=f.members).contains(&f.affected_children)
        || !matches!(f.housing.as_str(), "owned" | "rented" | "shared")
        || !matches!(
            f.tier.as_str(),
            "zakat_eligible" | "partial" | "self_sustaining"
        )
    {
        return Err(INVALID);
    }
    if let Some(c) = &mut f.father_cnic {
        *c = digits(c);
        if c.len() != 13 {
            return Err(INVALID);
        }
    }
    Ok(())
}
fn validate_status(status: &str, on: &str, dob: &str) -> Result<()> {
    if !matches!(
        status,
        "active" | "transferred" | "completed_bmt" | "deceased"
    ) || date(on)? > today()
        || date(on)? < date(dob)?
    {
        return Err(INVALID);
    }
    Ok(())
}
async fn support(
    tx: &mut Tx<'_>,
    actor: &str,
    patient: &str,
    input: &SupportInput,
    initial: bool,
) -> Result<Support> {
    let effective = date(&input.effective_on)?;
    if (initial && effective > today())
        || input.reason.trim().is_empty()
        || input
            .monthly_stipend_pkr
            .is_some_and(|n| n < 0 || !input.financial_assistance)
    {
        return Err(INVALID);
    }
    let seq = repo::sequence(tx, patient).await?;
    let row = repo::insert_support(tx, &id(), actor, patient, seq, input).await?;
    audit::log(
        tx,
        actor,
        "registration",
        &row.id,
        "CREATE",
        Some("support history"),
    )
    .await?;
    Ok(row)
}
pub async fn access<'a>(s: &'a App, h: &HeaderMap, write: bool) -> Result<(Tx<'a>, auth::Actor)> {
    let mut tx = if write {
        s.db.begin_with("BEGIN IMMEDIATE").await?
    } else {
        s.db.begin().await?
    };
    let a = auth::actor(&mut tx, h, s).await?;
    rbac::check(&a.grants, "registration", write)?;
    Ok((tx, a))
}
pub async fn intake(s: &App, h: &HeaderMap, mut i: Intake) -> Result<Patient> {
    let (mut tx, a) = access(s, h, true).await?;
    let uid = http::key(h)?;
    let input = serde_json::to_value(&i).map_err(|_| INTERNAL)?;
    if audit::replay(&mut tx, &a.id, "registration", &uid, "patient", &input).await? {
        return patient(&mut tx, &uid).await;
    }
    let p = &mut i.patient;
    validate_patient(&mut tx, p).await?;
    let f = match &mut i.family {
        FamilyChoice::Existing(link) => family(&mut tx, &link.id).await?,
        FamilyChoice::New(input) => {
            validate_family(input)?;
            let code = repo::code(&mut tx, "FAM", &a.id).await?;
            let row = repo::insert_family(&mut tx, &id(), &a.id, &code, input).await?;
            audit::log(
                &mut tx,
                &a.id,
                "registration",
                &row.id,
                "CREATE",
                Some("family"),
            )
            .await?;
            row
        }
    };
    if !i.confirm_duplicate.unwrap_or(false) {
        let names = repo::names(&mut tx, &f, &uid).await?;
        if names
            .iter()
            .any(|n| normalized(n) == normalized(&p.full_name))
        {
            return Err(Error(409, "DUPLICATE_WARNING"));
        }
    }
    let code = repo::code(&mut tx, "REG", &a.id).await?;
    let patient = repo::insert_patient(&mut tx, &uid, &a.id, &code, &f.id, p).await?;
    link(&mut tx, &a.id, &uid, &i.media_ids).await?;
    support(&mut tx, &a.id, &uid, &i.support, true).await?;
    tx.commit().await?;
    Ok(patient)
}
pub async fn edit_family(
    s: &App,
    h: &HeaderMap,
    uid: &str,
    change: FamilyChange,
) -> Result<Family> {
    let mut f = change.family;
    let (mut tx, a) = access(s, h, true).await?;
    let before = family(&mut tx, uid).await?;
    http::revision(h, &before.updated_at)?;
    validate_family(&mut f)?;
    let updated = repo::update_family(&mut tx, uid, &f).await?;
    audit::correction(&mut tx, &a.id, uid, change.reason.trim(), &before).await?;
    tx.commit().await?;
    Ok(updated)
}
pub async fn change_support(s: &App, h: &HeaderMap, uid: &str, i: SupportInput) -> Result<Support> {
    let (mut tx, a) = access(s, h, true).await?;
    let p = patient(&mut tx, uid).await?;
    http::revision(h, &p.updated_at)?;
    let row = support(&mut tx, &a.id, uid, &i, false).await?;
    repo::touch(&mut tx, uid).await?;
    audit::log(
        &mut tx,
        &a.id,
        "registration",
        uid,
        "UPDATE",
        Some("support package"),
    )
    .await?;
    tx.commit().await?;
    Ok(row)
}
/// A child who died or moved to another centre keeps no open plans here: open transfusion
/// bookings are cancelled and scheduled checkups are closed, each audited with the reason
/// (AG 4.2). Donors were already released by the caller.
async fn close_open_plans(tx: &mut Tx<'_>, actor: &str, uid: &str, status: &str) -> Result<()> {
    let why = match status {
        "deceased" => "Child died",
        "completed_bmt" => "Child completed treatment / BMT",
        _ => "Child transferred to another centre",
    };
    crate::modules::labs::service::close_open_orders(tx, actor, uid, why).await?;
    let reason = format!("Child moved, stopped or died: {why}");
    for id in repo::cancel_bookings(tx, uid, actor, &reason).await? {
        audit::log(
            tx,
            actor,
            "transfusions",
            &id,
            "STATUS_CHANGE",
            Some(&format!("Booking cancelled: {why}")),
        )
        .await?;
    }
    for id in repo::close_checkups(tx, uid).await? {
        audit::log(
            tx,
            actor,
            "consultations",
            &id,
            "SOFT_DELETE",
            Some(&format!("Scheduled checkup cancelled: {why}")),
        )
        .await?;
    }
    Ok(())
}
pub async fn lifecycle(s: &App, h: &HeaderMap, uid: &str, i: Lifecycle) -> Result<Patient> {
    let (mut tx, a) = access(s, h, true).await?;
    let p = patient(&mut tx, uid).await?;
    http::revision(h, &p.updated_at)?;
    let reason = i
        .status_note
        .as_deref()
        .map(str::trim)
        .filter(|r| !r.is_empty())
        .ok_or(INVALID)?;
    validate_status(&i.lifecycle_status, &i.status_date, &p.dob)?;
    if i.lifecycle_status != "active" {
        crate::modules::demand::service::release(&mut tx, &a.id, uid, true).await?;
        close_open_plans(&mut tx, &a.id, uid, &i.lifecycle_status).await?;
    }
    let row = repo::apply_status(&mut tx, &i, uid).await?;
    audit::correction(
        &mut tx,
        &a.id,
        uid,
        reason,
        &serde_json::json!({"lifecycle_status":p.lifecycle_status,"status_date":p.status_date,"status_note":p.status_note}),
    )
    .await?;
    audit::log(
        &mut tx,
        &a.id,
        "registration",
        uid,
        "STATUS_CHANGE",
        Some(&i.lifecycle_status),
    )
    .await?;
    tx.commit().await?;
    Ok(row)
}

pub use super::repo::documents;
pub async fn upload(
    s: &App,
    h: &HeaderMap,
    purpose: String,
    mime: String,
    name: Option<String>,
    data: Vec<u8>,
) -> Result<Document> {
    let module = owner(&purpose)?.0;
    let (_, a) = auth::access(s, h, module, true).await?;
    if matches!(purpose.as_str(), "photo" | "staff_photo") && !mime.starts_with("image/") {
        return Err(INVALID);
    }
    let owner = a.id.parse().map_err(|_| INTERNAL)?;
    let storage = s.storage.clone();
    let obj = tokio::task::spawn_blocking(move || {
        let o = storage.stage(owner, &mime, &data).map_err(|e| {
            if matches!(
                e.kind(),
                std::io::ErrorKind::InvalidInput | std::io::ErrorKind::InvalidData
            ) {
                INVALID
            } else {
                INTERNAL
            }
        })?;
        storage.commit(owner, &o).map_err(|_| INTERNAL)?;
        Ok::<_, Error>(o)
    })
    .await
    .map_err(|_| INTERNAL)??;
    let (mut tx, a) = auth::access(s, h, module, true).await?;
    let name = name
        .as_deref()
        .and_then(|n| n.rsplit(['/', '\\']).next())
        .filter(|n| !n.is_empty() && n.len() <= 255 && !n.chars().any(char::is_control));
    let row = repo::save_media(&mut tx, &obj, &purpose, name).await?;
    audit::log(
        &mut tx,
        &a.id,
        module,
        &row.id,
        "CREATE",
        Some("staged document"),
    )
    .await?;
    tx.commit().await?;
    Ok(row)
}
async fn link(tx: &mut Tx<'_>, actor: &str, uid: &str, ids: &[String]) -> Result<()> {
    if ids.len() > 10 {
        return Err(INVALID);
    }
    for doc in ids {
        repo::attach(tx, actor, uid, doc).await?;
        audit::log(
            tx,
            actor,
            "registration",
            doc,
            "UPDATE",
            Some("document linked"),
        )
        .await?;
    }
    Ok(())
}
pub async fn add_documents(
    s: &App,
    h: &HeaderMap,
    uid: &str,
    ids: Vec<String>,
) -> Result<Vec<String>> {
    if ids.is_empty() {
        return Err(INVALID);
    }
    let (mut tx, a) = access(s, h, true).await?;
    http::revision(h, &patient(&mut tx, uid).await?.updated_at)?;
    link(&mut tx, &a.id, uid, &ids).await?;
    repo::touch(&mut tx, uid).await?;
    audit::log(
        &mut tx,
        &a.id,
        "registration",
        uid,
        "UPDATE",
        Some("documents"),
    )
    .await?;
    tx.commit().await?;
    Ok(ids)
}
pub async fn download(s: &App, h: &HeaderMap, id: &str) -> Result<(String, Vec<u8>)> {
    let mut tx = s.db.begin().await?;
    let a = auth::actor(&mut tx, h, s).await?;
    if !matches!(
        owner(&repo::purpose(&mut tx, id).await?)?.0,
        "hr" | "accounting"
    ) {
        rbac::check(&a.grants, "profile", false)?;
    }
    rbac::check(
        &a.grants,
        owner(&repo::purpose(&mut tx, id).await?)?.0,
        false,
    )?;
    let o = repo::linked(&mut tx, id)
        .await?
        .object()
        .map_err(|_| INTERNAL)?;
    tx.commit().await?;
    let storage = s.storage.clone();
    let mime = o.mime.clone();
    let data = tokio::task::spawn_blocking(move || storage.open(o.owner, &o))
        .await
        .map_err(|_| INTERNAL)?
        .map_err(|_| INTERNAL)?;
    Ok((mime, data))
}

/// Saves a document through the native save dialog (viewer Download). Same access rules as
/// `GET /media/{id}`; returns the saved file name only, never the path.
pub async fn save_media(s: &App, h: &HeaderMap, id: &str) -> Result<String> {
    let (mime, data) = download(s, h, id).await?;
    let mut tx = s.db.begin().await?;
    let (name, purpose): (Option<String>, String) =
        sqlx::query_as("SELECT original_name,purpose FROM media WHERE id=?")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
    tx.commit().await?;
    let extension = match mime.as_str() {
        "application/pdf" => "pdf",
        "image/png" => "png",
        "image/webp" => "webp",
        _ => "jpg",
    };
    let stem = name
        .as_deref()
        .map(|n| n.rsplit_once('.').map_or(n, |(a, _)| a).to_string())
        .unwrap_or_else(|| crate::core::text::label(&purpose));
    let file = crate::core::export_name::file(&[&stem], extension);
    let path = crate::modules::dashboard::service::save_dialog(
        s,
        file,
        if extension == "pdf" { "PDF" } else { "Image" },
        extension,
    )
    .await?;
    crate::core::storage::write_csv(&path, &data).map_err(|_| Error(500, "FILE_WRITE"))?;
    Ok(path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned())
}
/// Lower-cases a value from a fixed vocabulary; blank becomes None.
pub fn choice(v: &mut Option<String>, allowed: &[&str]) -> Result<()> {
    if let Some(x) = v {
        let t = x.trim().to_lowercase();
        if t.is_empty() {
            *v = None;
        } else if allowed.contains(&t.as_str()) {
            *x = t;
        } else {
            return Err(INVALID);
        }
    }
    Ok(())
}
pub const GENDERS: [&str; 3] = ["male", "female", "other"];
pub fn gender(v: &mut String) -> Result<()> {
    let mut g = Some(v.clone());
    choice(&mut g, &GENDERS)?;
    *v = g.ok_or(INVALID)?;
    Ok(())
}
async fn validate_patient(tx: &mut Tx<'_>, p: &mut PatientInput) -> Result<()> {
    validate_status(&p.lifecycle_status, &p.status_date, &p.dob)?;
    gender(&mut p.gender)?;
    for v in [&mut p.hep_b, &mut p.hep_c, &mut p.hiv] {
        choice(v, &["unknown", "negative", "positive"])?;
    }
    choice(&mut p.splenectomy, &["no", "yes", "unknown"])?;
    p.full_name = p.full_name.split_whitespace().collect::<Vec<_>>().join(" ");
    p.phone = digits(&p.phone);
    p.secondary_phone = p.secondary_phone.as_deref().map(digits);
    if p.secondary_phone
        .as_ref()
        .is_some_and(|n| !(7..=15).contains(&n.len()))
        || p.full_name.is_empty()
        || p.gender.trim().is_empty()
        || p.diagnosis.trim().is_empty()
        || p.address.trim().is_empty()
        || !(7..=15).contains(&p.phone.len())
        || !matches!(
            p.blood_group.as_str(),
            "A+" | "A-" | "B+" | "B-" | "AB+" | "AB-" | "O+" | "O-"
        )
    {
        return Err(INVALID);
    }
    if let Some(d) = &p.diagnosed_on {
        if date(d)? < date(&p.dob)? || date(d)? > today() {
            return Err(INVALID);
        }
    }
    if let Some(extra) = &p.extra_data {
        serde_json::from_str::<serde_json::Value>(extra).map_err(|_| INVALID)?;
    }
    let valid = repo::valid_village(tx, p).await?;
    if !valid {
        return Err(INVALID);
    }
    Ok(())
}

pub async fn correct(
    s: &App,
    h: &HeaderMap,
    uid: &str,
    mut patch: serde_json::Value,
) -> Result<Patient> {
    let (mut tx, a) = access(s, h, true).await?;
    let current = patient(&mut tx, uid).await?;
    http::revision(h, &current.updated_at)?;
    let mut value = serde_json::to_value(&current).map_err(|_| INTERNAL)?;
    let obj = value.as_object_mut().ok_or(INTERNAL)?;
    for k in [
        "id",
        "reg_no",
        "family_id",
        "created_at",
        "updated_at",
        "created_by",
    ] {
        obj.remove(k);
    }
    let edits = patch.as_object_mut().ok_or(INVALID)?;
    let reason = edits
        .remove("reason")
        .and_then(|x| x.as_str().map(str::to_owned))
        .filter(|x| !x.trim().is_empty())
        .ok_or(INVALID)?;
    if edits.is_empty() {
        return Err(INVALID);
    }
    for (k, v) in edits.iter() {
        if !obj.contains_key(k)
            || matches!(
                k.as_str(),
                "lifecycle_status" | "status_date" | "status_note"
            )
        {
            return Err(INVALID);
        }
        obj.insert(k.clone(), v.clone());
    }
    let mut p: PatientInput = serde_json::from_value(value).map_err(|_| INVALID)?;
    validate_patient(&mut tx, &mut p).await?;
    if normalized(&p.full_name) != normalized(&current.full_name) {
        let f = family(&mut tx, &current.family_id).await?;
        let names = repo::names(&mut tx, &f, uid).await?;
        if names
            .iter()
            .any(|n| normalized(n) == normalized(&p.full_name))
        {
            return Err(Error(409, "DUPLICATE_WARNING"));
        }
    }
    if p.blood_group != current.blood_group {
        crate::modules::demand::service::release(&mut tx, &a.id, uid, true).await?
    }
    let row = repo::correct(&mut tx, uid, &p).await?;
    crate::core::audit::correction(&mut tx, &a.id, uid, &reason, &current).await?;
    tx.commit().await?;
    Ok(row)
}
pub use repo::{clinical_doc, clinical_ids, media_by_record};
pub fn owner(p: &str) -> Result<(&'static str, &'static str)> {
    match p {
        "photo" | "identity" | "b_form" | "referral" => Ok(("registration", "patient")),
        "lab_report" => Ok(("labs", "report")),
        "prescription" => Ok(("consultations", "consultation")),
        "bill" => Ok(("accounting", "voucher")),
        "staff_photo" => Ok(("hr", "staff")),
        "aid_receipt" => Ok(("aid", "aid")),
        "slip" | "receipt" => Ok(("transfusions", "transfusion")),
        _ => Err(INVALID),
    }
}
pub async fn clinical_link(
    tx: &mut Tx<'_>,
    module: &str,
    key: &str,
    a: &auth::Actor,
    ids: &[String],
) -> Result<()> {
    rbac::check(&a.grants, module, true)?;
    if ids.len() > 10 {
        return Err(INVALID);
    }
    for doc in ids {
        if owner(&repo::purpose(tx, doc).await?)?.0 != module {
            return Err(DENIED);
        }
        repo::bind_doc(tx, module, key, &a.id, doc).await?;
        audit::log(tx, &a.id, module, doc, "UPDATE", Some("document linked")).await?;
    }
    Ok(())
}
pub fn event_date(value: &str, dob: &str, actual: bool) -> Result<chrono::NaiveDate> {
    let d = date(value)?;
    if d.to_string() != value || value < dob || actual && d > today() {
        return Err(INVALID);
    }
    Ok(d)
}

/// Archives (soft deletes) a child. Needs full_void on registration. Open transfusion
/// commitments are released so the assigned donors return to the ready pool.
pub async fn archive(s: &App, h: &HeaderMap, uid: &str, reason: &str) -> Result<audit::Archived> {
    let (mut tx, a) = access(s, h, true).await?;
    rbac::check_void(&a.grants, "registration")?;
    let p = patient(&mut tx, uid).await?;
    http::revision(h, &p.updated_at)?;
    if reason.trim().is_empty() {
        return Err(INVALID);
    }
    crate::modules::demand::service::release(&mut tx, &a.id, uid, true).await?;
    let stamp = now();
    repo::archive(&mut tx, uid, &a.id, reason.trim(), &stamp).await?;
    audit::archival(&mut tx, &a.id, "registration", uid, false, reason, &p).await?;
    tx.commit().await?;
    Ok(audit::Archived {
        id: uid.into(),
        kind: "patient".into(),
        deleted_at: stamp,
    })
}
/// Restores an archived child. Super Admin only.
pub async fn restore(s: &App, h: &HeaderMap, uid: &str, reason: &str) -> Result<Patient> {
    let (mut tx, a) = access(s, h, true).await?;
    a.require_admin()?;
    let p = repo::archived(&mut tx, uid).await?;
    http::revision(h, &p.updated_at)?;
    audit::archival(&mut tx, &a.id, "registration", uid, true, reason, &p).await?;
    let row = repo::restore(&mut tx, uid).await?;
    tx.commit().await?;
    Ok(row)
}
/// Archived children for Administration → Deleted Records.
pub async fn deleted(tx: &mut Tx<'_>) -> Result<Vec<audit::DeletedRecord>> {
    repo::deleted(tx).await
}

/// Zakat (aid or Zakat-funded medicine) for a child whose family is not marked Zakat eligible.
/// Owner decision 2026-12-24: refused unless staff give a reason, which is kept in the audit log.
pub const ZAKAT_NOT_ELIGIBLE: Error = Error(409, "ZAKAT_NOT_ELIGIBLE");
/// Checks Zakat against the child's family. Returns the audit note when a reason allows Zakat for
/// a family that is not Zakat eligible, None when the family is eligible.
pub async fn zakat_check(
    tx: &mut Tx<'_>,
    patient_id: &str,
    reason: Option<&str>,
) -> Result<Option<String>> {
    let p = patient(tx, patient_id).await?;
    let f = family(tx, &p.family_id).await?;
    if f.tier == "zakat_eligible" {
        return Ok(None);
    }
    let reason = reason
        .map(str::trim)
        .filter(|r| !r.is_empty() && r.chars().count() <= 500)
        .ok_or(ZAKAT_NOT_ELIGIBLE)?;
    let tier = match f.tier.as_str() {
        "partial" => "partly supported",
        "self_sustaining" => "self-sustaining",
        other => other,
    };
    Ok(Some(format!(
        "Zakat given to a family that is not Zakat eligible ({tier}): {reason}"
    )))
}

/// GET /families query: `q` searches father's name, family code or CNIC; `limit` 1-100
/// (default 25); `cursor` is the signed position from the previous page.
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct FamilyFilter {
    pub q: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}
/// Family list and the family picker, searched and paged in SQL.
pub async fn families(
    s: &App,
    h: &HeaderMap,
    f: FamilyFilter,
) -> Result<axum::Json<http::Envelope<Vec<Family>>>> {
    let (mut tx, a) = access(s, h, false).await?;
    let q = f.q.as_deref().unwrap_or("").trim().to_lowercase();
    if q.chars().count() > http::DIRECTORY_QUERY_MAX {
        return Err(INVALID);
    }
    let seek = http::Seek::new(s, &a, "families", &q, f.cursor.as_deref(), f.limit, 2)?;
    let rows =
        super::repo::families(&mut tx, &q, seek.after(0).zip(seek.after(1)), seek.fetch()).await?;
    seek.finish(rows, |x| vec![x.family_code.clone(), x.id.clone()])
}
/// Possible matches for a child about to be registered (registration edit): the same child and
/// father's name, the same father's CNIC, or the same phone. Shown before saving so a clerk can
/// open the existing record instead of registering the child twice.
pub async fn matches(s: &App, h: &HeaderMap, q: MatchQuery) -> Result<Vec<PatientMatch>> {
    // A read: no write lock, but only someone who may register a child asks.
    let (mut tx, a) = access(s, h, false).await?;
    rbac::check(&a.grants, "registration", true)?;
    let text = |v: &Option<String>| normalized(v.as_deref().unwrap_or(""));
    let (name, father) = (text(&q.full_name), text(&q.father_name));
    let cnic = digits(q.father_cnic.as_deref().unwrap_or(""));
    let phone = digits(q.phone.as_deref().unwrap_or(""));
    if [&name, &father, &cnic, &phone]
        .iter()
        .any(|v| v.chars().count() > http::DIRECTORY_QUERY_MAX)
    {
        return Err(INVALID);
    }
    let tail = |v: &str| v[v.len().saturating_sub(10)..].to_string();
    let phone = tail(&phone);
    let mut rows = repo::matches(&mut tx, &name, &father, &cnic, &phone).await?;
    for r in &mut rows {
        r.reason = if !name.is_empty()
            && !father.is_empty()
            && normalized(&r.full_name) == name
            && normalized(&r.father_name) == father
        {
            "name_and_father"
        } else if !cnic.is_empty() && r.father_cnic.as_deref() == Some(cnic.as_str()) {
            "cnic"
        } else {
            "phone"
        }
        .into();
    }
    rows.retain(|r| {
        r.reason != "phone"
            || (phone.len() >= 10
                && (tail(&r.phone) == phone
                    || r.secondary_phone.as_deref().map(tail).as_deref() == Some(phone.as_str())))
    });
    let rank = |r: &PatientMatch| match r.reason.as_str() {
        "name_and_father" => 0,
        "cnic" => 1,
        _ => 2,
    };
    rows.sort_by(|a, b| rank(a).cmp(&rank(b)).then(a.reg_no.cmp(&b.reg_no)));
    rows.truncate(20);
    Ok(rows)
}
