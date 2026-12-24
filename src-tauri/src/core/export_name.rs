//! File names for exported CSV files and print titles: "Children_by_Area_2026-12-22.csv".
//! Safe on Windows (reserved names, `<>:"/\|?*`, control characters, trailing dots and spaces)
//! and short enough for every file system, while keeping Urdu and other letters.
//! The TypeScript mirror `src/shared/format/exportName.ts` shares `tests/fixtures/export-names.json`.

/// Longest file name stem, in characters, before the extension.
pub const STEM_MAX: usize = 120;
const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

fn clean(part: &str) -> String {
    let mut out = String::new();
    for c in part.chars() {
        if c.is_whitespace() || c == '_' {
            if !out.is_empty() && !out.ends_with('_') {
                out.push('_');
            }
        } else if c.is_control() || "<>:\"/\\|?*".contains(c) {
            continue;
        } else {
            out.push(c);
        }
    }
    out.trim_matches(['_', '.', ' ']).to_string()
}

/// Joins the parts with "_" into a safe file name stem (no extension).
pub fn stem(parts: &[&str]) -> String {
    let joined = parts
        .iter()
        .map(|p| clean(p))
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("_");
    let mut s: String = joined.chars().take(STEM_MAX).collect();
    s = s.trim_end_matches(['_', '.', ' ']).to_string();
    if s.is_empty() {
        return "Export".into();
    }
    let base = s.split('.').next().unwrap_or_default();
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(base)) {
        s.push_str("_file");
    }
    s
}

/// Safe file name with its extension, for example `file(&["Children by Area", "2026-12-22"], "csv")`.
pub fn file(parts: &[&str], extension: &str) -> String {
    format!("{}.{extension}", stem(parts))
}

/// Parts of the saved PDF name of each printed document, so the Windows "Save as PDF" dialog
/// offers `Ayesha_Bibi_REG-2026-0001_Complete_File_2026-12-22.pdf`. `fields` holds the named
/// values the kind uses (missing ones are left out). Mirrored by `printParts` in
/// `src/shared/format/exportName.ts`; both are checked against `tests/fixtures/print-titles.json`.
pub fn print_parts(kind: &str, fields: &[(&str, &str)]) -> Vec<String> {
    let get = |k: &str| {
        fields
            .iter()
            .find(|(name, _)| *name == k)
            .map(|(_, v)| v.to_string())
            .unwrap_or_default()
    };
    let words = |w: &str| w.to_string();
    let parts = match kind {
        "complete_file" => vec![
            get("name"),
            get("reg_no"),
            words("Complete File"),
            get("date"),
        ],
        // A donor copy leaves the building: its file name carries the registration number only.
        "donor_copy" => vec![
            get("reg_no"),
            words("Complete File"),
            words("Donor Copy"),
            get("date"),
        ],
        "registration_slip" => vec![
            get("name"),
            get("reg_no"),
            words("Registration Slip"),
            get("date"),
        ],
        "transfusion_log" => vec![
            get("name"),
            get("reg_no"),
            words("Transfusion Log"),
            get("date"),
        ],
        "salary_slip" => vec![
            get("name"),
            get("staff_code"),
            words("Salary Slip"),
            get("month"),
        ],
        "payroll_sheet" => vec![words("Payroll Sheet"), get("month")],
        "receipt" => vec![
            get("donor"),
            get("receipt_no"),
            words("Donation Receipt"),
            get("date"),
        ],
        "annual_statement" => vec![get("donor"), words("Annual Statement"), get("year")],
        "weekly_blood_sheet" => vec![words("Weekly Blood Sheet"), get("date")],
        "voucher" => vec![get("kind"), get("voucher_no"), get("date")],
        _ => vec![get("title"), get("date")],
    };
    parts.into_iter().filter(|p| !p.trim().is_empty()).collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn shared_vectors_give_the_same_names_as_the_screens() {
        let v: serde_json::Value =
            serde_json::from_str(include_str!("../../../tests/fixtures/export-names.json"))
                .unwrap();
        for case in v["cases"].as_array().unwrap() {
            let parts: Vec<&str> = case["parts"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| p.as_str().unwrap())
                .collect();
            assert_eq!(
                super::stem(&parts),
                case["name"].as_str().unwrap(),
                "{parts:?}"
            );
        }
        assert_eq!(
            super::file(&["Children by Area", "2026-12-22"], "csv"),
            "Children_by_Area_2026-12-22.csv"
        );
        let titles: serde_json::Value =
            serde_json::from_str(include_str!("../../../tests/fixtures/print-titles.json"))
                .unwrap();
        for case in titles["cases"].as_array().unwrap() {
            let fields: Vec<(&str, &str)> = case["fields"]
                .as_object()
                .unwrap()
                .iter()
                .map(|(k, v)| (k.as_str(), v.as_str().unwrap()))
                .collect();
            let parts = super::print_parts(case["kind"].as_str().unwrap(), &fields);
            let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
            assert_eq!(
                super::stem(&parts),
                case["name"].as_str().unwrap(),
                "{case}"
            );
        }
        let long = "ب".repeat(300);
        assert_eq!(super::stem(&[&long]).chars().count(), super::STEM_MAX);
    }
}
