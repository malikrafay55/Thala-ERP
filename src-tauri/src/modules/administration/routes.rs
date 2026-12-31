use super::{
    models::*,
    repo,
    service::{self, Change},
};
use crate::{
    core::{auth, error::*, http::*, rbac},
    App,
};
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Response,
    routing::{get, post, put},
    Json, Router,
};
use serde_json::{json, Value};
pub fn router() -> Router<App> {
    Router::new()
        .route("/backup/status", axum::routing::get(backup_status))
        .route("/backups", axum::routing::get(backups))
        .route("/backups/{id}", axum::routing::get(job))
        .route("/backup/select", axum::routing::post(pick))
        .route("/backup/configure", axum::routing::post(configure))
        .route("/backup/recovery", axum::routing::post(recovery))
        .route("/backups", axum::routing::post(start_backup))
        .route("/backup/leftovers", get(leftovers))
        .route("/backup/leftovers/cleanup", post(cleanup))
        .route("/backup/inventory", get(inventory))
        .route("/backup/inventory/acknowledge", post(acknowledge))
        .route("/restores/verify", axum::routing::post(verify_restore))
        .route("/restores/{id}/apply", axum::routing::post(apply_restore))
        .route("/license", axum::routing::get(license))
        .route("/license/activation", axum::routing::get(activation))
        .route("/license/refresh", axum::routing::post(refresh_license))
        .route("/support/sessions", axum::routing::post(consent))
        .route(
            "/support/sessions/{id}/end",
            axum::routing::post(end_support),
        )
        .route("/support/diagnostics", axum::routing::get(diagnostics))
        .route("/branding", get(branding).put(update_branding))
        .route("/branding/logo", get(logo))
        .route("/license/import", post(import_license))
        .route("/setup", get(needed).post(setup))
        .route("/auth/login", post(login))
        .route("/auth/refresh", post(refresh))
        .route("/auth/me", get(me))
        .route("/auth/logout", post(logout))
        .route("/auth/lock", post(lock))
        .route("/auth/unlock", post(unlock))
        .route("/auth/password", post(password))
        .route("/auth/recover", post(recover_password))
        .route("/users", get(users).post(create))
        .route("/users/{id}", get(one).patch(edit))
        .route("/users/{id}/permissions", put(permissions))
        .route("/users/{id}/reset-password", post(reset))
        .route("/audit-logs", get(audit))
        .route(
            "/clinic-settings",
            get(clinic_settings).put(put_clinic_settings),
        )
        .route("/admin/deleted-records", get(deleted_records))
}
async fn needed(State(s): State<App>) -> Result<Json<Envelope<bool>>> {
    Ok(ok(!sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM users WHERE id<>?)",
    )
    .bind(crate::core::SYSTEM_ACTOR)
    .fetch_one(&s.db)
    .await?))
}
async fn setup(State(s): State<App>, h: HeaderMap, Json(i): Json<NewUser>) -> Result<Response> {
    let u = service::create(&s, &h, i, true).await?;
    let path = format!("/api/v1/users/{}", u.id);
    Ok(created(u, &path))
}
async fn create(State(s): State<App>, h: HeaderMap, Json(i): Json<NewUser>) -> Result<Response> {
    let u = service::create(&s, &h, i, false).await?;
    let path = format!("/api/v1/users/{}", u.id);
    Ok(created(u, &path))
}
async fn login(State(s): State<App>, Json(i): Json<Login>) -> Result<Json<Envelope<Session>>> {
    Ok(ok(service::login(&s, i).await?))
}
async fn recover_password(
    State(s): State<App>,
    Json(i): Json<Recover>,
) -> Result<Json<Envelope<Value>>> {
    service::recover(&s, i).await?;
    Ok(ok(json!({"reset":true,"revoked":true})))
}
async fn refresh(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<Session>>> {
    Ok(ok(service::refresh(&s, &h).await?))
}
async fn me(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<CurrentAccount>>> {
    Ok(ok(service::current(&s, &h).await?))
}
async fn logout(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<Value>>> {
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let a = auth::actor_even_locked(&mut tx, &h, &s).await?;
    let revoked = service::revoke(&mut tx, &a.id, &a.id, Some(&a.sid)).await?;
    tx.commit().await?;
    service::drop_locked(&s, &revoked)?;
    Ok(ok(json!({"revoked":true})))
}
async fn password(
    State(s): State<App>,
    h: HeaderMap,
    Json(p): Json<Password>,
) -> Result<Json<Envelope<Value>>> {
    service::change(&s, &h, None, Change::Password(p)).await?;
    Ok(ok(json!({"revoked":true})))
}
async fn users(
    State(s): State<App>,
    h: HeaderMap,
    Query(f): Query<Filter>,
) -> Result<Json<Envelope<Vec<User>>>> {
    let mut tx = s.db.begin().await?;
    auth::actor(&mut tx, &h, &s).await?.require_admin()?;
    Ok(page(repo::list(&mut tx, &f).await?, &f))
}
async fn one(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<Envelope<Account>>> {
    let mut tx = s.db.begin().await?;
    auth::actor(&mut tx, &h, &s).await?.require_admin()?;
    let user = repo::user(&mut tx, &id).await?;
    let permissions = rbac::read(&mut tx, &id, user.role == "super_admin").await?;
    Ok(ok(Account { user, permissions }))
}
async fn edit(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(p): Json<EditUser>,
) -> Result<Json<Envelope<User>>> {
    Ok(ok(service::change(&s, &h, Some(id), Change::Edit(p))
        .await?
        .user))
}
async fn reset(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(p): Json<Password>,
) -> Result<Json<Envelope<User>>> {
    Ok(ok(service::change(&s, &h, Some(id), Change::Password(p))
        .await?
        .user))
}
async fn permissions(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(p): Json<rbac::Matrix>,
) -> Result<Json<Envelope<rbac::Matrix>>> {
    Ok(ok(service::change(
        &s,
        &h,
        Some(id),
        Change::Permissions(p),
    )
    .await?
    .permissions))
}
async fn audit(
    State(s): State<App>,
    h: HeaderMap,
    Query(f): Query<Filter>,
) -> Result<Json<Envelope<Vec<AuditLog>>>> {
    let mut tx = s.db.begin().await?;
    let a = auth::actor(&mut tx, &h, &s).await?;
    rbac::check(&a.grants, "administration", false)?;
    Ok(page(repo::audit(&mut tx, &f, a.admin).await?, &f))
}
/// Archived children, blood donors and NGO donors, newest first. Needs administration view;
/// each section also needs its source module's view grant.
async fn deleted_records(
    State(s): State<App>,
    h: HeaderMap,
) -> Result<Json<Envelope<Vec<crate::core::audit::DeletedRecord>>>> {
    use crate::modules::{blood_donors, donations, registration};
    let mut tx = s.db.begin().await?;
    let a = auth::actor(&mut tx, &h, &s).await?;
    rbac::check(&a.grants, "administration", false)?;
    let can = |m| rbac::check(&a.grants, m, false).is_ok();
    let mut rows = vec![];
    if can("registration") {
        rows.extend(registration::service::deleted(&mut tx).await?);
    }
    if can("blood_donors") {
        rows.extend(blood_donors::service::deleted(&mut tx).await?);
    }
    if can("donations") {
        rows.extend(donations::service::deleted(&mut tx).await?);
    }
    rows.sort_by(|x, y| y.deleted_at.cmp(&x.deleted_at).then(x.id.cmp(&y.id)));
    Ok(ok(rows))
}
use crate::core::{
    backup::{BackupStatus, Job},
    licensing::License,
};
use axum::response::IntoResponse;
async fn branding(State(s): State<App>) -> Result<Json<Envelope<Branding>>> {
    Ok(ok(service::branding(&s).await?))
}
async fn update_branding(
    State(s): State<App>,
    h: HeaderMap,
    Json(input): Json<BrandingInput>,
) -> Result<Json<Envelope<Branding>>> {
    Ok(ok(service::update_branding(&s, &h, input).await?))
}
async fn logo(State(s): State<App>) -> Result<Response> {
    Ok((
        [
            ("content-type", "image/png"),
            ("x-content-type-options", "nosniff"),
        ],
        service::logo(&s).await?,
    )
        .into_response())
}
async fn import_license(
    State(s): State<App>,
    h: HeaderMap,
    mut parts: axum::extract::Multipart,
) -> Result<Json<Envelope<License>>> {
    let f = parts
        .next_field()
        .await
        .map_err(|_| INVALID)?
        .ok_or(INVALID)?;
    if f.name() != Some("license") {
        return Err(INVALID);
    }
    let bytes = f.bytes().await.map_err(|_| INVALID)?;
    Ok(ok(service::import_license(&s, &h, &bytes).await?))
}
async fn backup_status(State(s): State<App>, h: HeaderMap) -> Result<axum::response::Response> {
    let row: BackupStatus = service::backup_status(&s, &h).await?;
    Ok(ok(row).into_response())
}
async fn backups(State(s): State<App>, h: HeaderMap) -> Result<axum::response::Response> {
    let row: Vec<Job> = service::backups(&s, &h).await?;
    Ok(ok(row).into_response())
}
async fn job(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
) -> Result<axum::response::Response> {
    let row: Job = service::job(&s, &h, &key).await?;
    Ok(ok(row).into_response())
}
async fn pick(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Pick>,
) -> Result<axum::response::Response> {
    let row: NativeSelection = service::pick(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn configure(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Destination>,
) -> Result<axum::response::Response> {
    let row: BackupStatus = service::configure(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn recovery(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Reauth>,
) -> Result<axum::response::Response> {
    let row: RecoverySheet = service::recovery(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn start_backup(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<BackupRequest>,
) -> Result<axum::response::Response> {
    let row: Job = service::start_backup(&s, &h, v).await?;
    Ok((axum::http::StatusCode::ACCEPTED, ok(row)).into_response())
}
async fn verify_restore(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<RestoreRequest>,
) -> Result<axum::response::Response> {
    let row: Job = service::verify_restore(&s, &h, v).await?;
    Ok((axum::http::StatusCode::ACCEPTED, ok(row)).into_response())
}
async fn apply_restore(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<ConfirmRestore>,
) -> Result<axum::response::Response> {
    let row: Job = service::apply_restore(&s, &h, &key, v).await?;
    Ok((axum::http::StatusCode::ACCEPTED, ok(row)).into_response())
}
async fn license(State(s): State<App>, h: HeaderMap) -> Result<axum::response::Response> {
    let row: License = service::license(&s, &h).await?;
    Ok(ok(row).into_response())
}
async fn activation(State(s): State<App>, h: HeaderMap) -> Result<axum::response::Response> {
    let row: Activation = service::activation(&s, &h).await?;
    Ok(ok(row).into_response())
}
async fn refresh_license(State(s): State<App>, h: HeaderMap) -> Result<axum::response::Response> {
    let row: License = service::refresh_license(&s, &h).await?;
    Ok(ok(row).into_response())
}
async fn consent(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<ConsentInput>,
) -> Result<axum::response::Response> {
    let row: Consent = service::consent(&s, &h, v).await?;
    Ok(ok(row).into_response())
}
async fn end_support(
    State(s): State<App>,
    h: HeaderMap,
    axum::extract::Path(key): axum::extract::Path<String>,
    Json(v): Json<EndConsent>,
) -> Result<axum::response::Response> {
    let row: Ended = service::end_support(&s, &h, &key, v).await?;
    Ok(ok(row).into_response())
}
async fn diagnostics(State(s): State<App>, h: HeaderMap) -> Result<axum::response::Response> {
    let row: Diagnostics = service::diagnostics(&s, &h).await?;
    Ok(ok(row).into_response())
}
async fn clinic_settings(
    State(s): State<App>,
    h: HeaderMap,
) -> Result<Json<Envelope<ClinicSettings>>> {
    Ok(ok(service::clinic_settings(&s, &h).await?))
}
async fn put_clinic_settings(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<ClinicSettingsInput>,
) -> Result<Json<Envelope<ClinicSettings>>> {
    Ok(ok(service::put_clinic_settings(&s, &h, v).await?))
}
async fn lock(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<Value>>> {
    service::lock(&s, &h).await?;
    Ok(ok(json!({"locked":true})))
}
async fn unlock(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Reauth>,
) -> Result<Json<Envelope<Value>>> {
    service::unlock(&s, &h, v).await?;
    Ok(ok(json!({"locked":false})))
}
async fn leftovers(
    State(s): State<App>,
    h: HeaderMap,
) -> Result<Json<Envelope<Vec<crate::core::backup::inventory::Leftover>>>> {
    Ok(ok(service::leftovers(&s, &h).await?))
}
async fn cleanup(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<LeftoverCleanup>,
) -> Result<Json<Envelope<CleanupResult>>> {
    Ok(ok(service::cleanup(&s, &h, v).await?))
}
async fn inventory(
    State(s): State<App>,
    h: HeaderMap,
) -> Result<Json<Envelope<crate::core::backup::inventory::Inventory>>> {
    Ok(ok(service::inventory(&s, &h).await?))
}
async fn acknowledge(State(s): State<App>, h: HeaderMap) -> Result<Json<Envelope<Acknowledged>>> {
    Ok(ok(service::acknowledge(&s, &h).await?))
}
