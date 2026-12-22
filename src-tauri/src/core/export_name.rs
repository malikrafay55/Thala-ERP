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
        let long = "ب".repeat(300);
        assert_eq!(super::stem(&[&long]).chars().count(), super::STEM_MAX);
    }
}
