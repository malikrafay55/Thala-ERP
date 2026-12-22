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
    /// Heading of the printed document ("Donation receipt"); empty for a plain report.
    #[serde(default)]
    pub title: String,
    /// Label and value pairs printed as a two-column list above the tables.
    #[serde(default)]
    pub facts: Vec<PrintFact>,
    /// Labels of the signature lines at the foot of a signed document.
    #[serde(default)]
    pub signatures: Vec<String>,
    /// Parts of the saved PDF file name, joined by `core::export_name::stem`.
    #[serde(default)]
    pub file_parts: Vec<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct PrintFact {
    pub label: String,
    pub value: String,
}
impl PrintFact {
    pub fn new(label: &str, value: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            value: value.into(),
        }
    }
}
use crate::modules::demand::models::DemandRow;
