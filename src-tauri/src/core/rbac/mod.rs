use super::{error::*, Tx};
use std::collections::BTreeMap;
pub const MODULES: [&str; 16] = [
    "registration",
    "profile",
    "transfusions",
    "labs",
    "consultations",
    "medicines",
    "aid",
    "demand",
    "blood_donors",
    "alerts",
    "locations",
    "dashboard",
    "donations",
    "accounting",
    "hr",
    "administration",
];
pub type Matrix = BTreeMap<String, String>;
pub fn defaults(admin: bool) -> Matrix {
    MODULES
        .iter()
        .map(|m| {
            (
                m.to_string(),
                if admin {
                    "full_void"
                } else if *m == "administration" {
                    "none"
                } else {
                    "edit"
                }
                .into(),
            )
        })
        .collect()
}
pub async fn read(tx: &mut Tx<'_>, user: &str, admin: bool) -> Result<Matrix> {
    if admin {
        return Ok(defaults(true));
    }
    Ok(sqlx::query_as::<_, (String, String)>(
        "SELECT module,level FROM user_permissions WHERE user_id=? AND deleted_at IS NULL",
    )
    .bind(user)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .collect())
}
pub fn check(m: &Matrix, module: &str, edit: bool) -> Result<()> {
    match m.get(module).map(String::as_str) {
        Some("edit" | "full_void") => Ok(()),
        Some("view") if !edit => Ok(()),
        _ => Err(DENIED),
    }
}
/// Archiving (soft delete) needs the module's full_void level. Super Admin always holds it.
pub fn check_void(m: &Matrix, module: &str) -> Result<()> {
    match m.get(module).map(String::as_str) {
        Some("full_void") => Ok(()),
        _ => Err(DENIED),
    }
}
