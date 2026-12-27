#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct AlertSource {
    pub kind: String,
    pub id: String,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct AlertRow {
    pub source: AlertSource,
    pub medicine_id: Option<String>,
    pub due_on: Option<String>,
    pub bucket: String,
    pub summary: String,
    pub patient_id: Option<String>,
    pub updated_at: String,
    pub contacts: Vec<Reminder>,
    /// Child's full name, or the medicine's name with its strength.
    #[serde(default)]
    pub name: Option<String>,
    /// Child's registration number.
    #[serde(default)]
    pub reg_no: Option<String>,
    /// What is due in plain words: "Transfusion", "Checkup with Dr X", "Lab test: CBC".
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub blood_group: Option<String>,
    /// Village and tehsil of the child.
    #[serde(default)]
    pub place: Option<String>,
    /// Latest photo of the child; only with registration view (owner module of identity media).
    #[serde(default)]
    pub photo_id: Option<String>,
    /// Parent's phone on the registration; only with registration view.
    #[serde(default)]
    pub phone: Option<String>,
    /// Stock rows: batch number of an expiring or expired batch.
    #[serde(default)]
    pub batch_no: Option<String>,
    /// Stock rows: units left (in the batch, or of the item when stock is low).
    #[serde(default)]
    #[ts(type = "number | null")]
    pub remaining: Option<i64>,
    /// Low stock rows: the item's low-stock threshold.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub threshold: Option<i64>,
    /// Transfusion rows on Home: the child's last pre-transfusion Hb.
    #[serde(default)]
    pub last_hb: Option<f64>,
    /// Low stock rows on Home: about how many days the usable units last at recent use, the same
    /// figure as Stock's `days_left`; null when nothing was issued in the last 90 days.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub days_cover: Option<i64>,
    /// `lab_interval` rows on Home: the last result of the test, when there is one.
    #[serde(default)]
    pub last_result: Option<f64>,
    /// Transfusion rows on Home: how far blood is arranged for the booking (`pending`,
    /// `donor_committed` or `blood_arranged`).
    #[serde(default)]
    pub arrangement_status: Option<String>,
}
impl AlertRow {
    /// A row with only the optional detail fields empty; callers fill the rest.
    pub fn blank() -> Self {
        Self {
            source: AlertSource {
                kind: String::new(),
                id: String::new(),
            },
            medicine_id: None,
            due_on: None,
            bucket: String::new(),
            summary: String::new(),
            patient_id: None,
            updated_at: String::new(),
            contacts: vec![],
            name: None,
            reg_no: None,
            label: None,
            blood_group: None,
            place: None,
            photo_id: None,
            phone: None,
            batch_no: None,
            remaining: None,
            threshold: None,
            last_hb: None,
            days_cover: None,
            last_result: None,
            arrangement_status: None,
        }
    }
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
pub struct Reminder {
    pub id: String,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub transfusion_id: Option<String>,
    pub consultation_id: Option<String>,
    pub lab_order_id: Option<String>,
    pub contacted_at: String,
    pub notes: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Contact {
    pub source: AlertSource,
    pub notes: Option<String>,
}
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone)]
#[serde(deny_unknown_fields)]
pub struct Reschedule {
    pub source: AlertSource,
    pub due_on: String,
    pub reason: String,
}

#[derive(serde::Serialize, ts_rs::TS, Default)]
pub struct AlertSummary {
    pub critical_count: u32,
    pub warning_count: u32,
    pub upcoming_count: u32,
    pub total_count: u32,
    pub transfusions: u32,
    pub consultations: u32,
    pub lab_tests: u32,
    pub medicine_stock: u32,
    pub preview: Vec<AlertPreview>,
}
#[derive(serde::Serialize, ts_rs::TS)]
pub struct AlertPreview {
    pub title: String,
    /// What is due and when, in words: "Transfusion overdue 3 days", "Out of stock".
    pub detail: String,
    pub queue: String,
    pub severity: String,
    pub target: String,
}
