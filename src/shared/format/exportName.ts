// File names for exported CSV files and print titles: "Children_by_Area_2026-12-22".
// Mirror of src-tauri/src/core/export_name.rs; both are checked against
// tests/fixtures/export-names.json.

/** Longest file name stem, in characters, before the extension. */
export const STEM_MAX = 120;
const RESERVED = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 9 }, (_, i) => "COM" + (i + 1)),
  ...Array.from({ length: 9 }, (_, i) => "LPT" + (i + 1)),
]);
const ILLEGAL = new Set('<>:"/\\|?*');

function clean(part: string): string {
  let out = "";
  for (const c of part) {
    if (/\s/u.test(c) || c === "_") {
      if (out && !out.endsWith("_")) out += "_";
    } else if (/\p{Cc}/u.test(c) || ILLEGAL.has(c)) {
      continue;
    } else out += c;
  }
  return out.replace(/^[_. ]+|[_. ]+$/gu, "");
}

/** Joins the parts with "_" into a safe file name stem (no extension). */
export function exportStem(parts: ReadonlyArray<string>): string {
  const joined = parts
    .map(clean)
    .filter((p) => p)
    .join("_");
  let s = Array.from(joined).slice(0, STEM_MAX).join("");
  s = s.replace(/[_. ]+$/u, "");
  if (!s) return "Export";
  if (RESERVED.has(s.split(".")[0].toUpperCase())) s += "_file";
  return s;
}

/** Safe file name with its extension: exportFile(["Children by Area", "2026-12-22"], "csv"). */
export function exportFile(parts: ReadonlyArray<string>, extension: string) {
  return exportStem(parts) + "." + extension;
}

const PRINT_KINDS: Record<string, ReadonlyArray<string>> = {
  complete_file: ["=name", "=reg_no", "Complete File", "=date"],
  donor_copy: ["=name", "=reg_no", "Complete File", "Donor Copy", "=date"],
  registration_slip: ["=name", "=reg_no", "Registration Slip", "=date"],
  transfusion_log: ["=name", "=reg_no", "Transfusion Log", "=date"],
  salary_slip: ["=name", "=staff_code", "Salary Slip", "=month"],
  payroll_sheet: ["Payroll Sheet", "=month"],
  receipt: ["=donor", "=receipt_no", "Donation Receipt", "=date"],
  annual_statement: ["=donor", "Annual Statement", "=year"],
  weekly_blood_sheet: ["Weekly Blood Sheet", "=date"],
  voucher: ["=kind", "=voucher_no", "=date"],
};

/**
 * Parts of the saved PDF name of a printed document ("Ayesha Bibi", "REG-2026-0001",
 * "Complete File", "2026-12-22"). Mirror of `print_parts` in core/export_name.rs; both are
 * checked against tests/fixtures/print-titles.json. Unknown kinds read as a report title.
 */
export function printParts(
  kind: string,
  fields: Readonly<Record<string, string | null | undefined>>,
): string[] {
  const shape = PRINT_KINDS[kind] ?? ["=title", "=date"];
  return shape
    .map((p) => (p.startsWith("=") ? (fields[p.slice(1)] ?? "") : p))
    .filter((p) => p.trim() !== "");
}

/**
 * The document title a print preview sets, which Windows offers as the "Save as PDF" file
 * name: from a kind and its fields, or from parts the server already built.
 */
export function printTitle(
  kind: string,
  fields?: Readonly<Record<string, string | null | undefined>>,
  parts?: ReadonlyArray<string>,
): string {
  return exportStem(parts ?? printParts(kind, fields ?? {}));
}
