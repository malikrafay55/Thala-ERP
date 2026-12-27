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
