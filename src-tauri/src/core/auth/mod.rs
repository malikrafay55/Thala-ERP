use super::{error::*, rbac, Tx};
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::http::HeaderMap;
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
pub async fn hash(password: String) -> Result<String> {
    if !(12..=128).contains(&password.len()) {
        return Err(INVALID);
    }
    tokio::task::spawn_blocking(move || {
        Argon2::default()
            .hash_password(
                password.as_bytes(),
                &SaltString::generate(&mut rand::rngs::OsRng),
            )
            .map(|p| p.to_string())
            .map_err(|_| INTERNAL)
    })
    .await
    .map_err(|_| INTERNAL)?
}
pub async fn verify(password: String, hash: String) -> Result<()> {
    tokio::task::spawn_blocking(move || {
        Argon2::default()
            .verify_password(
                password.as_bytes(),
                &PasswordHash::new(&hash).map_err(|_| AUTH)?,
            )
            .map_err(|_| AUTH)
    })
    .await
    .map_err(|_| INTERNAL)?
}
#[derive(Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub sid: String,
    exp: i64,
    iss: String,
    aud: String,
}
pub fn token(user: &str, sid: &str, exp: i64, key: &[u8]) -> Result<String> {
    encode(
        &Header::default(),
        &Claims {
            sub: user.into(),
            sid: sid.into(),
            exp,
            iss: "thalas".into(),
            aud: "desktop".into(),
        },
        &EncodingKey::from_secret(key),
    )
    .map_err(|_| INTERNAL)
}
pub struct Actor {
    pub id: String,
    pub sid: String,
    pub admin: bool,
    pub grants: rbac::Matrix,
}
impl Actor {
    pub fn require_admin(&self) -> Result<()> {
        if self.admin {
            Ok(())
        } else {
            Err(DENIED)
        }
    }
}
/// The session was locked from the lock screen. Only unlock and sign out accept it until the
/// password is entered again.
pub const LOCKED: Error = Error(401, "LOCKED");
pub async fn actor(tx: &mut Tx<'_>, headers: &HeaderMap, app: &crate::App) -> Result<Actor> {
    let a = actor_even_locked(tx, headers, app).await?;
    if app.locked.lock().map_err(|_| INTERNAL)?.contains(&a.sid) {
        return Err(LOCKED);
    }
    Ok(a)
}
/// The signed-in actor whether or not the session is locked. Only unlock and sign out use it.
pub async fn actor_even_locked(
    tx: &mut Tx<'_>,
    headers: &HeaderMap,
    app: &crate::App,
) -> Result<Actor> {
    let token = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or(AUTH)?;
    let mut v = Validation::default();
    v.set_audience(&["desktop"]);
    v.set_issuer(&["thalas"]);
    v.leeway = 0;
    let c = decode::<Claims>(token, &DecodingKey::from_secret(&app.key), &v)
        .map_err(|_| AUTH)?
        .claims;
    let role: Option<String> = sqlx::query_scalar("SELECT role FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.active=1 AND u.deleted_at IS NULL AND s.id=? AND u.id=? AND s.revoked_at IS NULL AND s.expires_at>?")
        .bind(&c.sid)
        .bind(&c.sub)
        .bind(super::now())
        .fetch_optional(&mut **tx)
        .await?;
    let Some(role) = role else {
        if let Ok(mut locked) = app.locked.lock() {
            locked.remove(&c.sid);
        }
        return Err(AUTH);
    };
    let admin = role == "super_admin";
    let grants = rbac::read(tx, &c.sub, admin).await?;
    Ok(Actor {
        id: c.sub,
        sid: c.sid,
        admin,
        grants: app.policy.effective(grants),
    })
}
/// Removes any locked session ids that have been revoked, expired, or belong to an inactive user.
pub async fn prune_locked(tx: &mut Tx<'_>, app: &crate::App) -> Result<()> {
    let ids: Vec<String> = app
        .locked
        .lock()
        .map_err(|_| INTERNAL)?
        .iter()
        .cloned()
        .collect();
    if ids.is_empty() {
        return Ok(());
    }
    let live: std::collections::HashSet<String> = sqlx::query_scalar(
        "SELECT s.id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id IN (SELECT value FROM json_each(?1)) AND s.revoked_at IS NULL AND s.expires_at>?2 AND u.active=1 AND u.deleted_at IS NULL",
    )
    .bind(serde_json::to_string(&ids).map_err(|_| INTERNAL)?)
    .bind(super::now())
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .collect();
    let mut locked = app.locked.lock().map_err(|_| INTERNAL)?;
    for id in ids {
        if !live.contains(&id) {
            locked.remove(&id);
        }
    }
    Ok(())
}
pub async fn access<'a>(
    s: &'a crate::App,
    h: &HeaderMap,
    module: &str,
    write: bool,
) -> Result<(Tx<'a>, Actor)> {
    let mut tx = if write {
        s.db.begin_with("BEGIN IMMEDIATE").await?
    } else {
        s.db.begin().await?
    };
    let a = actor(&mut tx, h, s).await?;
    rbac::check(&a.grants, module, write)?;
    Ok((tx, a))
}
