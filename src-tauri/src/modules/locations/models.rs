use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;
/// SQL expression for a village display label, "Name (Sub-area)" when a qualifier is set.
/// Expects the villages table aliased as `v`.
pub const VILLAGE_LABEL: &str = "v.name||coalesce(' ('||nullif(trim(v.sub_area),'')||')','')";
/// SQL expression for the full hierarchy, "Village (Sub-area), Tehsil, District".
/// A part equal to the one before it is dropped ("Dadyal, Mirpur", not "Dadyal, Dadyal, Mirpur").
/// Expects villages `v`, tehsils `t` and districts `d`.
pub const AREA_LABEL: &str =
    "v.name||coalesce(' ('||nullif(trim(v.sub_area),'')||')','')||CASE WHEN lower(trim(t.name))=lower(trim(v.name)) THEN '' ELSE ', '||t.name END||CASE WHEN lower(trim(t.name))=lower(trim(d.name)) THEN '' ELSE ', '||d.name END";
/// SQL expression "Village, Tehsil" with the tehsil dropped when it repeats the village.
/// Expects villages `v` and tehsils `t`.
pub const VILLAGE_TEHSIL: &str =
    "v.name||CASE WHEN lower(trim(t.name))=lower(trim(v.name)) THEN '' ELSE ', '||t.name END";
/// District that holds referrals and records from outside Azad Jammu & Kashmir.
pub const OUTSIDE_AJK: &str = "Outside AJK";
#[derive(sqlx::FromRow, Serialize, TS)]
pub struct Location {
    pub id: String,
    pub name: String,
    pub district_id: Option<String>,
    pub tehsil_id: Option<String>,
    /// Union Council / Post Office / Mohalla qualifier. Villages only.
    pub sub_area: Option<String>,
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
    /// Villages only. Omitted keeps the current value on rename; null or blank clears it.
    #[serde(default)]
    #[ts(as = "Option<String>", optional = nullable)]
    pub sub_area: crate::core::http::Patch<String>,
    pub reason: Option<String>,
}
#[derive(Serialize, TS)]
pub struct Counts {
    pub id: String,
    pub children: Option<u32>,
    pub donors: Option<u32>,
    pub financial_donors: Option<u32>,
    pub by_support: Option<BTreeMap<String, u32>>,
}
/// Super Admin merge of a duplicate or misspelt village into the surviving one in the same tehsil.
#[derive(Deserialize, Serialize, TS)]
#[serde(deny_unknown_fields)]
pub struct MergeInput {
    pub source_village_id: String,
    pub target_village_id: String,
    pub reason: String,
}
#[derive(Serialize, TS)]
pub struct MergeResult {
    pub target: Location,
    pub patients: u32,
    pub blood_donors: u32,
    pub financial_donors: u32,
}
/// Counts for one district, tehsil or village. Sections the caller may not view are null.
#[derive(Serialize, TS, Clone, Default)]
pub struct AreaSummary {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub sub_area: Option<String>,
    pub sort_order: i64,
    pub outside_ajk: bool,
    pub active_children: Option<u32>,
    pub children_by_support: Option<BTreeMap<String, u32>>,
    pub blood_donors_total: Option<u32>,
    pub blood_donors_eligible_today: Option<u32>,
    pub upcoming_blood_demand_30d: Option<u32>,
    pub financial_donors_count: Option<u32>,
    /// Whole rupees, non-voided cash and bank donations only.
    #[ts(type = "number | null")]
    pub total_donations_pkr: Option<i64>,
}
#[derive(Serialize, TS, Clone, Default)]
pub struct CountryTotal {
    pub country: String,
    pub financial_donors: u32,
    #[ts(type = "number")]
    pub total_donations_pkr: i64,
}
/// Records outside AJK: the Outside AJK district plus NGO donors without an AJK placement.
#[derive(Serialize, TS, Clone, Default)]
pub struct OutsideSummary {
    pub active_children: Option<u32>,
    pub blood_donors_total: Option<u32>,
    pub financial_donors_count: Option<u32>,
    #[ts(type = "number | null")]
    pub total_donations_pkr: Option<i64>,
    pub by_country: Option<Vec<CountryTotal>>,
}
#[derive(Serialize, TS)]
pub struct MapSummary {
    pub as_of: String,
    pub districts: Vec<AreaSummary>,
    pub tehsils: Vec<AreaSummary>,
    pub villages: Vec<AreaSummary>,
    pub outside_ajk_summary: OutsideSummary,
}
