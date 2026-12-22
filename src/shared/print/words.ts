// Plain wording shared by the print templates and the screens that show the same facts.
import type { Support } from "../api/generated";
import { joinParts } from "../format/text";

/** "Zakat Eligible" to "Zakat eligible"; words with inner capitals (JazzCash, HIV) stay. */
export function sentence(label: string): string {
  return label
    .split(" ")
    .map((w, i) =>
      i === 0 || /\p{Lu}/u.test(w.slice(1)) ? w : w.toLowerCase(),
    )
    .join(" ");
}

/**
 * An address and its area without repeated names: "House 4, Kotli, Kotli, Kotli" reads
 * "House 4, Kotli". Parts compare without case and surrounding spaces.
 */
export function areaLabel(
  ...parts: ReadonlyArray<string | null | undefined>
): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const p of joinParts(parts).split(", ")) {
    const key = p.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push(p.trim());
  }
  return kept.join(", ");
}

/** "12345-1234567-1" for a 13-digit CNIC; anything else as written. */
export function formatCnic(n?: string | null): string {
  return n?.replace(/^(\d{5})(\d{7})(\d)$/, "$1-$2-$3") ?? "";
}

const SUPPORT: [keyof Support, string][] = [
  ["free_medicines", "free medicines"],
  ["free_lab_tests", "free lab tests"],
  ["blood_transfusion_support", "blood transfusion support"],
  ["financial_assistance", "financial assistance"],
];
/** "Free medicines, free lab tests and PKR 2,000 a month." from the current support row. */
export function supportSentence(s: Support | null | undefined): string {
  if (!s) return "";
  const parts = SUPPORT.filter(([k]) => s[k] === true).map(([, w]) => w);
  if (s.monthly_stipend_pkr)
    parts.push(
      "a monthly stipend of PKR " +
        s.monthly_stipend_pkr.toLocaleString("en-US"),
    );
  if (!parts.length) return "";
  const text =
    parts.length === 1
      ? parts[0]
      : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}

const REACTION: Record<string, string> = { mild: "Mild", severe: "Severe" };
/**
 * Reaction and notes of a recorded transfusion in one line. A note that already starts
 * with the severity ("Mild fever after, settled") reads "Mild reaction, fever after,
 * settled" instead of repeating the word.
 */
export function reactionLine(
  reaction: string | null | undefined,
  notes: string | null | undefined,
): string {
  const note = (notes ?? "").trim();
  if (reaction === "none") return joinParts(["No reaction", note]);
  const word = reaction ? (REACTION[reaction] ?? sentence(reaction)) : "";
  if (!word) return note;
  const lead = new RegExp("^" + word + "(\\s+reaction)?\\b[\\s,.:;-]*", "i");
  return joinParts([word + " reaction", note.replace(lead, "")]);
}
