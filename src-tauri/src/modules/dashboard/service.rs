use super::{models::*, repo};
use crate::{
    core::{error::*, *},
    modules::registration::service as reg,
    App,
};
use axum::http::HeaderMap;
const MODULE: &str = "dashboard";
use crate::modules::{
    alerts::service as alerts, blood_donors::service as donors, demand::service as board,
};
use http::{Filters, OutputRequest};
pub async fn overview(s: &App, h: &HeaderMap, f: Filters) -> Result<Overview> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    f.period()?;
    let can = |m| rbac::check(&a.grants, m, false).is_ok();
    let mut o = Overview::default();
    if can("registration") {
        let (n, m, l, b, d) = repo::stats(&mut tx, &reg::today().to_string()).await?;
        o.active = Some(n);
        o.by_support = Some(
            [
                ("Medicines".into(), m),
                ("Labs".into(), l),
                ("Blood".into(), b),
                ("Aid".into(), d),
            ]
            .into(),
        )
    }
    if can("alerts") {
        o.overdue = Some(
            alerts::rows(&mut tx, &a, &Filters::default())
                .await?
                .iter()
                .filter(|x| x.bucket == "overdue")
                .count() as u32,
        )
    }
    if can("transfusions") {
        o.transfusions = Some(
            repo::report(&mut tx, "monthly-transfusions", &f)
                .await?
                .rows
                .len() as u32,
        )
    }
    if can("demand") {
        o.demand = Some(board::grid(&mut tx, &Filters::default()).await?)
    }
    if can("accounting") && can("donations") {
        o.finance_paisa = Some(ledger::summary(&mut tx, &a, &f).await?)
    }
    Ok(o)
}
pub async fn report(s: &App, h: &HeaderMap, key: &str, f: &Filters) -> Result<Report> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    let module = match key {
        "ledger" | "income-expense" | "categories" | "utilization" => {
            return financial(&mut tx, &a, key, f).await
        }
        "area" => "registration",
        "blood-groups" => "registration",
        "deserving-families" => "registration",
        "monthly-transfusions" => "transfusions",
        "monthly-checkups" => "consultations",
        "dispensed" => "medicines",
        "stock" => "medicines",
        "assistance" => "aid",
        _ => return Err(MISSING),
    };
    rbac::check(&a.grants, module, false)?;
    repo::report(&mut tx, key, f).await
}
async fn csv_destination(s: &App, name: String) -> Result<std::path::PathBuf> {
    save_dialog(s, name, "CSV", "csv").await
}
/// Native save dialog for a file the backend writes (CSV exports, document downloads). In the
/// debug QA harness the file goes to the test folder instead. The chosen path never reaches React.
pub(crate) async fn save_dialog(
    _s: &App,
    name: String,
    label: &str,
    extension: &str,
) -> Result<std::path::PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(dir) = &_s.qa_csv_dir {
        return Ok(dir.join(name));
    }
    let file = rfd::AsyncFileDialog::new()
        .add_filter(label, &[extension])
        .set_file_name(name)
        .save_file()
        .await
        .ok_or(Error(400, "CANCELLED"))?;
    let path = file.path();
    if !path
        .extension()
        .is_some_and(|x| x.eq_ignore_ascii_case(extension))
    {
        return Err(INVALID);
    }
    Ok(path.to_owned())
}
async fn log_export(s: &App, h: &HeaderMap, module: &str) -> Result<()> {
    let (mut tx, a) = auth::access(s, h, module, false).await?;
    audit::log(
        &mut tx,
        &a.id,
        module,
        &http::key(h)?,
        "CREATE",
        Some("CSV export requested"),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
pub async fn save_table(s: &App, h: &HeaderMap, module: &str, r: Report) -> Result<String> {
    if r.title.is_empty()
        || r.title.len() > 60
        || !r
            .title
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        || r.columns.is_empty()
        || r.rows.iter().any(|row| row.len() != r.columns.len())
    {
        return Err(INVALID);
    }
    drop(auth::access(s, h, module, false).await?);
    // The desk sends a plain-words title with the date ("Medicines_template_2026-12-22").
    let path = &csv_destination(s, export_name::file(&[&r.title], "csv")).await?;
    log_export(s, h, module).await?;
    storage::write_csv(path, csv(&r).as_bytes()).map_err(|_| Error(500, "CSV_WRITE"))?;
    Ok(path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned())
}
pub async fn save_csv(s: &App, h: &HeaderMap, key: &str, f: &Filters) -> Result<String> {
    if f.format.as_deref() != Some("csv") {
        return Err(INVALID);
    }
    let r = report(s, h, key, f).await?;
    let path = &csv_destination(s, report_file_name(key, &r, f)?).await?;
    let data = csv(&r);
    log_export(s, h, MODULE).await?;
    storage::write_csv(path, data.as_bytes()).map_err(|_| Error(500, "CSV_WRITE"))?;
    Ok(path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned())
}
/// "Children_by_Area_2026-12-22.csv": the report's plain title and today's date, or the report's
/// month for monthly reports ("Monthly_transfusions_2026-12.csv").
pub fn report_file_name(key: &str, r: &Report, f: &Filters) -> Result<String> {
    let title = r.title.split(',').next().unwrap_or(key).trim().to_string();
    let monthly = r.title.contains(',');
    let when = if monthly {
        f.period()?
    } else {
        reg::today().to_string()
    };
    Ok(export_name::file(&[&title, &when], "csv"))
}
pub fn csv(r: &Report) -> String {
    let quote = |v: &String| {
        let decimal = v.strip_prefix('-').is_some_and(|amount| {
            let mut pieces = amount.split('.');
            let int = pieces.next().unwrap_or_default();
            let fraction = pieces.next();
            let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
            let mut groups = int.split(',');
            digits(groups.next().unwrap_or_default())
                && groups.all(|g| g.len() == 3 && digits(g))
                && fraction.is_none_or(digits)
                && pieces.next().is_none()
        });
        let guard = if !decimal && v.trim_start().starts_with(['=', '+', '-', '@', '\''])
            || v.starts_with(['\t', '\r', '\n'])
        {
            "'"
        } else {
            ""
        };
        format!("\"{}{}\"", guard, v.replace('"', "\"\""))
    };
    let mut out = String::from("\u{feff}");
    for row in std::iter::once(&r.columns).chain(&r.rows) {
        out.push_str(&row.iter().map(quote).collect::<Vec<_>>().join(","));
        out.push_str("\r\n")
    }
    out
}
pub fn printed(sections: Vec<Report>, text: Option<String>) -> PrintData {
    PrintData {
        branding: "Thalas NGO Operations".into(),
        as_of: reg::today().to_string(),
        sections,
        text,
        notes: vec![],
    }
}
/// Owner decision D10: default until confirmed. Footnote on salary slips and payroll sheets, which
/// print names and codes from today's staff records rather than a copy kept at approval.
pub const PAYROLL_NOTE: &str = "Names and staff codes are as they are in staff records today.";
pub async fn output(s: &App, h: &HeaderMap, template: &str, r: OutputRequest) -> Result<PrintData> {
    if !matches!(r.format.as_str(), "a4" | "text") {
        return Err(INVALID);
    }
    let mut f = r.filters.unwrap_or_default();
    match template {
        "receipt" => {
            let x = giving::donation(s, h, r.id.as_deref().ok_or(INVALID)?).await?;
            let title = format!(
                "{}Donation receipt {}",
                if x.voided { "Cancelled: " } else { "" },
                x.receipt_no
            );
            let words = text::amount_words(x.amount_paisa);
            let message = format!(
                "{}\n{title}\nReceived {}, {} fund, {}\nPKR {}\n{words}",
                s.policy.summary().organization,
                text::date(&x.received_on),
                text::label(&x.fund),
                text::label(&x.method),
                pkr(x.amount_paisa)
            );
            let mut out = printed(
                vec![table(
                    title,
                    "Received|Donor|Method|Reference|Fund|PKR",
                    vec![vec![
                        text::date(&x.received_on),
                        x.donor,
                        text::label(&x.method),
                        x.reference.unwrap_or_default(),
                        text::label(&x.fund),
                        pkr(x.amount_paisa),
                    ]],
                )],
                (r.format == "text").then_some(message),
            );
            out.notes.push(format!("Amount in words: {words}"));
            Ok(out)
        }
        // A cash book entry: money spent, money received or a move between accounts.
        "voucher" if r.format == "a4" => {
            let x = ledger::voucher(s, h, r.id.as_deref().ok_or(INVALID)?).await?;
            let kind = match x.kind.as_str() {
                "expense" => "Payment voucher",
                "income" => "Money received",
                "noncash" => "Donation in kind",
                _ => "Move between accounts",
            };
            let cancelled = x.void_reason.is_some();
            let title = format!(
                "{}{kind} {}",
                if cancelled { "Cancelled: " } else { "" },
                x.voucher_no.trim()
            );
            let party = match x.kind.as_str() {
                "expense" => "Paid to",
                "income" | "noncash" => "Received from",
                _ => "Details",
            };
            let words = text::amount_words(x.amount_paisa);
            let mut out = printed(
                vec![table(
                    title,
                    &format!("Date|{party}|Kind of spending|Account|Fund|PKR"),
                    vec![vec![
                        text::date(&x.posted_on),
                        x.payee.unwrap_or_default(),
                        x.category.unwrap_or_default(),
                        x.account.unwrap_or_else(|| "In kind".into()),
                        text::label(&x.fund),
                        pkr(x.amount_paisa),
                    ]],
                )],
                None,
            );
            out.notes.push(format!("Amount in words: {words}"));
            if let Some(n) = x.notes.filter(|n| !n.trim().is_empty()) {
                out.notes.push(format!("Notes: {}", n.trim()));
            }
            if let Some(reason) = x.void_reason {
                out.notes.push(format!("Cancelled: {}", reason.trim()));
            }
            Ok(out)
        }
        "statement" if r.format == "a4" => {
            let x = giving::statement(s, h, r.id.as_deref().ok_or(INVALID)?, f).await?;
            let mut report = table(
                format!("{}: Annual donations {}", x.donor, x.year),
                "Received|Receipt|Method|Fund|PKR|Status",
                x.donations
                    .into_iter()
                    .map(|d| {
                        vec![
                            text::date(&d.received_on),
                            d.receipt_no,
                            text::label(&d.method),
                            text::label(&d.fund),
                            pkr(d.amount_paisa),
                            if d.voided {
                                "Cancelled".into()
                            } else {
                                "Posted".into()
                            },
                        ]
                    })
                    .collect(),
            );
            for (k, v) in x.totals_by_fund {
                report
                    .totals_paisa
                    .insert(text::label(&k), ledger::add_paisa(0, v)?);
            }
            report
                .totals_paisa
                .insert("In kind".into(), ledger::add_paisa(0, x.in_kind_paisa)?);
            Ok(printed(vec![report], None))
        }
        "payroll-sheet" | "salary-slip" if r.format == "a4" => {
            let slip = template == "salary-slip";
            let (run, items) = payroll::sheet(s, h, r.id.as_deref().ok_or(INVALID)?, slip).await?;
            let member = if slip {
                Some(payroll::member(s, h, &items.first().ok_or(MISSING)?.staff_id).await?)
            } else {
                None
            };
            let total = items
                .iter()
                .try_fold(0, |sum, x| ledger::add_paisa(sum, x.net_paisa))?;
            let mut report = table(
                format!(
                    "{}, {}, {}",
                    if slip { "Salary slip" } else { "Payroll sheet" },
                    text::month(&run.month),
                    if run.voided {
                        "posting cancelled"
                    } else if run.status == "approved" {
                        "approved"
                    } else {
                        "draft"
                    }
                ),
                "Staff|Name|Base|Allowance|Deduction|Advance|Net",
                items
                    .into_iter()
                    .map(|i| {
                        vec![
                            i.staff_code,
                            i.name,
                            pkr(i.base_paisa),
                            pkr(i.allowance_paisa),
                            pkr(i.deduction_paisa),
                            pkr(i.advance_paisa),
                            pkr(i.net_paisa),
                        ]
                    })
                    .collect(),
            );
            if let Some(m) = member {
                let c = m.cnic;
                let cnic = if c.len() == 13 && c.is_ascii() {
                    format!("{}-{}-{}", &c[..5], &c[5..12], &c[12..])
                } else {
                    c
                };
                report
                    .title
                    .push_str(&format!(", {}, CNIC {}", m.designation, cnic));
            }
            report.totals_paisa.insert("Net pay".into(), total);
            let mut out = printed(vec![report], None);
            out.notes.push(PAYROLL_NOTE.into());
            Ok(out)
        }

        "weekly" => {
            f.window = Some("7".into());
            f.bucket = None;
            f.arrangement_status = None;
            let rows = board::board(s, h, f).await?;
            let mut text = format!(
                "Weekly blood requirement: {} through {} (including overdue)\n",
                reg::today(),
                reg::today() + chrono::Duration::days(7)
            );
            let mut lines = vec![];
            let mut total = [0u64; 5];
            for x in rows {
                text.push_str(&format!(
                    "{}: {} not yet arranged, {} ready donors\n",
                    x.group,
                    text::plural(x.remaining_bags.into(), "bag", "bags"),
                    x.ready
                ));
                for (t, n) in total.iter_mut().zip([
                    x.overdue,
                    x.today_to_7,
                    x.gross_bags,
                    x.remaining_bags,
                    x.ready,
                ]) {
                    *t += u64::from(n);
                }
                lines.push(vec![
                    x.group,
                    x.overdue.to_string(),
                    x.today_to_7.to_string(),
                    x.gross_bags.to_string(),
                    x.remaining_bags.to_string(),
                    x.ready.to_string(),
                ])
            }
            let mut sum = vec!["Total".to_string()];
            sum.extend(total.iter().map(u64::to_string));
            lines.push(sum);
            Ok(printed(
                vec![Report {
                    title: "Weekly blood requirement including overdue".into(),
                    columns: "Blood group|Overdue children|Due in the next 7 days|Bags needed|Not yet arranged|Ready donors"
                        .split('|')
                        .map(String::from)
                        .collect(),
                    rows: lines,
                    totals_paisa: Default::default(),
                }],
                (r.format == "text").then_some(text),
            ))
        }
        "donor-request" if r.format == "text" => {
            let (mut tx, a) = auth::access(s, h, "demand", false).await?;
            rbac::check(&a.grants, "blood_donors", false)?;
            let d = donors::donor(&mut tx, r.id.as_deref().ok_or(INVALID)?).await?;
            if !d.ready || d.reserved.is_some() {
                return Err(CONFLICT);
            }
            Ok(printed(vec![],Some(format!("Our support team is coordinating a {} blood request. Please reply if available to speak with our coordinator.",d.blood_group))))
        }
        "reminder" if r.format == "text" => {
            let x = alerts::list(s, h, f)
                .await?
                .into_iter()
                .find(|x| x.patient_id.is_some() && Some(&x.source.id) == r.id.as_ref())
                .ok_or(MISSING)?;
            Ok(printed(vec![],Some(format!("A reminder from the support team about your appointment dated {}. Please contact us to confirm or reschedule.",x.due_on.unwrap_or_default()))))
        }
        "report" if r.format == "a4" => Ok(printed(
            vec![report(s, h, r.id.as_deref().ok_or(INVALID)?, &f).await?],
            None,
        )),
        _ => Err(MISSING),
    }
}
use crate::modules::{
    accounting::service as ledger, donations::service as giving, hr::service as payroll,
};
fn pkr(n: i64) -> String {
    format!(
        "{}{}.{:02}",
        if n < 0 { "-" } else { "" },
        (n.unsigned_abs() / 100)
            .to_string()
            .chars()
            .rev()
            .enumerate()
            .fold(String::new(), |mut out, (i, c)| {
                if i > 0 && i % 3 == 0 {
                    out.insert(0, ',');
                }
                out.insert(0, c);
                out
            }),
        n.unsigned_abs() % 100
    )
}
fn table(title: String, labels: &str, rows: Vec<Vec<String>>) -> Report {
    Report {
        title,
        columns: labels.split('|').map(String::from).collect(),
        rows,
        totals_paisa: Default::default(),
    }
}
async fn financial(tx: &mut Tx<'_>, a: &auth::Actor, key: &str, f: &Filters) -> Result<Report> {
    use std::collections::BTreeMap;
    let mut rows = vec![];
    let mut groups = BTreeMap::<(String, String), (i64, i64)>::new();
    let mut income = 0;
    let mut expense = 0;
    for x in ledger::financial(tx, a, f).await? {
        if key == "utilization" && x.fund != "zakat"
            || matches!(key, "categories" | "utilization") && x.kind != "expense"
        {
            continue;
        }
        let account = x.account.unwrap_or_default();
        let category = x.category.unwrap_or_default();
        let group = if key == "categories" {
            category.clone()
        } else {
            account.clone()
        };
        let pair = groups.entry((group, x.fund.clone())).or_default();
        if x.kind == "income" {
            income = ledger::add_paisa(income, x.amount_paisa)?;
            pair.0 = ledger::add_paisa(pair.0, x.amount_paisa)?;
        } else {
            expense = ledger::add_paisa(expense, x.amount_paisa)?;
            pair.1 = ledger::add_paisa(pair.1, x.amount_paisa)?;
        }
        if matches!(key, "ledger" | "utilization") {
            rows.push(vec![
                x.posted_on,
                x.voucher_no,
                account,
                x.fund,
                x.kind,
                category,
                x.payee.unwrap_or_default(),
                pkr(x.amount_paisa),
            ])
        }
    }
    let labels = match key {
        "income-expense" => {
            for ((account, fund), (i, e)) in groups {
                rows.push(vec![account, fund, pkr(i), pkr(e), pkr(i - e)])
            }
            "Account|Fund|Income|Expense|Net"
        }
        "categories" => {
            for ((category, fund), (_, e)) in groups {
                rows.push(vec![category, fund, pkr(e)])
            }
            "Category|Fund|Expense"
        }
        _ => "Date|Voucher|Account|Fund|Type|Category|Payee|PKR",
    };
    let mut r = table(
        format!(
            "{}, {}, PKR",
            if key == "utilization" {
                "Zakat utilization"
            } else {
                key
            },
            f.period()?
        ),
        labels,
        rows,
    );
    r.totals_paisa.insert("Expense".into(), expense);
    if matches!(key, "ledger" | "income-expense") {
        r.totals_paisa.insert("Income".into(), income);
        r.totals_paisa.insert("Net".into(), income - expense);
    }
    Ok(r)
}

#[test]
fn spreadsheet_export_quotes_fields_and_guards_formulas() {
    let report = Report {
        title: "Synthetic".into(),
        columns: vec!["Name".into(), "Value".into()],
        rows: vec![vec!["A, \"B\"".into(), " =1+1".into()]],
        totals_paisa: Default::default(),
    };
    let negative = Report {
        rows: vec![vec!["-1,234.00".into(), "-1+1".into()]],
        ..report.clone()
    };
    assert!(csv(&negative).contains("\"-1,234.00\",\"'-1+1\""));
    assert_eq!(
        csv(&report),
        "\u{feff}\"Name\",\"Value\"\r\n\"A, \"\"B\"\"\",\"' =1+1\"\r\n"
    );
}

#[test]
fn report_amounts_keep_every_paisa_and_sign() {
    for (n, text) in [
        (0, "0.00"),
        (-1, "-0.01"),
        (5, "0.05"),
        (99, "0.99"),
        (100, "1.00"),
        (-100_000, "-1,000.00"),
        (1_000_000_000_000, "10,000,000,000.00"),
        (9_007_199_254_740_991, "90,071,992,547,409.91"),
        (i64::MIN, "-92,233,720,368,547,758.08"),
    ] {
        assert_eq!(pkr(n), text);
    }
}
