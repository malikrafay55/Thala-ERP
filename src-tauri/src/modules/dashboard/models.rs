#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct Overview {
    pub finance: Option<std::collections::BTreeMap<String, f64>>,
    pub active: Option<u32>,
    pub by_support: Option<std::collections::BTreeMap<String, u32>>,
    pub overdue: Option<u32>,
    pub transfusions: Option<u32>,
    pub demand: Option<Vec<DemandRow>>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Report {
    pub title: String,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub totals: std::collections::BTreeMap<String, f64>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct PrintData {
    pub branding: String,
    pub as_of: String,
    pub sections: Vec<Report>,
    pub text: Option<String>,
}
use crate::modules::demand::models::DemandRow;
