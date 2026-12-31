use super::{models::*, repo};
use crate::{
    core::{audit::log, error::*, rbac::Matrix, *},
    App,
};
use axum::http::HeaderMap;
pub fn name(s: &str) -> Result<String> {
    let n = s.trim().to_ascii_lowercase();
    if !(3..=64).contains(&n.len())
        || !n
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err(INVALID);
    }
    Ok(n)
}
pub async fn grants(tx: &mut Tx<'_>, actor: &str, user: &str, m: &Matrix) -> Result<()> {
    if m.len() != 16
        || !rbac::MODULES.iter().all(|k| {
            matches!(
                m.get(*k).map(String::as_str),
                Some("none" | "view" | "edit" | "full_void")
            )
        })
    {
        return Err(INVALID);
    }
    for (module, level) in m {
        let new = id();
        let row:String=sqlx::query_scalar("INSERT INTO user_permissions(id,created_at,updated_at,created_by,user_id,module,level) VALUES(?1,?2,?2,?3,?4,?5,?6) ON CONFLICT(user_id,module) DO UPDATE SET level=excluded.level,updated_at=excluded.updated_at RETURNING id").bind(&new).bind(now()).bind(actor).bind(user).bind(module).bind(level).fetch_one(&mut **tx).await?;
        log(
            tx,
            actor,
            "administration",
            &row,
            if row == new { "CREATE" } else { "UPDATE" },
            Some(&format!("{module} {level}")),
        )
        .await?;
    }
    Ok(())
}
pub async fn create(s: &App, h: &HeaderMap, input: NewUser, setup: bool) -> Result<User> {
    let uid = http::key(h)?;
    if setup {
        if h.get("x-setup").and_then(|x| x.to_str().ok()) != Some(s.setup.as_str()) {
            return Err(DENIED);
        }
    } else {
        let mut read = s.db.begin().await?;
        auth::actor(&mut read, h, s).await?.require_admin()?;
    }
    let hash = auth::hash(input.password).await?;
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let actor = if setup {
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE id<>?")
            .bind(crate::core::SYSTEM_ACTOR)
            .fetch_one(&mut *tx)
            .await?;
        if n != 0
            || input.role != "super_admin"
            || h.get("x-setup").and_then(|x| x.to_str().ok()) != Some(s.setup.as_str())
        {
            return Err(DENIED);
        }
        uid.clone()
    } else {
        let a = auth::actor(&mut tx, h, s).await?;
        a.require_admin()?;
        a.id
    };
    let username = name(&input.username)?;
    if !matches!(input.role.as_str(), "super_admin" | "manager") {
        return Err(INVALID);
    }
    sqlx::query("INSERT INTO users(id,created_at,updated_at,created_by,username,password_hash,role,active) VALUES(?1,?2,?2,?3,?4,?5,?6,1)").bind(&uid).bind(now()).bind(&actor).bind(username).bind(hash).bind(&input.role).execute(&mut *tx).await?;
    log(&mut tx, &actor, "administration", &uid, "CREATE", None).await?;
    grants(
        &mut tx,
        &actor,
        &uid,
        &rbac::defaults(input.role == "super_admin"),
    )
    .await?;
    if setup {
        for (table, items) in [
            ("accounts", vec!["Cash in Hand"]),
            (
                "expense_categories",
                vec![
                    "Medicines",
                    "External Lab/Transfusion Bills",
                    "Patient Support",
                    "Salaries",
                    "Rent",
                    "Utilities",
                    "Fuel/Generator",
                    "Office Supplies",
                ],
            ),
        ] {
            for (i, item) in items.iter().enumerate() {
                let (cols, vals) = match table {
                    "accounts" => (",kind", ",'cash_in_hand'"),
                    "expense_categories" if i < 3 => {
                        (",classification,zakat_allowed", ",'patient',1")
                    }
                    "expense_categories" => {
                        (",classification,zakat_allowed", ",'administrative',0")
                    }
                    _ => ("", ""),
                };
                let row = id();
                sqlx::query(sqlx::AssertSqlSafe(format!("INSERT INTO {table}(id,created_at,updated_at,created_by,name{cols}) VALUES(?1,?2,?2,?3,?4{vals})"))).bind(&row).bind(now()).bind(&actor).bind(item).execute(&mut *tx).await?;
                log(
                    &mut tx,
                    &actor,
                    table,
                    &row,
                    "CREATE",
                    Some("initial defaults"),
                )
                .await?;
            }
        }
        super::super::labs::service::seed_defaults(&mut tx, &actor).await?;
    }
    let user = repo::user(&mut tx, &uid).await?;
    tx.commit().await?;
    if setup && s.backup.config.is_some() {
        let state = s.clone();
        tokio::spawn(async move {
            let _ = backup::daily(&state, false).await;
        });
    }
    Ok(user)
}
/// Counts one attempt under `tag` in `bucket`: refused with 429 when the bucket already holds 60
/// attempts in the last minute, or `per_tag` under this tag.
fn throttle(
    bucket: &std::sync::Mutex<Vec<(String, std::time::Instant)>>,
    tag: String,
    per_tag: usize,
) -> Result<()> {
    let mut attempts = bucket.lock().map_err(|_| INTERNAL)?;
    attempts.retain(|(_, t)| t.elapsed().as_secs() < 60);
    if attempts.len() >= 60 || attempts.iter().filter(|(x, _)| x == &tag).count() >= per_tag {
        return Err(Error(429, "RATE_LIMITED"));
    }
    attempts.push((tag, std::time::Instant::now()));
    Ok(())
}
pub async fn login(s: &App, input: Login) -> Result<Session> {
    let n = name(&input.username)?;
    throttle(&s.attempts, n.clone(), 12)?;
    let account: Option<(String, String)> = sqlx::query_as(
        "SELECT id,password_hash FROM users WHERE username=? AND active=1 AND deleted_at IS NULL",
    )
    .bind(n)
    .fetch_optional(&s.db)
    .await?;
    let Some((uid, hash)) = account else {
        // Use the same password hashing work factor even for unknown users.
        let _ = auth::hash(id()).await?;
        return Err(AUTH);
    };
    auth::verify(input.password, hash.clone()).await?;
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let user = repo::user(&mut tx, &uid).await?;
    let sid = id();
    let exp = chrono::Utc::now() + chrono::Duration::hours(12);
    let expires_at = exp.to_rfc3339_opts(chrono::SecondsFormat::Micros, true);
    let r=sqlx::query("INSERT INTO sessions(id,created_at,updated_at,created_by,user_id,expires_at) SELECT ?1,?2,?2,id,id,?3 FROM users WHERE id=?4 AND password_hash=?5 AND active=1").bind(&sid).bind(now()).bind(&expires_at).bind(&uid).bind(hash).execute(&mut *tx).await?;
    if r.rows_affected() != 1 {
        return Err(AUTH);
    }
    log(&mut tx, &uid, "auth", &sid, "CREATE", None).await?;
    let permissions = rbac::read(&mut tx, &uid, user.role == "super_admin").await?;
    let token = auth::token(&uid, &sid, exp.timestamp(), &s.key)?;
    tx.commit().await?;
    Ok(Session {
        token,
        user,
        permissions: s.policy.effective(permissions),
        expires_at,
        mode: s.policy.summary().mode,
    })
}
/// Recovery-key password resets allowed per username per minute (the sign-in limit is 12).
const RECOVER_PER_MINUTE: usize = 5;
/// A Super Admin who forgot their password sets a new one with the clinic recovery key (the key
/// on the printed recovery sheet). Rate limited like sign-in, audited, and every session of that
/// account is signed out. A wrong key, an unknown user or a user who is not an active Super Admin
/// all answer 401 UNAUTHENTICATED, so the answer does not say which part was wrong.
pub async fn recover(s: &App, v: Recover) -> Result<()> {
    let n = name(&v.username)?;
    throttle(
        &s.guard_attempts,
        format!("recover:{n}"),
        RECOVER_PER_MINUTE,
    )?;
    let recovery = s.backup.config()?.recovery;
    let typed: String = v
        .recovery_key
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect();
    let given = hex::decode(typed.to_ascii_lowercase()).unwrap_or_default();
    // Compared without stopping at the first difference.
    let matches = given.len() == recovery.len()
        && given
            .iter()
            .zip(recovery.iter())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0;
    let account = repo::recovery_account(&s.db, &n).await?;
    // The new password is hashed in every case, so the answer takes as long whatever was wrong.
    let hash = auth::hash(v.new_password).await?;
    let Some((uid, prior)) = account else {
        return Err(AUTH);
    };
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    if !matches {
        log(
            &mut tx,
            &uid,
            "administration",
            &uid,
            "STATUS_CHANGE",
            Some("Password reset with the recovery key refused: the key did not match"),
        )
        .await?;
        tx.commit().await?;
        return Err(AUTH);
    }
    if !repo::reset_password(&mut tx, &n, &uid, &prior, &hash).await? {
        return Err(CONFLICT);
    }
    log(
        &mut tx,
        &uid,
        "administration",
        &uid,
        "UPDATE",
        Some("Password reset with the clinic recovery key"),
    )
    .await?;
    let revoked = revoke(&mut tx, &uid, &uid, None).await?;
    tx.commit().await?;
    drop_locked(s, &revoked)?;
    Ok(())
}
pub enum Change {
    Edit(EditUser),
    Permissions(Matrix),
    Password(Password),
}
pub async fn change(
    s: &App,
    h: &HeaderMap,
    target: Option<String>,
    change: Change,
) -> Result<Account> {
    let prepared = if let Change::Password(p) = &change {
        let mut read = s.db.begin().await?;
        let actor = auth::actor(&mut read, h, s).await?;
        if target.is_some() {
            actor.require_admin()?;
        }
        read.commit().await?;
        let uid = target.as_ref().unwrap_or(&actor.id);
        let prior = repo::password(&s.db, uid).await?;
        if target.is_none() {
            auth::verify(p.current_password.clone().ok_or(AUTH)?, prior.clone()).await?;
        }
        Some((prior, auth::hash(p.new_password.clone()).await?))
    } else {
        None
    };
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let a = auth::actor(&mut tx, h, s).await?;
    if target.is_some() {
        a.require_admin()?
    }
    let uid = target.clone().unwrap_or_else(|| a.id.clone());
    let u = repo::user(&mut tx, &uid).await?;
    if target.is_some() {
        http::revision(h, &u.updated_at)?
    }
    let mut action = "UPDATE";
    match change {
        Change::Edit(e) => {
            let active = e.active.unwrap_or(u.active);
            let role = e.role.unwrap_or(u.role.clone());
            if !matches!(role.as_str(), "manager" | "super_admin") {
                return Err(INVALID);
            }
            // The clinic always keeps at least one active Super Admin. Checked first so the
            // last one trying to demote or turn off their own sign-in hears why.
            if u.role == "super_admin" && u.active && (!active || role != "super_admin") {
                let others: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE role='super_admin' AND active=1 AND deleted_at IS NULL AND id<>?")
                    .bind(&uid).fetch_one(&mut *tx).await?;
                if others == 0 {
                    return Err(LAST_SUPER_ADMIN);
                }
            }
            if uid == a.id && (!active || role != "super_admin") {
                return Err(DENIED);
            }
            if role != u.role {
                grants(&mut tx, &a.id, &uid, &rbac::defaults(role == "super_admin")).await?
            }
            if active != u.active || role != u.role {
                action = "STATUS_CHANGE"
            }
            sqlx::query("UPDATE users SET username=?,active=?,role=? WHERE id=?")
                .bind(name(&e.username.unwrap_or(u.username))?)
                .bind(active)
                .bind(role)
                .bind(&uid)
                .execute(&mut *tx)
                .await?;
        }
        Change::Permissions(m) => {
            if u.role == "super_admin" {
                return Err(DENIED);
            }
            grants(&mut tx, &a.id, &uid, &m).await?
        }
        Change::Password(_) => {
            let (prior, hash) = prepared.ok_or(INTERNAL)?;
            if sqlx::query("UPDATE users SET password_hash=? WHERE id=? AND password_hash=?")
                .bind(hash)
                .bind(&uid)
                .bind(prior)
                .execute(&mut *tx)
                .await?
                .rows_affected()
                != 1
            {
                return Err(CONFLICT);
            }
        }
    }
    sqlx::query("UPDATE users SET updated_at=? WHERE id=?")
        .bind(now())
        .bind(&uid)
        .execute(&mut *tx)
        .await?;
    log(&mut tx, &a.id, "administration", &uid, action, None).await?;
    let revoked = revoke(&mut tx, &a.id, &uid, None).await?;
    let user = repo::user(&mut tx, &uid).await?;
    let permissions = rbac::read(&mut tx, &uid, user.role == "super_admin").await?;
    tx.commit().await?;
    drop_locked(s, &revoked)?;
    Ok(Account { user, permissions })
}
pub fn drop_locked(s: &App, sids: &[String]) -> Result<()> {
    if sids.is_empty() {
        return Ok(());
    }
    let mut locked = s.locked.lock().map_err(|_| INTERNAL)?;
    for sid in sids {
        locked.remove(sid);
    }
    Ok(())
}
pub async fn revoke(
    tx: &mut Tx<'_>,
    actor: &str,
    uid: &str,
    sid: Option<&str>,
) -> Result<Vec<String>> {
    let rows:Vec<String>=sqlx::query_scalar("UPDATE sessions SET revoked_at=?1,updated_at=?1 WHERE user_id=?2 AND id=coalesce(?3,id) AND revoked_at IS NULL RETURNING id").bind(now()).bind(uid).bind(sid).fetch_all(&mut **tx).await?;
    for row in &rows {
        log(tx, actor, "auth", row, "STATUS_CHANGE", Some("revoked")).await?
    }
    Ok(rows)
}
use crate::core::{
    backup::{self, BackupStatus, Job},
    licensing::License,
};
/// Refused change that would leave the clinic without an active Super Admin.
pub const LAST_SUPER_ADMIN: Error = Error(409, "LAST_SUPER_ADMIN");
async fn operator(s: &App, h: &HeaderMap, admin: bool) -> Result<auth::Actor> {
    let mut tx = s.db.begin().await?;
    let a = auth::actor(&mut tx, h, s).await?;
    if admin {
        a.require_admin()?
    }
    Ok(a)
}
async fn note(s: &App, a: &auth::Actor, k: &str, action: &str, reason: &str) -> Result<()> {
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    log(&mut tx, &a.id, "administration", k, action, Some(reason)).await?;
    tx.commit().await?;
    Ok(())
}
/// Locks the caller's session (lock screen). Every request with it then answers 401 LOCKED
/// until [`unlock`] or sign out. Locking twice is fine.
pub async fn lock(s: &App, h: &HeaderMap) -> Result<()> {
    let _transition = s.screen_transition.lock().await;
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let a = auth::actor_even_locked(&mut tx, h, s).await?;
    auth::prune_locked(&mut tx, s).await?;
    if s.locked.lock().map_err(|_| INTERNAL)?.insert(a.sid.clone()) {
        log(
            &mut tx,
            &a.id,
            "auth",
            &a.sid,
            "STATUS_CHANGE",
            Some("Screen locked"),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}
/// Unlock attempts allowed per account per minute (the sign-in limit is 12).
const UNLOCK_PER_MINUTE: usize = 12;
/// Unlocks the caller's locked session with that account's password. Rate limited like sign-in.
pub async fn unlock(s: &App, h: &HeaderMap, v: Reauth) -> Result<()> {
    let a = {
        let mut tx = s.db.begin().await?;
        auth::actor_even_locked(&mut tx, h, s).await?
    };
    throttle(
        &s.guard_attempts,
        format!("unlock:{}", a.id),
        UNLOCK_PER_MINUTE,
    )?;
    auth::verify(v.password, repo::password(&s.db, &a.id).await?).await?;
    let _transition = s.screen_transition.lock().await;
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    // The session may have been signed out while the password was checked.
    let a = auth::actor_even_locked(&mut tx, h, s).await?;
    if s.locked.lock().map_err(|_| INTERNAL)?.contains(&a.sid) {
        log(
            &mut tx,
            &a.id,
            "auth",
            &a.sid,
            "STATUS_CHANGE",
            Some("Screen unlocked"),
        )
        .await?;
    }
    tx.commit().await?;
    // Fail closed if either the audit write or its commit fails.
    s.locked.lock().map_err(|_| INTERNAL)?.remove(&a.sid);
    Ok(())
}
pub async fn leftovers(s: &App, h: &HeaderMap) -> Result<Vec<backup::inventory::Leftover>> {
    operator(s, h, true).await?;
    backup::leftovers(s)
}
pub async fn cleanup(s: &App, h: &HeaderMap, v: LeftoverCleanup) -> Result<CleanupResult> {
    let a = operator(s, h, true).await?;
    if v.names.is_empty() || v.names.len() > 200 {
        return Err(INVALID);
    }
    let removed = backup::cleanup(s, &a.id, &v.names).await?;
    Ok(CleanupResult {
        removed,
        remaining: backup::leftovers(s)?,
    })
}
pub async fn inventory(s: &App, h: &HeaderMap) -> Result<backup::inventory::Inventory> {
    operator(s, h, true).await?;
    backup::inventory(s).await
}
/// Records that a Super Admin reviewed the recovery inventory. Removes nothing.
pub async fn acknowledge(s: &App, h: &HeaderMap) -> Result<Acknowledged> {
    let a = operator(s, h, true).await?;
    let inv = backup::inventory(s).await?;
    Ok(Acknowledged {
        audit_id: backup::acknowledge(s, &a.id, &inv).await?,
    })
}
pub async fn backup_status(s: &App, h: &HeaderMap) -> Result<BackupStatus> {
    operator(s, h, false).await?;
    backup::status(s).await
}
pub async fn backups(s: &App, h: &HeaderMap) -> Result<Vec<Job>> {
    operator(s, h, true).await?;
    backup::list(s, None).await
}
pub async fn job(s: &App, h: &HeaderMap, key: &str) -> Result<Job> {
    let a = operator(s, h, false).await?;
    rbac::check(&a.grants, "administration", false)?;
    let j = backup::list(s, Some(key)).await?.pop().ok_or(MISSING)?;
    if !a.admin && j.created_by != a.id {
        return Err(DENIED);
    }
    Ok(j)
}
pub async fn pick(s: &App, h: &HeaderMap, v: Pick) -> Result<NativeSelection> {
    let a = operator(s, h, v.kind != "usb").await?;
    rbac::check(&a.grants, "administration", true)?;
    if !matches!(v.kind.as_str(), "restore" | "usb" | "local" | "sync_folder") {
        return Err(INVALID);
    }
    let _slot = http::dialog_slot()?;
    let path = match v.kind.as_str() {
        "restore" => {
            rfd::AsyncFileDialog::new()
                .add_filter("Thalas archive", &["thalas"])
                .pick_file()
                .await
        }
        "usb" | "local" | "sync_folder" => rfd::AsyncFileDialog::new().pick_folder().await,
        _ => return Err(INVALID),
    }
    .ok_or(Error(400, "CANCELLED"))?;
    Ok(NativeSelection {
        selection_token: s.backup.pick(&a.id, &v.kind, path.path().to_owned()),
    })
}
pub async fn configure(s: &App, h: &HeaderMap, v: Destination) -> Result<BackupStatus> {
    let a = operator(s, h, true).await?;
    let mut set = s.backup.settings.lock().unwrap().clone();
    match v.target.as_str() {
        "cloud" => {
            let remote = storage::r2::Remote {
                account: v.account.ok_or(INVALID)?,
                bucket: v.bucket.ok_or(INVALID)?,
                access: v.access.ok_or(INVALID)?,
                secret: v.secret.ok_or(INVALID)?,
            };
            if !remote.valid() {
                return Err(INVALID);
            }
            set.remote = Some(remote)
        }
        "local" | "sync_folder" => {
            let p = s
                .backup
                .consume(&a.id, &v.target, &v.selection_token.ok_or(INVALID)?)?
                .join("ThalasBackups");
            if v.target == "local" {
                if backup::status(s).await?.pending > 0 {
                    return Err(CONFLICT);
                }
                set.local = Some(p)
            } else {
                set.sync = Some(p)
            }
        }
        "disconnect_cloud" => set.remote = None,
        "disconnect_sync" => set.sync = None,
        _ => return Err(INVALID),
    }
    s.backup.save(set)?;
    note(s, &a, &a.id, "UPDATE", &v.target).await?;
    backup::status(s).await
}
pub async fn start_backup(s: &App, h: &HeaderMap, v: BackupRequest) -> Result<Job> {
    let a = operator(s, h, false).await?;
    rbac::check(&a.grants, "administration", true)?;
    let usb = if v.target == "usb" {
        Some(
            s.backup
                .consume(&a.id, "usb", &v.selection_token.ok_or(INVALID)?)?
                .join("ThalasBackups"),
        )
    } else {
        None
    };
    backup::start(s, &a.id, &v.target, usb, "manual").await
}
pub async fn recovery(s: &App, h: &HeaderMap, v: Reauth) -> Result<RecoverySheet> {
    let a = operator(s, h, true).await?;
    let hash = repo::password(&s.db, &a.id).await?;
    auth::verify(v.password, hash).await?;
    note(s, &a, &a.id, "STATUS_CHANGE", "recovery sheet accessed").await?;
    Ok(RecoverySheet {
        recovery_key: hex::encode(s.backup.config()?.recovery),
    })
}
pub async fn verify_restore(s: &App, h: &HeaderMap, v: RestoreRequest) -> Result<Job> {
    let a = operator(s, h, true).await?;
    let path = s.backup.consume(&a.id, "restore", &v.selection_token)?;
    backup::verify(
        s,
        &a.id,
        path,
        hex::decode(v.recovery_key)
            .map_err(|_| INVALID)?
            .try_into()
            .map_err(|_| INVALID)?,
        v.import_review,
    )
    .await
}
pub async fn apply_restore(s: &App, h: &HeaderMap, key: &str, v: ConfirmRestore) -> Result<Job> {
    let a = operator(s, h, true).await?;
    if !v.confirmation {
        return Err(INVALID);
    }
    let j = job(s, h, key).await?;
    http::revision(h, &j.updated_at)?;
    backup::apply(s, &a.id, key, v.import_review).await
}
pub async fn branding_in(s: &App, tx: &mut Tx<'_>) -> Result<Branding> {
    let l = s.policy.summary();
    if let Some((_, organization, logo, revision)) = repo::branding(tx).await? {
        Ok(Branding {
            organization,
            logo_url: logo.then(|| "/branding/logo".into()),
            mode: l.mode,
            revision,
        })
    } else {
        Ok(Branding {
            organization: l.organization,
            logo_url: l.logo_url,
            mode: l.mode,
            revision: "initial".into(),
        })
    }
}
pub async fn branding(s: &App) -> Result<Branding> {
    let mut tx = s.db.begin().await?;
    branding_in(s, &mut tx).await
}
pub async fn logo(s: &App) -> Result<Vec<u8>> {
    let mut tx = s.db.begin().await?;
    match repo::logo(&mut tx).await? {
        Some(value) => value.ok_or(MISSING),
        None => s.policy.logo(),
    }
}
pub async fn update_branding(s: &App, h: &HeaderMap, v: BrandingInput) -> Result<Branding> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let a = auth::actor(&mut tx, h, s).await?;
    a.require_admin()?;
    rbac::check(&a.grants, "administration", true)?;
    let old = branding_in(s, &mut tx).await?;
    if old.mode == "emergency" {
        return Err(DENIED);
    }
    http::revision(h, &old.revision)?;
    let name = v.organization.trim();
    let reason = v.reason.trim();
    if name.is_empty()
        || name.chars().count() > 160
        || name.chars().any(char::is_control)
        || reason.is_empty()
        || reason.chars().count() > 200
        || (v.remove_logo && v.logo_png.is_some())
    {
        return Err(INVALID);
    }
    let logo = if v.remove_logo {
        None
    } else if let Some(png) = v.logo_png {
        if png.len() > 349528 {
            return Err(INVALID);
        }
        let raw = STANDARD.decode(png).map_err(|_| INVALID)?;
        Some(s.storage.clinic_logo(&raw).map_err(|_| INVALID)?)
    } else if let Some(local) = repo::logo(&mut tx).await? {
        local
    } else if old.logo_url.is_some() {
        Some(s.policy.logo()?)
    } else {
        None
    };
    let key = repo::branding(&mut tx)
        .await?
        .map(|r| r.0)
        .unwrap_or_else(id);
    repo::save_branding(&mut tx, &key, &a.id, name, logo.as_deref()).await?;
    log(
        &mut tx,
        &a.id,
        "administration",
        &key,
        if old.revision == "initial" {
            "CREATE"
        } else {
            "UPDATE"
        },
        Some(reason),
    )
    .await?;
    let result = branding_in(s, &mut tx).await?;
    tx.commit().await?;
    Ok(result)
}
pub async fn license(s: &App, h: &HeaderMap) -> Result<License> {
    operator(s, h, false).await?;
    Ok(s.policy.summary())
}
pub async fn activation(s: &App, h: &HeaderMap) -> Result<Activation> {
    operator(s, h, true).await?;
    Ok(Activation {
        request_code: s.policy.activation(),
    })
}
pub async fn refresh_license(s: &App, h: &HeaderMap) -> Result<License> {
    let a = operator(s, h, true).await?;
    s.policy.refresh().await?;
    note(s, &a, &a.id, "STATUS_CHANGE", "license refreshed").await?;
    Ok(s.policy.summary())
}
pub async fn import_license(s: &App, h: &HeaderMap, bytes: &[u8]) -> Result<License> {
    let a = operator(s, h, true).await?;
    s.policy.import(bytes)?;
    note(s, &a, &a.id, "STATUS_CHANGE", "license imported").await?;
    Ok(s.policy.summary())
}
pub async fn consent(s: &App, h: &HeaderMap, v: ConsentInput) -> Result<Consent> {
    let a = operator(s, h, true).await?;
    let exp = chrono::DateTime::parse_from_rfc3339(&v.expires_at)
        .map_err(|_| INVALID)?
        .timestamp();
    if !(1..=3600).contains(&(exp - chrono::Utc::now().timestamp()))
        || v.scope != "diagnostics"
        || v.consent_ref.trim().is_empty()
        || v.operator.trim().is_empty()
    {
        return Err(INVALID);
    }
    let key = id();
    note(
        s,
        &a,
        &key,
        "VENDOR_SUPPORT",
        &serde_json::to_string(&v).map_err(|_| INVALID)?,
    )
    .await?;
    s.backup
        .consent
        .lock()
        .unwrap()
        .insert(key.clone(), (a.sid, exp));
    Ok(Consent {
        id: key,
        expires_at: v.expires_at,
    })
}
pub async fn end_support(s: &App, h: &HeaderMap, key: &str, v: EndConsent) -> Result<Ended> {
    let a = operator(s, h, true).await?;
    if v.reason.trim().is_empty() {
        return Err(INVALID);
    }
    if s.backup.consent.lock().unwrap().remove(key).is_none() {
        return Err(MISSING);
    }
    note(s, &a, key, "VENDOR_SUPPORT", &v.reason).await?;
    Ok(Ended { ended_at: now() })
}
pub async fn diagnostics(s: &App, h: &HeaderMap) -> Result<Diagnostics> {
    let a = operator(s, h, true).await?;
    let key = s
        .backup
        .consent
        .lock()
        .unwrap()
        .iter()
        .find(|(_, v)| v.0 == a.sid && v.1 > chrono::Utc::now().timestamp())
        .map(|(k, _)| k.clone())
        .ok_or(DENIED)?;
    note(s, &a, &key, "VENDOR_SUPPORT", "health viewed").await?;
    Ok(Diagnostics {
        version: env!("CARGO_PKG_VERSION").into(),
        health: "online".into(),
        backup_status: backup::status(s).await?,
    })
}

pub async fn refresh(s: &App, h: &HeaderMap) -> Result<Session> {
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let a = auth::actor(&mut tx, h, s).await?;
    let user = repo::user(&mut tx, &a.id).await?;
    let started =
        chrono::DateTime::parse_from_rfc3339(&repo::session_start(&mut tx, &a.sid).await?)
            .map_err(|_| AUTH)?
            .to_utc();
    let now_utc = chrono::Utc::now();
    let exp = (now_utc + chrono::Duration::hours(12)).min(started + chrono::Duration::hours(24));
    if exp <= now_utc {
        return Err(AUTH);
    }
    let expires_at = exp.to_rfc3339_opts(chrono::SecondsFormat::Micros, true);
    repo::extend_session(&mut tx, &a.sid, &expires_at, &now()).await?;
    log(&mut tx, &a.id, "auth", &a.sid, "UPDATE", None).await?;
    let token = auth::token(&a.id, &a.sid, exp.timestamp(), &s.key)?;
    tx.commit().await?;
    Ok(Session {
        token,
        user,
        permissions: a.grants,
        expires_at,
        mode: s.policy.summary().mode,
    })
}

pub async fn current(s: &App, h: &HeaderMap) -> Result<CurrentAccount> {
    let mut tx = s.db.begin().await?;
    let a = auth::actor(&mut tx, h, s).await?;
    Ok(CurrentAccount {
        user: repo::user(&mut tx, &a.id).await?,
        permissions: a.grants,
        license: s.policy.summary(),
    })
}

const SETTING_KEYS: [&str; 8] = [
    "weekly_off",
    "slip_reminder",
    "hb_reference_g_dl",
    "hb_check_low_g_dl",
    "hb_check_high_g_dl",
    "hb_target_low_g_dl",
    "hb_target_high_g_dl",
    "ferritin_every_months",
];
/// One clinic setting; None when it was never set or was cleared.
pub async fn setting(tx: &mut Tx<'_>, key: &str) -> Result<Option<String>> {
    Ok(
        sqlx::query_scalar::<_, String>("SELECT value FROM clinic_settings WHERE key=?")
            .bind(key)
            .fetch_optional(&mut **tx)
            .await?
            .filter(|v| !v.trim().is_empty()),
    )
}
/// The clinic's Hb guide, the one rule Home and the charts use (the client's `hbGuide` is the
/// same): the target band when both ends are set and low is under high, else the reference line,
/// else 9 g/dL. Returns (low, high, band).
pub fn hb_guide(
    low: Option<&str>,
    high: Option<&str>,
    reference: Option<&str>,
) -> (f64, f64, bool) {
    let n = |v: Option<&str>| {
        v.and_then(|v| v.trim().parse::<f64>().ok())
            .filter(|x| x.is_finite() && *x > 0.0)
    };
    match (n(low), n(high), n(reference)) {
        (Some(l), Some(h), _) if l < h => (l, h, true),
        (_, _, r) => (r.unwrap_or(9.0), r.unwrap_or(9.0), false),
    }
}
/// [`hb_guide`] from the saved settings.
pub async fn read_hb_guide(tx: &mut Tx<'_>) -> Result<(f64, f64, bool)> {
    let s = read_settings(tx).await?;
    Ok(hb_guide(
        s.hb_target_low_g_dl.as_deref(),
        s.hb_target_high_g_dl.as_deref(),
        s.hb_reference_g_dl.as_deref(),
    ))
}
async fn read_settings(tx: &mut Tx<'_>) -> Result<ClinicSettings> {
    Ok(ClinicSettings {
        weekly_off: setting(tx, "weekly_off").await?,
        slip_reminder: setting(tx, "slip_reminder").await?,
        hb_reference_g_dl: setting(tx, "hb_reference_g_dl").await?,
        hb_check_low_g_dl: setting(tx, "hb_check_low_g_dl").await?,
        hb_check_high_g_dl: setting(tx, "hb_check_high_g_dl").await?,
        hb_target_low_g_dl: setting(tx, "hb_target_low_g_dl").await?,
        hb_target_high_g_dl: setting(tx, "hb_target_high_g_dl").await?,
        ferritin_every_months: setting(tx, "ferritin_every_months").await?,
    })
}
/// Any signed-in user may read the settings (screens need them); only a Super Admin changes them.
pub async fn clinic_settings(s: &App, h: &HeaderMap) -> Result<ClinicSettings> {
    let mut tx = s.db.begin().await?;
    auth::actor(&mut tx, h, s).await?;
    read_settings(&mut tx).await
}
fn grams(v: &Option<String>) -> Result<Option<f64>> {
    match v.as_deref().map(str::trim).filter(|x| !x.is_empty()) {
        None => Ok(None),
        Some(x) => x
            .parse::<f64>()
            .ok()
            .filter(|n| n.is_finite() && (1.0..=25.0).contains(n))
            .map(Some)
            .ok_or(INVALID),
    }
}
pub async fn put_clinic_settings(
    s: &App,
    h: &HeaderMap,
    v: ClinicSettingsInput,
) -> Result<ClinicSettings> {
    let mut tx = s.db.begin_with("BEGIN IMMEDIATE").await?;
    let a = auth::actor(&mut tx, h, s).await?;
    a.require_admin()?;
    if v.reason.trim().is_empty() {
        return Err(INVALID);
    }
    let old = read_settings(&mut tx).await?;
    let mut next = old.clone();
    let n = &v.settings;
    for (slot, value) in [
        (&mut next.weekly_off, &n.weekly_off),
        (&mut next.slip_reminder, &n.slip_reminder),
        (&mut next.hb_reference_g_dl, &n.hb_reference_g_dl),
        (&mut next.hb_check_low_g_dl, &n.hb_check_low_g_dl),
        (&mut next.hb_check_high_g_dl, &n.hb_check_high_g_dl),
        (&mut next.hb_target_low_g_dl, &n.hb_target_low_g_dl),
        (&mut next.hb_target_high_g_dl, &n.hb_target_high_g_dl),
        (&mut next.ferritin_every_months, &n.ferritin_every_months),
    ] {
        if let Some(x) = value {
            *slot = Some(x.trim().to_string()).filter(|x| !x.is_empty());
        }
    }
    if next.weekly_off.as_deref().is_some_and(|d| {
        !matches!(
            d,
            "monday"
                | "tuesday"
                | "wednesday"
                | "thursday"
                | "friday"
                | "saturday"
                | "sunday"
                | "none"
        )
    }) || next
        .slip_reminder
        .as_ref()
        .is_some_and(|t| t.chars().count() > 200)
    {
        return Err(INVALID);
    }
    grams(&next.hb_reference_g_dl)?;
    for (low, high) in [
        (&next.hb_check_low_g_dl, &next.hb_check_high_g_dl),
        (&next.hb_target_low_g_dl, &next.hb_target_high_g_dl),
    ] {
        match (grams(low)?, grams(high)?) {
            (None, None) => {}
            (Some(lo), Some(hi)) if lo < hi => {}
            _ => return Err(INVALID),
        }
    }
    if next
        .ferritin_every_months
        .as_deref()
        .is_some_and(|m| !m.parse::<u32>().is_ok_and(|n| (1..=24).contains(&n)))
    {
        return Err(INVALID);
    }
    let values = [
        &next.weekly_off,
        &next.slip_reminder,
        &next.hb_reference_g_dl,
        &next.hb_check_low_g_dl,
        &next.hb_check_high_g_dl,
        &next.hb_target_low_g_dl,
        &next.hb_target_high_g_dl,
        &next.ferritin_every_months,
    ];
    for (key, value) in SETTING_KEYS.iter().zip(values) {
        sqlx::query("INSERT INTO clinic_settings(key,value,updated_at,updated_by) VALUES(?1,?2,?3,?4) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by WHERE clinic_settings.value<>excluded.value")
            .bind(key).bind(value.clone().unwrap_or_default()).bind(now()).bind(&a.id)
            .execute(&mut *tx).await?;
    }
    audit::change(
        &mut tx,
        &a.id,
        "administration",
        "clinic-settings",
        v.reason.trim(),
        &old,
    )
    .await?;
    let row = read_settings(&mut tx).await?;
    tx.commit().await?;
    Ok(row)
}
