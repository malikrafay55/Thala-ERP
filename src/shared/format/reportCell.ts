import { formatDate, groupText, spaceUnits } from "./index";
import { assistanceTypes, fundTypes, tiers } from "../ui/vocab";
const ENTRY_KINDS: Record<string, string> = {
  income: "Money received",
  expense: "Money spent",
  transfer: "Move between accounts",
  noncash: "Donation in kind",
};
/** "Monthly Stipend" to "Monthly stipend": vocabulary labels in sentence case. */
const sentence = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const lookup = (list: [string, string][], v: string) => {
  const hit = list.find(([k]) => k === v);
  return hit ? sentence(hit[1]) : v;
};
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A report cell as staff read it: dates as "22 Dec 2026", codes as words. CSV keeps the raw value. */
export function reportCell(column: string, v: string) {
  if (ISO_DAY.test(v)) return formatDate(v);
  if (column === "Group") return groupText(v);
  if (column === "Strength") return spaceUnits(v);
  if (column === "Fund") return lookup(fundTypes, v);
  if (column === "Tier") return lookup(tiers, v);
  if (column === "Type") return ENTRY_KINDS[v] ?? lookup(assistanceTypes, v);
  return v;
}
