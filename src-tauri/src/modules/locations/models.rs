use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(sqlx::FromRow, Serialize, TS)]
pub struct Location {
    pub id: String,
    pub name: String,
    pub district_id: Option<String>,
    pub tehsil_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
}
#[derive(Deserialize, TS, Default)]
#[serde(deny_unknown_fields)]
pub struct PlaceInput {
    pub name: Option<String>,
    pub district_id: Option<String>,
    pub tehsil_id: Option<String>,
    pub reason: Option<String>,
}
#[derive(Serialize, TS)]
pub struct Counts {
    pub id: String,
    pub children: Option<u32>,
    pub donors: Option<u32>,
    pub by_support: Option<std::collections::BTreeMap<String, u32>>,
}
