//! Plain-language text for print output, CSV names and messages. Screens use the TypeScript
//! mirror in `src/shared/format`. CSV data columns keep ISO dates so files re-import.

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const MONTH_NAMES: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

/// "2026-12-22" to "22 Dec 2026". Anything that is not a calendar date is returned unchanged.
pub fn date(iso: &str) -> String {
    match iso
        .get(..10)
        .and_then(|d| d.parse::<chrono::NaiveDate>().ok())
    {
        Some(d) => {
            use chrono::Datelike;
            format!("{} {} {}", d.day(), MONTHS[d.month0() as usize], d.year())
        }
        None => iso.to_string(),
    }
}

/// A UTC timestamp to Asia/Karachi (UTC+05:00, no daylight saving): "22 Dec 2026, 3:40 pm".
pub fn date_time(stamp: &str) -> String {
    let Ok(t) = chrono::DateTime::parse_from_rfc3339(stamp) else {
        return date(stamp);
    };
    let local = t.naive_utc() + chrono::Duration::hours(5);
    use chrono::Timelike;
    let (pm, hour) = local.hour12();
    format!(
        "{}, {}:{:02} {}",
        date(&local.date().to_string()),
        hour,
        local.minute(),
        if pm { "pm" } else { "am" }
    )
}

/// Calendar day in Asia/Karachi of a stored timestamp, as an ISO date ("2026-12-22"). An RFC 3339
/// UTC stamp moves to Karachi time; a display stamp ("Tue 2026-12-22 3:40 PM PKT (UTC+05:00)")
/// already reads in Karachi time. Anything else is returned unchanged.
pub fn local_day(stamp: &str) -> String {
    if let Ok(t) = chrono::DateTime::parse_from_rfc3339(stamp) {
        return (t.naive_utc() + chrono::Duration::hours(5))
            .date()
            .to_string();
    }
    stamp
        .split_whitespace()
        .find(|w| w.len() == 10 && w.parse::<chrono::NaiveDate>().is_ok())
        .map(String::from)
        .unwrap_or_else(|| stamp.to_string())
}

/// "2026-12" to "December 2026". Anything else is returned unchanged.
pub fn month(ym: &str) -> String {
    match format!("{ym}-01").parse::<chrono::NaiveDate>() {
        Ok(d) if ym.len() == 7 => {
            use chrono::Datelike;
            format!("{} {}", MONTH_NAMES[d.month0() as usize], d.year())
        }
        _ => ym.to_string(),
    }
}

/// "1 day", "2 days". `many` is the plural form.
pub fn plural(n: i64, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// A transfusion quantity: "1 unit", "2 units", "1.5 units", "250 ml". ml is never converted.
pub fn units(quantity: f64, unit: &str) -> String {
    let n = if quantity.fract() == 0.0 {
        format!("{}", quantity as i64)
    } else {
        format!("{quantity}")
    };
    match unit {
        "units" | "unit" => format!("{n} {}", if quantity == 1.0 { "unit" } else { "units" }),
        other => format!("{n} {other}"),
    }
}

/// Joins address or note parts with ", ", dropping empty parts and trailing commas, so no part
/// ever reads ", ,".
pub fn join_parts<'a>(parts: impl IntoIterator<Item = &'a str>) -> String {
    parts
        .into_iter()
        .map(|p| p.trim().trim_end_matches([',', ';']).trim())
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join(", ")
}

/// How large amounts are grouped in words on receipts.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Grouping {
    /// Pakistani usage: thousand, lakh, crore.
    LakhCrore,
    /// International usage: thousand, million, billion.
    Thousands,
}
/// Owner decision D7: default until confirmed. Receipts say "one lakh twenty thousand".
pub const AMOUNT_GROUPING: Grouping = Grouping::LakhCrore;

const ONES: [&str; 20] = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
];
const TENS: [&str; 10] = [
    "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
];

fn below_thousand(n: u64) -> String {
    let mut out = vec![];
    if n >= 100 {
        out.push(format!("{} hundred", ONES[(n / 100) as usize]));
    }
    let rest = n % 100;
    if rest > 0 || n == 0 {
        out.push(if rest < 20 {
            ONES[rest as usize].to_string()
        } else if rest.is_multiple_of(10) {
            TENS[(rest / 10) as usize].to_string()
        } else {
            format!(
                "{}-{}",
                TENS[(rest / 10) as usize],
                ONES[(rest % 10) as usize]
            )
        });
    }
    out.join(" ")
}

/// Whole number in words with the chosen grouping.
pub fn number_words(n: u64, g: Grouping) -> String {
    if n == 0 {
        return "zero".into();
    }
    let scales: &[(u64, &str)] = match g {
        Grouping::LakhCrore => &[
            (10_000_000, "crore"),
            (100_000, "lakh"),
            (1_000, "thousand"),
        ],
        Grouping::Thousands => &[
            (1_000_000_000, "billion"),
            (1_000_000, "million"),
            (1_000, "thousand"),
        ],
    };
    let mut parts = vec![];
    let mut rest = n;
    for (i, (size, name)) in scales.iter().enumerate() {
        if rest >= *size {
            let count = rest / size;
            // The largest scale may repeat ("one hundred crore", "twenty thousand crore").
            let words = if i == 0 {
                number_words(count, g)
            } else {
                below_thousand(count)
            };
            parts.push(format!("{words} {name}"));
            rest %= size;
        }
    }
    if rest > 0 {
        parts.push(below_thousand(rest));
    }
    parts.join(" ")
}

/// Amount in words for receipts: "Rupees one lakh twenty thousand only",
/// "Rupees ten and fifty paisa only". Negative amounts are not printed in words.
pub fn amount_words(paisa: i64) -> String {
    amount_words_with(paisa, AMOUNT_GROUPING)
}
pub fn amount_words_with(paisa: i64, g: Grouping) -> String {
    let n = paisa.unsigned_abs();
    let (rupees, rest) = (n / 100, n % 100);
    let mut out = format!(
        "{}Rupees {}",
        if paisa < 0 { "Minus " } else { "" },
        number_words(rupees, g)
    );
    if rest > 0 {
        out.push_str(&format!(" and {} paisa", below_thousand(rest)));
    }
    out.push_str(" only");
    out
}

/// Plain label for stored vocabulary in print output ("bank_transfer" to "Bank transfer").
pub fn label(value: &str) -> String {
    match value {
        "jazzcash" => "JazzCash".into(),
        "easypaisa" => "Easypaisa".into(),
        "in_kind" => "In kind".into(),
        "zakat" => "Zakat".into(),
        "sadaqah" => "Sadaqah".into(),
        other => {
            let spaced = other.replace('_', " ");
            let mut c = spaced.chars();
            c.next()
                .map(|f| f.to_uppercase().chain(c).collect())
                .unwrap_or_default()
        }
    }
}

/// Display local mobile numbers without changing the stored value.
pub fn phone(value: &str) -> String {
    let digits: String = value
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect();
    if digits.len() == 11 && digits.starts_with('0') && digits.bytes().all(|c| c.is_ascii_digit()) {
        format!("{} {}", &digits[..4], &digits[4..])
    } else {
        value.trim().to_owned()
    }
}

pub fn group(value: &str) -> String {
    value.replace('-', "−")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dates_read_as_day_month_year_in_karachi_time() {
        assert_eq!(local_day("2026-12-22T19:30:00.000000Z"), "2026-12-23");
        assert_eq!(local_day("2026-12-22T18:59:59Z"), "2026-12-22");
        assert_eq!(
            local_day("Tue 2026-12-22 3:40 PM PKT (UTC+05:00)"),
            "2026-12-22"
        );
        assert_eq!(local_day("not a stamp"), "not a stamp");
        assert_eq!(date("2026-12-22"), "22 Dec 2026");
        assert_eq!(date("2026-01-05"), "5 Jan 2026");
        assert_eq!(date("not a date"), "not a date");
        assert_eq!(
            date_time("2026-12-22T10:40:00.000000Z"),
            "22 Dec 2026, 3:40 pm"
        );
        // Midnight boundary moves the calendar day.
        assert_eq!(date_time("2026-12-31T19:05:00Z"), "1 Jan 2027, 12:05 am");
        assert_eq!(month("2026-12"), "December 2026");
        assert_eq!(month("2026-13"), "2026-13");
    }
    #[test]
    fn counts_units_and_parts_read_naturally() {
        assert_eq!(plural(1, "day", "days"), "1 day");
        assert_eq!(plural(0, "batch", "batches"), "0 batches");
        assert_eq!(units(1.0, "units"), "1 unit");
        assert_eq!(units(2.0, "units"), "2 units");
        assert_eq!(units(1.5, "units"), "1.5 units");
        assert_eq!(units(250.0, "ml"), "250 ml");
        assert_eq!(
            join_parts(["House 4,", " ", "Kotli", "AJK"]),
            "House 4, Kotli, AJK"
        );
        assert_eq!(join_parts(["", ","]), "");
    }
    #[test]
    fn amounts_in_words_follow_pakistani_grouping_by_default() {
        assert_eq!(
            amount_words(12_000_000),
            "Rupees one lakh twenty thousand only"
        );
        assert_eq!(amount_words(1_050), "Rupees ten and fifty paisa only");
        assert_eq!(amount_words(0), "Rupees zero only");
        assert_eq!(
            amount_words(12_345_678_900),
            "Rupees twelve crore thirty-four lakh fifty-six thousand seven hundred eighty-nine only"
        );
        assert_eq!(
            amount_words_with(12_000_000, Grouping::Thousands),
            "Rupees one hundred twenty thousand only"
        );
        assert_eq!(
            amount_words(1_000_000_000_000),
            "Rupees one thousand crore only"
        );
        assert_eq!(amount_words(-100), "Minus Rupees one only");
    }
    #[test]
    fn vocabulary_labels_are_sentence_case() {
        assert_eq!(label("bank_transfer"), "Bank transfer");
        assert_eq!(label("cash"), "Cash");
        assert_eq!(label("zakat"), "Zakat");
        assert_eq!(label("in_kind"), "In kind");
    }
}
