import { decimalPkr, toPaisa } from "./money";
import { all, ApiError, request } from "./client";
import type { Profile, Report } from "./generated";
import { exportStem } from "../format/exportName";
import { isoToday } from "../format/date";

type Row = Record<string, unknown>;
type Ref = Record<string, string>;
type Spec = {
  module: string;
  path: string;
  label: string;
  fields: string[];
  refs: Ref;
  example: string[];
  media: boolean;
};
/** Dataset names in plain words, shown in the CSV desk and used in file names. */
const LABELS: Record<string, string> = {
  districts: "Districts",
  tehsils: "Tehsils",
  villages: "Villages",
  patients: "Patients",
  transfusions: "Transfusions",
  consultations: "Checkups",
  "lab-test-types": "Lab test types",
  "lab-metrics": "Lab test readings",
  "lab-orders": "Lab tests ordered",
  "lab-reports": "Lab reports",
  medicines: "Medicines",
  "stock-batches": "Medicine stock batches",
  issues: "Medicines given",
  aid: "Financial aid",
  "blood-donors": "Blood donors",
  "blood-donations": "Blood donations",
  "financial-donors": "Money donors",
  donations: "Money donations",
  accounts: "Payment accounts",
  "expense-categories": "Spending categories",
  transfers: "Money moved between accounts",
  vouchers: "Cash book entries",
  staff: "Staff",
  attendance: "Attendance",
  "payroll-runs": "Salary months",
};
/**
 * CSV file title from the dataset name and today's date, such as
 * "Medicine_stock_batches_template_2026-12-22". The server adds ".csv".
 */
export const csvTitle = (s: { path: string }, kind = "") =>
  exportStem([LABELS[s.path] ?? s.path, kind, isoToday()]);
const spec = (
  module: string,
  path: string,
  fields: string,
  example: string,
  refs: Ref = {},
  media = false,
): Spec => ({
  module,
  path,
  label: LABELS[path] ?? path,
  fields: fields.split(" "),
  example: example.split("|"),
  refs,
  media,
});
const patient = { patient_id: "patients" },
  lab = { test_type_id: "lab-test-types" },
  account = { account_id: "payment-accounts" };
const registration =
  "full_name dob gender blood_group b_form? village_id address phone secondary_phone? lifecycle_status status_date status_note? diagnosis diagnosed_on? diagnosis_center? previous_treatments? allergies? hep_b? hep_c? hiv? splenectomy? clinical_notes? extra_data?";
const family =
  "father_name father_cnic? father_alive! occupation? work_details? mother_name? mother_occupation? income_paisa# members# earners# affected_children# housing tier verification_notes?";
const support =
  "effective_on reason free_medicines! free_lab_tests! blood_transfusion_support! financial_assistance! monthly_stipend_pkr#? notes?";
export const datasets = [
  spec("locations", "districts", "name", "Example District"),
  spec(
    "locations",
    "tehsils",
    "district_id name",
    "Example District|Example Tehsil",
    { district_id: "districts" },
  ),
  spec(
    "locations",
    "villages",
    "tehsil_id name sub_area?",
    "Example District / Example Tehsil|Example Village|North",
    { tehsil_id: "tehsils" },
  ),
  spec(
    "registration",
    "patients",
    [registration, family, support].join(" "),
    "Example Child|2018-01-01|male|A+||Kotli / Kotli / Example|Example street|03000000000||active|2025-01-01||Example||||None|||||||Example Parent||true|||||0|4|1|1|rented|partial||2025-01-01|Initial|false|false|false|false||",
    { village_id: "villages" },
    true,
  ),
  spec(
    "transfusions",
    "transfusions",
    "patient_id due_on? performed_on? facility? pre_hb#? transfused_group? quantity#? unit? reaction? reaction_notes? mismatch_reason? next_due_on? actual_donor_id?",
    "REG-2025-0001|2025-02-01",
    { ...patient, actual_donor_id: "blood-donors" },
    true,
  ),
  spec(
    "consultations",
    "consultations",
    "patient_id scheduled_on status doctor facility purpose completed_on? weight_kg#? height_cm#? instructions? treatment? follow_up_on?",
    "REG-2025-0001|2025-02-01|scheduled|Example doctor|Example centre|Review",
    patient,
    true,
  ),
  spec("labs", "lab-test-types", "name", "Example panel"),
  spec(
    "labs",
    "lab-metrics",
    "test_type_id name unit",
    "Example panel|Example metric|mg/dL",
    lab,
  ),
  spec(
    "labs",
    "lab-orders",
    "patient_id test_type_id due_on",
    "REG-2025-0001|CBC|2025-02-01",
    { ...patient, ...lab },
  ),
  spec(
    "labs",
    "lab-reports",
    "patient_id test_type_id test_date lab_name attachment notes? readings? extra_data?",
    "REG-2025-0001|CBC|2025-02-01|Example lab|example.pdf||" +
      JSON.stringify([{ metric: "Hb (g/dL)", value: 9 }]),
    { ...patient, ...lab },
    true,
  ),
  spec(
    "medicines",
    "medicines",
    "name strength unit low_threshold#",
    "Example|100mg|tablets|10",
  ),
  spec(
    "medicines",
    "stock-batches",
    "medicine_id batch_no expires_on received_on source received#",
    "Example / 100mg / tablets|EX1|2028-01-01|2025-01-01|purchased|100",
    { medicine_id: "medicines" },
  ),
  spec(
    "medicines",
    "issues",
    "patient_id batch_id issued_on dosage quantity# duration_days# funding zakat_reason?",
    "REG-2025-0001|Example / 100mg / tablets / EX1|2025-02-01|Example|10|10|general",
    { ...patient, batch_id: "stock-batches" },
  ),
  spec(
    "aid",
    "aid",
    "patient_id paid_on kind amount_paisa# fund method account_id recipient notes? auto_post! zakat_reason?",
    "REG-2025-0001|2025-01-01|ration_other|10000|general|cash|Cash in Hand|Example||false",
    { ...patient, ...account },
    true,
  ),
  spec(
    "blood_donors",
    "blood-donors",
    "name blood_group phone village_id dob gender status reason?",
    "Example donor|A+|03000000000|Kotli / Kotli / Example|1990-01-01|male|eligible",
    { village_id: "villages" },
  ),
  spec(
    "blood_donors",
    "blood-donations",
    "donor_id donated_on facility? notes?",
    "Example donor / 03000000000|2025-01-01|Example centre",
    { donor_id: "blood-donors" },
  ),
  spec(
    "donations",
    "financial-donors",
    "name phone? email? city? country? kind pledge_paisa# pledge_start? pledge_end? district_id? tehsil_id? village_id?",
    "Example donor|03000000000||||one_time|0",
    { district_id: "districts", tehsil_id: "tehsils", village_id: "villages" },
  ),
  spec(
    "donations",
    "donations",
    "donor_id received_on amount_paisa# fund method account_id? reference? notes?",
    "Example donor / 03000000000|2025-01-01|10000|general|cash|Cash in Hand",
    { donor_id: "financial-donors", ...account },
  ),
  spec("accounting", "accounts", "name kind", "Example bank|bank"),
  spec(
    "accounting",
    "expense-categories",
    "name classification zakat_allowed!",
    "Example costs|administrative|false",
  ),
  spec(
    "accounting",
    "transfers",
    "transfer_date from_account_id to_account_id fund_type amount_pkr notes?",
    "2025-01-01|Cash in Hand|Example bank|general|10.00",
    { from_account_id: "accounts", to_account_id: "accounts" },
  ),
  spec(
    "accounting",
    "vouchers",
    "posted_on account_id fund amount_paisa# category_id payee notes?",
    "2025-01-01|Cash in Hand|general|10000|Rent|Example",
    { account_id: "accounts", category_id: "expense-categories" },
    true,
  ),
  spec(
    "hr",
    "staff",
    "name cnic phone address designation joined_on status base_paisa#",
    "Example staff|1234512345671|03000000000|Example|Assistant|2025-01-01|active|6000000",
    {},
    true,
  ),
  spec(
    "hr",
    "attendance",
    "staff_id work_date status",
    "STF-0001|2025-01-01|present",
    { staff_id: "staff" },
  ),
  spec(
    "hr",
    "payroll-runs",
    "month account_id",
    "2025-01|Cash in Hand",
    account,
  ),
];
const key = (field: string) => field.replace(/[?!#]/g, "");
const names: Ref = {
  from_account_id: "from_account",
  to_account_id: "to_account",
  patient_id: "registration_number",
  staff_id: "staff_code",
  test_type_id: "lab_category",
  actual_donor_id: "blood_donor",
  donor_id: "donor_name_phone",
  account_id: "account_name",
  category_id: "expense_category",
  village_id: "district_tehsil_village",
  tehsil_id: "district_tehsil",
  district_id: "district",
  medicine_id: "medicine_strength_unit",
  batch_id: "medicine_strength_unit_batch",
};
/** Amount fields are stored in paisa and written in rupees in every file. */
const isMoney = (k: string) => k.endsWith("_paisa");
const rupeesText = (paisa: number) => decimalPkr(paisa).replace(/\.00$/, "");
export const header = (s: Spec) => [
  "source_ref",
  ...s.fields.map((f) => names[key(f)] ?? key(f).replace(/_paisa$/, "_rupees")),
];
/**
 * Decodes an uploaded file as UTF-8. Excel's "CSV (Comma delimited)" and
 * "Unicode Text" saves use other encodings, which would turn Urdu into question
 * marks or garbled letters, so they are refused with the fix instead of being
 * guessed at. A UTF-8 byte order mark is kept for `preview`.
 */
export function decodeCsv(buffer: ArrayBuffer) {
  const head = new Uint8Array(buffer.slice(0, 2));
  if (
    (head[0] === 0xff && head[1] === 0xfe) ||
    (head[0] === 0xfe && head[1] === 0xff)
  )
    throw Error(
      "This file was saved as Unicode text. In the spreadsheet choose Save As, CSV UTF-8 (Comma delimited), then upload again. Nothing was imported.",
    );
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      buffer,
    );
  } catch {
    throw Error(
      "This file is not saved as UTF-8, so Urdu and other letters could be changed. In the spreadsheet choose Save As, CSV UTF-8 (Comma delimited), then upload again. Nothing was imported.",
    );
  }
}
/** Records with the spreadsheet line each one starts on (blank lines skipped). */
export function parseCsvRecords(text: string) {
  const rows: { cells: string[]; line: number }[] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false,
    line = 1,
    start = 1;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === undefined)
        throw Error("Unclosed quote in the record on line " + start);
      if (c === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        if (c === "\n" || (c === "\r" && text[i + 1] !== "\n")) line++;
        value += c;
      }
    } else if (c === undefined || c === "," || c === "\r" || c === "\n") {
      row.push(value.replace(/^'(?=\s*[=+@'\-]|[\t\r\n])/, ""));
      value = "";
      closed = false;
      if (c !== ",") {
        if (row.some((x) => x !== "")) rows.push({ cells: row, line: start });
        row = [];
        if (c === "\r" && text[i + 1] === "\n") i++;
        start = ++line;
      }
    } else if (closed)
      throw Error("Unexpected text after a closing quote on line " + line);
    else if (c === '"' && value === "") quoted = true;
    // A quote inside an unquoted cell is a literal character, as spreadsheets read it.
    else value += c;
  }
  return rows;
}
export function parseCsv(text: string) {
  return parseCsvRecords(text).map((r) => r.cells);
}
const str = (v: unknown) => String(v ?? "");
const join = (...parts: unknown[]) => parts.filter(Boolean).join(" / ");
function catalog(signal?: AbortSignal) {
  const loaded = new Map<string, Promise<Row[]>>();
  function load(path: string): Promise<Row[]> {
    if (path === "transfers" && !loaded.has(path))
      loaded.set(
        path,
        load("vouchers").then((rows) => {
          const incoming = new Map(
            rows
              .filter((x) => x.kind === "transfer_in")
              .map((x) => [x.voucher_no, x]),
          );
          return rows
            .filter((v) => v.kind === "transfer_out" && !v.void_reason)
            .map((v) => {
              const other = incoming.get(v.voucher_no);
              if (!other)
                throw Error("Transfer is missing its incoming entry.");
              return {
                id: v.id,
                transfer_date: v.posted_on,
                from_account_id: v.account_id,
                to_account_id: other.account_id,
                fund_type: v.fund,
                amount_pkr: decimalPkr(Number(v.amount_paisa)),
                notes: v.notes,
              };
            });
        }),
      );
    if (!loaded.has(path))
      loaded.set(
        path,
        path === "payment-accounts"
          ? request<Row[]>(
              "/" + path,
              "GET",
              undefined,
              undefined,
              undefined,
              signal,
            ).then((r) => r.data)
          : all<Row>("/" + path, signal),
      );
    return loaded.get(path)!;
  }
  async function label(path: string, r: Row): Promise<string> {
    switch (path) {
      case "patients":
        return str(r.reg_no);
      case "staff":
        return str(r.staff_code);
      case "blood-donors":
      case "financial-donors":
        return join(r.name, r.phone);
      case "medicines":
        return join(r.name, r.strength, r.unit);
      case "stock-batches":
        return join(await byId("medicines", r.medicine_id), r.batch_no);
      case "tehsils":
        return join(await byId("districts", r.district_id), r.name);
      case "villages":
        return join(await byId("tehsils", r.tehsil_id), r.name, r.sub_area);
      default:
        return str(r.name);
    }
  }
  const byPath = new Map<string, Map<unknown, Row>>();
  async function byId(path: string, id: unknown): Promise<string> {
    if (!byPath.has(path))
      byPath.set(path, new Map((await load(path)).map((row) => [row.id, row])));
    const found = byPath.get(path)!.get(id);
    if (!found) throw Error("Unavailable reference in " + path + ".");
    return label(path, found);
  }
  const indexes = new Map<string, Map<string, unknown>>();
  async function resolve(path: string, value: string) {
    if (!indexes.has(path)) {
      const index = new Map<string, unknown>();
      for (const r of await load(path)) {
        const k = (await label(path, r)).toLowerCase();
        index.set(k, index.has(k) ? null : r.id);
      }
      indexes.set(path, index);
    }
    const result = indexes.get(path)!.get(value.toLowerCase());
    if (!result) throw Error("Missing or ambiguous " + path + " reference");
    return result;
  }
  return { load, resolve, byId };
}
function metricName(m: Row) {
  return m.name + " (" + m.unit + ")";
}
function exportRef(r: Row) {
  return (
    "saved-" +
    str(
      r.staff_code ?? r.reg_no ?? r.receipt_no ?? r.voucher_no ?? r.id,
    ).replaceAll("-", "")
  );
}
/**
 * Saves a template or the current records of one dataset. Each patient profile
 * is read once per export through the normal per-patient route (the same
 * access checks as opening the profile), one request at a time; `signal` stops
 * the export before anything is written.
 */
export async function download(
  s: Spec,
  template: boolean,
  month: string,
  signal?: AbortSignal,
) {
  const db = catalog(signal),
    columns = header(s),
    profiles = new Map<string, Profile>(),
    rows: string[][] = [];
  async function profileOf(id: string) {
    let found = profiles.get(id);
    if (!found) {
      found = (
        await request<Profile>(
          "/patients/" + id,
          "GET",
          undefined,
          undefined,
          undefined,
          signal,
        )
      ).data;
      profiles.set(id, found);
    }
    return found;
  }
  if (template)
    rows.push([
      "EXAMPLE-REMOVE",
      ...s.fields.map((f, i) =>
        isMoney(key(f)) && s.example[i]
          ? rupeesText(Number(s.example[i]))
          : (s.example[i] ?? ""),
      ),
    ]);
  else {
    const records =
      s.path === "attendance"
        ? (
            await request<Row[]>(
              "/attendance?month=" + month,
              "GET",
              undefined,
              undefined,
              undefined,
              signal,
            )
          ).data
        : await db.load(s.path);
    for (const [index, original] of records.entries()) {
      let r = original;
      signal?.throwIfAborted();
      try {
        if (
          s.path === "vouchers" &&
          (r.kind !== "expense" || r.void_reason || r.payroll_id || r.aid_id)
        )
          continue;
        if (
          r.voided ||
          r.transfusion_id ||
          (s.path === "transfusions" && r.cancelled_at) ||
          (s.path === "consultations" &&
            !["scheduled", "completed"].includes(str(r.status))) ||
          (s.path === "payroll-runs" && r.status !== "draft")
        )
          continue;
        if (s.path === "patients") {
          const p = await profileOf(String(r.id));
          if (!p.family)
            throw Error("Registration export requires family access.");
          // History is newest first. With only future plans, keep the first
          // upcoming package and its effective date rather than activating it today.
          const nextDate = p.history.at(-1)?.effective_on;
          const plan = p.support ??
            p.history.find((entry) => entry.effective_on === nextDate) ?? {
              effective_on: p.patient.created_at.slice(0, 10),
              reason: "No support recorded",
              free_medicines: false,
              free_lab_tests: false,
              blood_transfusion_support: false,
              financial_assistance: false,
            };
          r = { ...p.patient, ...p.family, ...plan, id: r.id };
        }
        if (s.path === "lab-reports") {
          const profile = await profileOf(String(r.patient_id));
          const metrics = profile.metrics;
          r.attachment = (r.media_ids as string[])
            .map((id) => {
              const doc = profile.documents.find((d) => d.id === id);
              if (!doc) throw Error("A report file is unavailable.");
              // Older uploads kept no filename: name them so the column is never blank.
              return (
                doc.original_name ||
                "unnamed-" +
                  id.slice(0, 8) +
                  ({ "application/pdf": ".pdf", "image/png": ".png" }[
                    doc.mime
                  ] ?? ".jpg")
              );
            })
            .join("|");
          r.readings = JSON.stringify(
            (r.values as Row[]).map(({ metric_id, ...rest }) => {
              const metric = metrics.find((m) => m.id === metric_id);
              if (!metric) throw Error("Report includes a retired metric.");
              return { ...rest, metric: metricName(metric) };
            }),
          );
        }
        const cells = [exportRef(r)];
        for (const f of s.fields) {
          const k = key(f),
            v = r[k];
          cells.push(
            v != null && s.refs[k]
              ? await db.byId(s.refs[k], v)
              : v != null && isMoney(k)
                ? rupeesText(Number(v))
                : str(v),
          );
        }
        rows.push(cells);
      } catch (error) {
        if (signal?.aborted) throw error;
        // Names the record by position and reference only, never its contents.
        throw Error(
          "Export stopped at source row " +
            (index + 1) +
            " (" +
            exportRef(original) +
            "). No file was written. " +
            (error instanceof ApiError ||
            /^[A-Z][\w ,.'-]*\.$/.test((error as Error).message)
              ? (error as Error).message
              : "The record could not be read."),
        );
      }
    }
  }
  signal?.throwIfAborted();
  return (
    await request<string>("/csv/" + s.module, "POST", {
      title: csvTitle(s, template ? "template" : ""),
      columns,
      rows,
      totals_paisa: {},
    } satisfies Report)
  ).data;
}
export type Preview = {
  /** Spreadsheet line the record starts on. */
  line: number;
  files?: File[];
  cells: string[];
  body: Row;
  error?: string;
  warning?: string;
  saved?: boolean;
  /** Why a row needs no write, such as a reference imported earlier. */
  note?: string;
  token: string;
};
const select = (r: Row, keys: string) =>
  Object.fromEntries(keys.split(" ").map((f) => [key(f), r[key(f)]]));
async function tokenFor(path: string, source: string) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode("csv/" + path + "/" + source),
    ),
  );
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes.slice(0, 16), (v) => v.toString(16).padStart(2, "0"))
    .join("")
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}
export async function preview(
  s: Spec,
  text: string,
  month: string,
  files: File[] = [],
) {
  // A UTF-8 byte order mark proves the encoding; without it, question marks
  // in text can be letters lost by a non-UTF-8 save.
  const unmarked = text.charCodeAt(0) !== 0xfeff;
  const [first, ...rows] = parseCsvRecords(text);
  const expected = header(s);
  // Spreadsheets often append empty columns; they carry nothing.
  const trim = (cells: string[]) => {
    let end = cells.length;
    while (end > expected.length && cells[end - 1].trim() === "") end--;
    return cells.slice(0, end);
  };
  const columns = trim(first?.cells ?? []).map((c) => c.trim());
  // Files exported before amounts moved to rupees carry *_paisa headers with
  // paisa values; they still import, read as paisa.
  const legacy = new Set<number>();
  const wrong = expected.findIndex((name, i) => {
    if (columns[i] === name) return false;
    if (
      name.endsWith("_rupees") &&
      columns[i] === name.replace(/_rupees$/, "_paisa")
    ) {
      legacy.add(i);
      return false;
    }
    return true;
  });
  if (wrong >= 0 || columns.length !== expected.length)
    throw Error(
      wrong >= 0
        ? "Headers must match the selected template in order: column " +
            (wrong + 1) +
            " should be " +
            expected[wrong] +
            "."
        : "Headers must match the selected template: remove columns after " +
            expected[expected.length - 1] +
            ".",
    );
  if (!rows.length || rows.length > 1000)
    throw Error("Upload 1–1000 records at a time.");
  const db = catalog(),
    seen = new Set<string>(),
    result: Preview[] = [];
  const existing =
    s.path === "attendance"
      ? (await request<Row[]>("/attendance?month=" + month)).data
      : await db.load(s.path);
  for (const record of rows) {
    const cells = trim(record.cells);
    const source = cells[0].trim();
    const token = await tokenFor(s.path, source);
    const entry: Preview = { line: record.line, cells, body: {}, token };
    result.push(entry);
    try {
      if (cells.length !== columns.length)
        throw Error(
          "Wrong column count: " +
            cells.length +
            " of " +
            columns.length +
            ". Quote cells that contain commas.",
        );
      if (!source || source === "EXAMPLE-REMOVE" || source.length > 100)
        throw Error(
          "Give the row its own record number in the first column and remove the example row",
        );
      if (seen.has("ref:" + source))
        throw Error("This record number is used twice in this file");
      seen.add("ref:" + source);
      // A row saved earlier (same reference, or an exported record) is skipped,
      // so a stopped or failed import can be resumed with the same file.
      if (existing.some((r) => r.id === token || exportRef(r) === source)) {
        entry.saved = true;
        entry.note = "Already imported";
        continue;
      }
      let body: Row = {};
      for (const [i, f] of s.fields.entries()) {
        const k = key(f),
          identifier = /phone|cnic|b_form/.test(k),
          name = columns[i + 1];
        let v = cells[i + 1].trim();
        // A leading apostrophe is how spreadsheets mark text; it is not part of an ID.
        if (identifier) v = v.replace(/^'(?=[+\d])/, "");
        if (v && identifier && /[eE][+-]?\d+|\.\d+/.test(v))
          throw Error(
            "Identifier may have been converted by a spreadsheet. Reimport as text.",
          );
        if (
          v &&
          /phone/.test(k) &&
          /^[1-9]\d{9}$/.test(v) &&
          (s.path !== "financial-donors" ||
            /^(|pakistan)$/i.test(
              str(cells[header(s).indexOf("country")]).trim(),
            ))
        )
          throw Error(
            name +
              " looks like it lost its leading 0 in a spreadsheet. Format the column as text and enter the full number.",
          );
        if (v && /cnic|b_form/.test(k) && !/^\d{5}-?\d{7}-?\d$/.test(v))
          throw Error(
            name +
              " needs 13 digits. A spreadsheet may have dropped a leading digit; format the column as text.",
          );
        if (v && unmarked && !identifier && /\?{2,}|(^|\s)\?(\s|$)/.test(v))
          throw Error(
            name +
              " contains question marks where letters may have been lost. Save as CSV UTF-8 (Comma delimited) and upload again.",
          );
        if (!v) {
          if (!f.endsWith("?")) throw Error("Missing " + name);
          body[k] = null;
          continue;
        }
        if (
          k.endsWith("_on") ||
          k.endsWith("_date") ||
          ["dob", "pledge_start", "pledge_end"].includes(k)
        ) {
          if (
            !/^\d{4}-\d\d-\d\d$/.test(v) ||
            !Number.isFinite(Date.parse(v)) ||
            new Date(v).toISOString().slice(0, 10) !== v
          )
            throw Error("Invalid date in " + name);
        }
        if (isMoney(k) && legacy.has(i + 1)) {
          if (!/^\d+(\.0+)?$/.test(v) || !Number.isSafeInteger(Number(v)))
            throw Error(
              "Invalid amount in " +
                columns[i + 1] +
                ". This older file gives whole paisa, such as 250000.",
            );
          body[k] = Number(v);
          // Shown and re-exported under the rupees header.
          cells[i + 1] = rupeesText(Number(v));
        } else if (isMoney(k)) {
          // Clerks write rupees ("2500" or "2500.50"); the server keeps paisa.
          let paisa: number;
          try {
            paisa = toPaisa(v);
          } catch {
            throw Error(
              "Invalid amount in " +
                name +
                ". Write rupees, such as 2500 or 2500.50.",
            );
          }
          body[k] = paisa;
        } else if (f.includes("#")) {
          if (
            !/^\d+(\.\d+)?$/.test(v) ||
            Number(v) > Number.MAX_SAFE_INTEGER ||
            (k.endsWith("_paisa") && !Number.isSafeInteger(Number(v)))
          )
            throw Error("Invalid number in " + name);
          body[k] = Number(v);
        } else if (f.includes("!")) {
          if (!/^(true|false)$/i.test(v))
            throw Error(name + " must be true or false");
          body[k] = v.toLowerCase() === "true";
        } else body[k] = s.refs[k] ? await db.resolve(s.refs[k], v) : v;
      }
      if (s.path === "patients")
        body = {
          patient: select(body, registration),
          family: select(body, family),
          support: select(body, support),
          confirm_duplicate: false,
        };
      if (s.path === "lab-reports") {
        const names = str(body.attachment).split("|");
        if (names.length > 10 || new Set(names).size !== names.length)
          throw Error("Choose up to ten distinct report files");
        entry.files = names.map((name) => {
          const matches = files.filter((f) => f.name === name);
          if (
            matches.length !== 1 ||
            matches[0].size > 16 * 1024 * 1024 ||
            !["application/pdf", "image/png", "image/jpeg"].includes(
              matches[0].type,
            )
          )
            throw Error(
              "Select a matching PDF, PNG or JPEG under 16 MB for each attachment",
            );
          return matches[0];
        });
        delete body.attachment;
        const metrics = (await db.load("lab-metrics")).filter(
          (m) => m.test_type_id === body.test_type_id,
        );
        const readings: unknown = JSON.parse(str(body.readings) || "[]");
        if (!Array.isArray(readings)) throw Error("Readings must be a list");
        body.values = readings.map((v) => {
          const m = metrics.find((m) => metricName(m) === v.metric);
          if (!m || !Number.isFinite(v.value))
            throw Error("Check metric name, unit and numeric value");
          return {
            metric_id: m.id,
            value: v.value,
            reference_low: v.reference_low ?? null,
            reference_high: v.reference_high ?? null,
            reference_source: v.reference_source ?? null,
          };
        });
        delete body.readings;
        body.order_id = null;
      }
      if (s.media) body.media_ids = [];
      if (s.path === "staff") body.cnic = str(body.cnic).replaceAll("-", "");
      if (
        s.path === "transfers" &&
        (!/^\d+(\.\d{1,2})?$/.test(str(body.amount_pkr)) ||
          Number(body.amount_pkr) <= 0 ||
          body.from_account_id === body.to_account_id)
      )
        throw Error("Check transfer accounts and PKR amount");
      if (
        s.path === "consultations" &&
        (body.status === "completed"
          ? !body.completed_on ||
            (body.follow_up_on &&
              str(body.follow_up_on) <= str(body.completed_on))
          : body.status !== "scheduled" || body.completed_on)
      )
        throw Error("Check status, seen date and follow-up");
      if (s.path === "transfusions" && !body.performed_on && !body.due_on)
        throw Error("Provide a due or performed date");
      if (
        s.path === "stock-batches" &&
        str(body.expires_on) < str(body.received_on)
      )
        throw Error("Expiry precedes receipt");
      if (body.amount_paisa != null && Number(body.amount_paisa) <= 0)
        throw Error("Amount must be positive");
      if (
        s.path === "payroll-runs" &&
        !/^\d{4}-(0[1-9]|1[012])$/.test(str(body.month))
      )
        throw Error("Use YYYY-MM for payroll");
      if (
        s.path === "attendance" &&
        ![
          "present",
          "absent",
          "paid_leave",
          "half_day",
          "public_holiday",
          "weekly_off",
        ].includes(str(body.status))
      )
        throw Error("Invalid attendance status");
      if (s.path === "attendance") {
        if (!str(body.work_date).startsWith(month + "-"))
          throw Error("Choose the matching attendance month");
        const k = "attendance:" + body.staff_id + ":" + body.work_date;
        if (
          seen.has(k) ||
          existing.some(
            (x) =>
              x.staff_id === body.staff_id && x.work_date === body.work_date,
          )
        )
          throw Error("Staff day already marked");
        seen.add(k);
      }
      if (
        s.path === "lab-reports" &&
        (!body.values ||
          existing.some(
            (x) =>
              x.patient_id === body.patient_id &&
              x.test_type_id === body.test_type_id &&
              x.test_date === body.test_date &&
              x.lab_name === body.lab_name,
          ))
      )
        throw Error("Possible duplicate report. Review the patient file.");
      if (s.path === "staff" && existing.some((x) => x.cnic === body.cnic))
        throw Error("Staff CNIC already registered");
      const signature = "data:" + JSON.stringify(body);
      if (seen.has(signature)) throw Error("Repeated record in this file");
      seen.add(signature);
      const warnings = [];
      if (
        (s.path === "aid" && body.fund === "zakat") ||
        (s.path === "issues" && body.funding === "zakat")
      )
        warnings.push(
          body.zakat_reason
            ? "Zakat reason given; it is kept in the audit log."
            : "Check household Zakat eligibility. A family that is not Zakat eligible needs a zakat_reason.",
        );
      if (s.path === "aid" && body.auto_post === false)
        warnings.push("No voucher will be created.");
      if (warnings.length) entry.warning = warnings.join(" ");
      entry.body = body;
    } catch (e) {
      entry.error =
        e instanceof SyntaxError
          ? "Invalid readings JSON"
          : (e as Error).message;
    }
  }
  return result;
}
export async function exportPending(s: Spec, rows: Preview[]) {
  const pending = rows.filter((r) => !r.saved);
  if (
    !pending.length ||
    pending.some((row) => row.cells.length !== header(s).length)
  )
    throw Error("Check the column count in the original file.");
  return (
    await request<string>("/csv/" + s.module, "POST", {
      title: csvTitle(s, "unsaved rows"),
      columns: header(s),
      rows: pending.map((r) => r.cells),
      totals_paisa: {},
    } satisfies Report)
  ).data;
}
export async function submit(
  s: Spec,
  rows: Preview[],
  month: string,
  progress?: (n: number) => void,
  signal?: AbortSignal,
) {
  const pending = rows.filter((r) => !r.saved && !r.error);
  if (s.path === "attendance") {
    await request("/attendance", "PUT", {
      month,
      entries: pending.map((r) => r.body),
    });
    return rows.map((r) => ({ ...r, saved: true }));
  }
  let count = rows.length - pending.length;
  for (const row of pending) {
    if (signal?.aborted) break;
    try {
      for (const file of row.files ?? []) {
        const data = new FormData();
        data.set("owner_kind", "report");
        data.set("purpose", "lab_report");
        data.set("file", file, file.name);
        const media = await request<{ id: string }>("/media", "POST", data);
        (row.body.media_ids as string[]).push(media.data.id);
      }
      await request(
        s.path === "transfers" ? "/accounting/transfers" : "/" + s.path,
        "POST",
        row.body,
        undefined,
        row.token,
      );
      row.saved = true;
      progress?.(++count);
    } catch (e) {
      row.error = (e as Error).message;
      break;
    }
  }
  return [...rows];
}
