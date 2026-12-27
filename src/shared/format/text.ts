// Plain-language text helpers shared by every screen. Mirrors src-tauri/src/core/text.rs.

/** "1 day", "2 days". `many` is the plural form. */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A transfusion quantity: "1 unit", "2 units", "1.5 units", "250 ml". ml is never converted. */
export function units(quantity: number, unit: string): string {
  const n = String(quantity);
  if (unit === "units" || unit === "unit")
    return `${n} ${quantity === 1 ? "unit" : "units"}`;
  return `${n} ${unit}`;
}

/**
 * Joins address or note parts with ", ", dropping empty parts and trailing
 * commas, so no line ever reads ", ,".
 */
export function joinParts(
  parts: ReadonlyArray<string | null | undefined>,
): string {
  return parts
    .map((p) =>
      (p ?? "")
        .trim()
        .replace(/[,;]+$/, "")
        .trim(),
    )
    .filter(Boolean)
    .join(", ");
}

/**
 * A Pakistani phone number written one way everywhere: "0312 4440107". Dashes and
 * spaces typed at entry are dropped; anything that is not an 11-digit 03 number
 * (a landline, a number from abroad) is shown as entered.
 */
export function phoneText(phone: string | null | undefined): string {
  const t = (phone ?? "").trim();
  const digits = t.replace(/[\s-]/g, "");
  return /^0\d{10}$/.test(digits)
    ? digits.slice(0, 4) + " " + digits.slice(4)
    : t;
}

/**
 * A place line ("Dadyal, Dadyal, Mirpur") with a part dropped when it repeats the
 * one before it, as when a village and its tehsil share a name: "Dadyal, Mirpur".
 */
export function placeName(place: string | null | undefined): string {
  const parts = joinParts((place ?? "").split(",")).split(", ");
  return parts
    .filter((p, i) => i === 0 || p.toLowerCase() !== parts[i - 1].toLowerCase())
    .join(", ");
}

/** A blood group with a real minus sign, as on Home: "B−", "AB+". Values stay "B-" in data and CSV. */
export function groupText(group: string | null | undefined): string {
  return (group ?? "").replace("-", "\u2212");
}

/**
 * A medicine strength or any text holding one, with a space before each unit:
 * "500mg" reads "500 mg" and "120mg/5ml" reads "120 mg/5 ml". Only a number followed
 * directly by a dose unit changes, so names and codes stay as entered.
 */
export function spaceUnits(text: string | null | undefined): string {
  return (text ?? "").replace(
    /(\d)(mg|mcg|µg|g|ml|mL|l|L|IU|iu|mmol|mEq|units?)(?![A-Za-z])/g,
    "$1 $2",
  );
}

const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** A lab unit as printed on a report: "10^9/L" reads "×10⁹/L". Stored units are unchanged. */
export function labUnit(unit: string | null | undefined): string {
  return (unit ?? "").replace(
    /(?:[x×*]\s*)?10\^(\d+)/g,
    (_, p: string) =>
      "×10" + Array.from(p, (d) => SUPERSCRIPT[Number(d)]).join(""),
  );
}

/** What a pledge donor owes on the due date: one month's amount, or the total over every open month
 * when more than one is open (review loop 2 #3). */
export function pledgeOwed(p: {
  amount_paisa: number;
  owed_paisa: number;
  months: number;
}): { paisa: number; months: number } {
  return p.months > 1
    ? { paisa: p.owed_paisa, months: p.months }
    : { paisa: p.amount_paisa, months: 1 };
}

/** Typing "-" in a blood group list: the clerk types "B-", the browser picks "B+" on the B, and the
 * minus then moves to "B−" (labels use a real minus sign, which the keyboard cannot type). Returns
 * the value to move to, or null when the list has no such option (review loop 2 #5). */
export function minusOption(current: string, values: string[]): string | null {
  if (!current.endsWith("+")) return null;
  const next = current.slice(0, -1) + "-";
  return values.includes(next) ? next : null;
}

/** Text for matching a search: lower case with every space removed, so "500mg" finds
 * "500 mg" and "120mg/5ml" finds "120 mg/5 ml" (review loop 2 #5). */
export function searchKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, "");
}
