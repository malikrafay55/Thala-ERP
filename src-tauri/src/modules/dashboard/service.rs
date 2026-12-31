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
            alerts::bare_rows(&mut tx, &a, &Filters::default())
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
/// `GET /dashboard/money`: only the month's money, for Reports (review loop 2 #9). The other parts
/// of [`overview`] are left null and not computed, so a failure there cannot hide the money.
pub async fn money(s: &App, h: &HeaderMap, f: Filters) -> Result<Overview> {
    let (mut tx, a) = auth::access(s, h, MODULE, false).await?;
    f.period()?;
    let can = |m| rbac::check(&a.grants, m, false).is_ok();
    let mut o = Overview::default();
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
    let mut r = repo::report(&mut tx, key, f).await?;
    r.title = report_print_title(key, f);
    Ok(r)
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
    let _slot = http::dialog_slot()?;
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
/// "Children_by_Area_2026-12-22.csv": the report's plain name and today's date, or the report's
/// month in words for monthly reports ("Income_and_Expense_December_2026.csv").
pub fn report_file_name(key: &str, _r: &Report, f: &Filters) -> Result<String> {
    let name = title_words(report_name(key));
    let when = if report_is_monthly(key) {
        text::month(&f.period()?)
    } else {
        reg::today().to_string()
    };
    Ok(export_name::file(&[&name, &when], "csv"))
}
/// Words of a report name with each main word capitalised for file names:
/// "Income and expense" -> "Income and Expense", "Children by area" -> "Children by Area".
pub fn title_words(name: &str) -> String {
    name.split(' ')
        .enumerate()
        .map(|(i, w)| {
            if i > 0 && matches!(w, "and" | "by" | "of" | "in" | "for") {
                return w.to_string();
            }
            let mut c = w.chars();
            c.next()
                .map(|f| f.to_uppercase().chain(c).collect())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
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
        title: String::new(),
        facts: vec![],
        signatures: vec![],
        file_parts: vec![],
    }
}
/// Owner decision D10: default until confirmed. Footnote on salary slips and payroll sheets, which
/// print names and codes from today's staff records rather than a copy kept at approval.
pub const PAYROLL_NOTE: &str = "Names and staff codes are as they are in staff records today.";
/// Label and value pairs of a printed document; empty values are left out.
fn facts<const N: usize>(pairs: [(&str, String); N]) -> Vec<PrintFact> {
    pairs
        .into_iter()
        .filter(|(_, v)| !v.trim().is_empty())
        .map(|(k, v)| PrintFact::new(k, v.trim()))
        .collect()
}
fn names(kind: &str, fields: &[(&str, &str)]) -> Vec<String> {
    export_name::print_parts(kind, fields)
}
/// Plain name of a dashboard report, as screens, paper and file names read it.
fn report_name(key: &str) -> &str {
    match key {
        "area" => "Children by area",
        "blood-groups" => "Children by blood group",
        "deserving-families" => "Deserving families",
        "monthly-transfusions" => "Monthly transfusions",
        "monthly-checkups" => "Monthly checkups",
        "dispensed" => "Medicines dispensed",
        "stock" => "Medicine stock",
        "assistance" => "Financial assistance paid",
        "ledger" => "Cash book entries",
        "income-expense" => "Income and expense",
        "categories" => "Spending by kind",
        "utilization" => "Zakat use",
        other => other,
    }
}
/// Reports that cover one month; the rest are a snapshot of today.
fn report_is_monthly(key: &str) -> bool {
    !matches!(
        key,
        "area" | "blood-groups" | "deserving-families" | "stock"
    )
}
/// Readable title of a dashboard report ("Monthly transfusions, December 2026").
pub fn report_print_title(key: &str, f: &Filters) -> String {
    let name = report_name(key);
    match f.period() {
        Ok(month) if report_is_monthly(key) => format!("{name}, {}", text::month(&month)),
        _ => name.into(),
    }
}
pub async fn output(s: &App, h: &HeaderMap, template: &str, r: OutputRequest) -> Result<PrintData> {
    if !matches!(r.format.as_str(), "a4" | "text") {
        return Err(INVALID);
    }
    let mut f = r.filters.unwrap_or_default();
    match template {
        "receipt" => {
            let x = giving::donation(s, h, r.id.as_deref().ok_or(INVALID)?).await?;
            // An archived donor still prints on the receipt by name, without contact details.
            let donor = giving::donor(s, h, &x.donor_id).await.ok();
            let words = text::amount_words(x.amount_paisa);
            let title = format!(
                "{}Donation receipt {}",
                if x.voided { "Cancelled: " } else { "" },
                x.receipt_no
            );
            let message = format!(
                "{}\n{title}\nReceived {}, {} fund, {}\nPKR {}\n{words}",
                crate::modules::administration::service::branding(s).await?.organization,
                text::date(&x.received_on),
                text::label(&x.fund),
                text::label(&x.method),
                pkr(x.amount_paisa)
            );
            let place = donor
                .as_ref()
                .map(|d| {
                    text::join_parts([
                        d.city.as_deref().unwrap_or_default(),
                        d.country.as_deref().unwrap_or_default(),
                    ])
                })
                .unwrap_or_default();
            let mut out = printed(vec![], (r.format == "text").then_some(message));
            out.title = if x.voided {
                "Donation receipt, cancelled".into()
            } else {
                "Donation receipt".into()
            };
            out.facts = facts([
                ("Receipt number", x.receipt_no.clone()),
                ("Date received", text::date(&x.received_on)),
                ("Received from", x.donor.clone()),
                (
                    "Phone",
                    donor
                        .as_ref()
                        .and_then(|d| d.phone.as_deref()).map(text::phone)
                        .unwrap_or_default(),
                ),
                (
                    "Email",
                    donor
                        .as_ref()
                        .and_then(|d| d.email.clone())
                        .unwrap_or_default(),
                ),
                ("City", place),
                ("Paid by", text::label(&x.method)),
                ("Fund", text::label(&x.fund)),
                ("Reference", x.reference.clone().unwrap_or_default()),
                ("Amount", format!("PKR {}", pkr(x.amount_paisa))),
                ("Amount in words", words.clone()),
            ]);
            if x.voided {
                out.notes
                    .push("This receipt was cancelled and no longer counts as a donation.".into());
            }
            out.signatures = vec![
                "Received by".into(),
                "Authorised signature and stamp".into(),
            ];
            out.file_parts = names(
                "receipt",
                &[
                    ("donor", &x.donor),
                    ("receipt_no", &x.receipt_no),
                    ("date", &x.received_on),
                ],
            );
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
            let party = match x.kind.as_str() {
                "expense" => "Paid to",
                "income" | "noncash" => "Received from",
                _ => "Details",
            };
            let cancelled = x.void_reason.is_some();
            let number = x.voucher_no.trim().to_string();
            let mut out = printed(vec![], None);
            out.title = if cancelled {
                format!("{kind}, cancelled")
            } else {
                kind.into()
            };
            out.facts = facts([
                ("Voucher number", number.clone()),
                ("Date", text::date(&x.posted_on)),
                (party, x.payee.clone().unwrap_or_default()),
                ("Kind of spending", x.category.clone().unwrap_or_default()),
                (
                    "Account",
                    x.account.clone().unwrap_or_else(|| "In kind".into()),
                ),
                ("Fund", text::label(&x.fund)),
                ("Amount", format!("PKR {}", pkr(x.amount_paisa))),
                ("Amount in words", text::amount_words(x.amount_paisa)),
                (
                    "Notes",
                    x.notes.clone().unwrap_or_default().trim().to_string(),
                ),
            ]);
            if let Some(reason) = &x.void_reason {
                out.notes.push(format!("Cancelled: {}", reason.trim()));
            }
            out.signatures = match x.kind.as_str() {
                "expense" => vec![
                    "Prepared by".into(),
                    "Approved by".into(),
                    "Received by".into(),
                ],
                _ => vec!["Prepared by".into(), "Approved by".into()],
            };
            out.file_parts = names(
                "voucher",
                &[
                    ("kind", kind),
                    ("voucher_no", &number),
                    ("date", &x.posted_on),
                ],
            );
            Ok(out)
        }
        "statement" if r.format == "a4" => {
            let id = r.id.as_deref().ok_or(INVALID)?;
            let donor = giving::donor(s, h, id).await.ok();
            let x = giving::statement(s, h, id, f).await?;
            let mut report = table(
                format!("Donations received in {}", x.year),
                "Received|Receipt|Paid by|Fund|PKR|Status",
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
            let mut total = 0;
            let mut by_fund = vec![];
            for (k, v) in &x.totals_by_fund {
                total = ledger::add_paisa(total, *v)?;
                by_fund.push(format!("{} PKR {}", text::label(k), pkr(*v)));
            }
            // A12.17: two lines, no separator.
            report.totals_paisa.insert("Total donations".into(), total);
            report
                .totals_paisa
                .insert("In kind".into(), ledger::add_paisa(0, x.in_kind_paisa)?);
            let year = x.year.to_string();
            let mut out = printed(vec![report], None);
            out.title = format!("Annual donation statement {}", x.year);
            out.facts = facts([
                ("Donor", x.donor.clone()),
                (
                    "Phone",
                    donor
                        .as_ref()
                        .and_then(|d| d.phone.as_deref()).map(text::phone)
                        .unwrap_or_default(),
                ),
                (
                    "Email",
                    donor
                        .as_ref()
                        .and_then(|d| d.email.clone())
                        .unwrap_or_default(),
                ),
                (
                    "City",
                    donor
                        .as_ref()
                        .map(|d| {
                            text::join_parts([
                                d.city.as_deref().unwrap_or_default(),
                                d.country.as_deref().unwrap_or_default(),
                            ])
                        })
                        .unwrap_or_default(),
                ),
                ("Year", year.clone()),
            ]);
            if !by_fund.is_empty() {
                out.notes.push(format!("By fund: {}.", by_fund.join(", ")));
            }
            out.notes
                .push("Cancelled receipts are listed but not counted in the totals.".into());
            out.signatures = vec!["Authorised signature and stamp".into()];
            out.file_parts = names("annual_statement", &[("donor", &x.donor), ("year", &year)]);
            Ok(out)
        }
        "payroll-sheet" | "salary-slip" if r.format == "a4" => {
            let slip = template == "salary-slip";
            let (run, items) = payroll::sheet(s, h, r.id.as_deref().ok_or(INVALID)?, slip).await?;
            let member = if slip {
                Some(payroll::member(s, h, &items.first().ok_or(MISSING)?.staff_id).await?)
            } else {
                None
            };
            let account = {
                let mut tx = s.db.begin().await?;
                repo::account_name(&mut tx, &run.account_id).await?
            };
            let state = if run.voided {
                "posting cancelled"
            } else if run.status == "approved" {
                "approved"
            } else {
                "draft"
            };
            let month = text::month(&run.month);
            let total = items
                .iter()
                .try_fold(0, |sum, x| ledger::add_paisa(sum, x.net_paisa))?;
            let mut out = printed(vec![], None);
            if let Some(m) = member {
                let i = items.first().ok_or(MISSING)?;
                let c = m.cnic.clone();
                let cnic = if c.len() == 13 && c.is_ascii() {
                    format!("{}-{}-{}", &c[..5], &c[5..12], &c[12..])
                } else {
                    c
                };
                let earned = ledger::add_paisa(i.base_paisa, i.allowance_paisa)?;
                let deducted = ledger::add_paisa(i.deduction_paisa, i.advance_paisa)?;
                let blank = String::new;
                let mut report = table(
                    format!("Salary slip, {month}, {state}"),
                    "Item|Earnings|Deductions",
                    vec![
                        vec!["Basic salary".into(), pkr(i.base_paisa), blank()],
                        vec!["Allowance".into(), pkr(i.allowance_paisa), blank()],
                        vec!["Deduction".into(), blank(), pkr(i.deduction_paisa)],
                        vec!["Advance recovered".into(), blank(), pkr(i.advance_paisa)],
                        vec!["Total".into(), pkr(earned), pkr(deducted)],
                    ],
                );
                report.totals_paisa.insert("Net pay".into(), total);
                let mut attendance = vec![];
                if i.absent_days > 0 {
                    attendance.push(text::plural(i.absent_days, "day absent", "days absent"));
                }
                if i.half_days > 0 {
                    attendance.push(text::plural(i.half_days, "half day", "half days"));
                }
                out.title = format!("Salary slip, {month}");
                out.facts = facts([
                    ("Name", i.name.clone()),
                    ("Staff code", i.staff_code.clone()),
                    ("Designation", m.designation.clone()),
                    ("CNIC", cnic),
                    ("Month", month.clone()),
                    ("Status", text::label(state)),
                    ("Paid from", account.clone()),
                    ("Attendance", attendance.join(", ")),
                ]);
                out.notes
                    .push(format!("Net pay in words: {}", text::amount_words(total)));
                out.signatures = vec!["Employee signature".into(), "Authorised signature".into()];
                out.file_parts = names(
                    "salary_slip",
                    &[
                        ("name", &i.name),
                        ("staff_code", &i.staff_code),
                        ("month", &run.month),
                    ],
                );
                out.sections.push(report);
            } else {
                let mut sums = [0i64; 5];
                let mut rows = vec![];
                // Staff in code order (STF-0001, STF-0002, ...) so a long sheet is easy to check.
                let mut ordered: Vec<_> = items.iter().collect();
                ordered.sort_by(|a, b| a.staff_code.cmp(&b.staff_code));
                for i in ordered {
                    for (t, v) in sums.iter_mut().zip([
                        i.base_paisa,
                        i.allowance_paisa,
                        i.deduction_paisa,
                        i.advance_paisa,
                        i.net_paisa,
                    ]) {
                        *t = ledger::add_paisa(*t, v)?;
                    }
                    rows.push(vec![
                        i.staff_code.clone(),
                        i.name.clone(),
                        pkr(i.base_paisa),
                        pkr(i.allowance_paisa),
                        pkr(i.deduction_paisa),
                        pkr(i.advance_paisa),
                        pkr(i.net_paisa),
                    ]);
                }
                let mut sum = vec!["Total".to_string(), String::new()];
                sum.extend(sums.iter().map(|v| pkr(*v)));
                rows.push(sum);
                let mut report = table(
                    format!("Payroll sheet, {month}, {state}"),
                    "Staff|Name|Base|Allowance|Deduction|Advance|Net",
                    rows,
                );
                report.totals_paisa.insert("Net pay".into(), total);
                out.title = format!("Payroll sheet, {month}");
                out.facts = facts([
                    ("Month", month.clone()),
                    ("Status", text::label(state)),
                    ("Paid from", account),
                    ("Staff paid", items.len().to_string()),
                ]);
                out.signatures = vec!["Prepared by".into(), "Approved by".into()];
                out.file_parts = names("payroll_sheet", &[("month", &run.month)]);
                out.sections.push(report);
            }
            out.notes.push(PAYROLL_NOTE.into());
            Ok(out)
        }

        "weekly" => {
            f.window = Some("7".into());
            f.bucket = None;
            f.arrangement_status = None;
            let rows = board::board(s, h, f).await?;
            let today = reg::today();
            let until = today + chrono::Duration::days(7);
            let mut text = format!(
                "Weekly blood requirement: {} through {} (including overdue)\n",
                text::date(&today.to_string()), text::date(&until.to_string())
            );
            let mut lines = vec![];
            let mut total = [0u64; 5];
            for x in rows {
                text.push_str(&format!(
                    "{}: {} not yet arranged, {} ready donors\n",
                    text::group(&x.group),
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
            let mut out = printed(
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
            );
            out.title = "Weekly blood requirement".into();
            out.facts = facts([(
                "Period",
                format!(
                    "{} to {}, overdue children included",
                    text::date(&today.to_string()),
                    text::date(&until.to_string())
                ),
            )]);
            out.notes.push(
                "Bags needed counts every open booking in the period. Not yet arranged leaves out bags a donor is already arranged for.".into(),
            );
            out.file_parts = names("weekly_blood_sheet", &[("date", &today.to_string())]);
            Ok(out)
        }
        "donor-request" if r.format == "text" => {
            let (mut tx, a) = auth::access(s, h, "demand", false).await?;
            rbac::check(&a.grants, "blood_donors", false)?;
            let d = donors::donor(&mut tx, r.id.as_deref().ok_or(INVALID)?).await?;
            if !d.ready || d.reserved.is_some() {
                return Err(CONFLICT);
            }
            Ok(printed(vec![],Some(format!("Our support team is coordinating a {} blood request. Please reply if available to speak with our coordinator.",text::group(&d.blood_group)))))
        }
        "reminder" if r.format == "text" => {
            let x = alerts::list(s, h, f)
                .await?
                .into_iter()
                .find(|x| x.patient_id.is_some() && Some(&x.source.id) == r.id.as_ref())
                .ok_or(MISSING)?;
            Ok(printed(vec![],Some(format!("A reminder from the support team about your appointment dated {}. Please contact us to confirm or reschedule.",x.due_on.unwrap_or_default()))))
        }
        "report" if r.format == "a4" => {
            let key = r.id.as_deref().ok_or(INVALID)?;
            let report = report(s, h, key, &f).await?;
            let title = report_print_title(key, &f);
            let when = match f.period() {
                Ok(m) if report_is_monthly(key) => text::month(&m),
                _ => reg::today().to_string(),
            };
            let mut out = printed(vec![report], None);
            // Same name as the report's CSV file, with .pdf: "Income_and_Expense_December_2026".
            out.file_parts = names(
                "report",
                &[("title", &title_words(report_name(key))), ("date", &when)],
            );
            out.title = title;
            Ok(out)
        }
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
    f.period()?;
    let mut r = table(report_print_title(key, f), labels, rows);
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

#[test]
fn report_names_capitalise_main_words_for_files() {
    assert_eq!(title_words("Income and expense"), "Income and Expense");
    assert_eq!(
        title_words("Children by blood group"),
        "Children by Blood Group"
    );
    assert_eq!(title_words("Zakat use"), "Zakat Use");
    for key in ["area", "stock", "ledger", "utilization", "income-expense"] {
        assert_ne!(report_name(key), key, "{key} has a plain name");
    }
}
