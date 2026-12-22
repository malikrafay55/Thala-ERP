#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct Overview {
    // Financial KPIs in whole paisa, summed without rounding.
    #[ts(type = "{ [key in string]?: number } | null")]
    pub finance_paisa: Option<std::collections::BTreeMap<String, i64>>,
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
    // Report totals in whole paisa, summed without rounding.
    #[serde(default)]
    #[ts(type = "{ [key in string]?: number }")]
    pub totals_paisa: std::collections::BTreeMap<String, i64>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct PrintData {
    pub branding: String,
    pub as_of: String,
    pub sections: Vec<Report>,
    pub text: Option<String>,
    /// Footnote sentences printed under the tables.
    #[serde(default)]
    pub notes: Vec<String>,
}
use crate::modules::demand::models::DemandRow;
