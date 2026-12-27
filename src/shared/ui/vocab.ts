// Fixed vocabularies for every prefilled dropdown. Stored values match the server contract;
// labels are what staff read.
export type Choice = [value: string, label: string];

export const bloodGroups: Choice[] = [
  "A+",
  "A-",
  "B+",
  "B-",
  "O+",
  "O-",
  "AB+",
  "AB-",
].map((g) => [g, g.replace("-", "\u2212")]);
export const genders: Choice[] = [
  ["male", "Male"],
  ["female", "Female"],
  ["other", "Other"],
];
export const lifecycles: Choice[] = [
  ["active", "Active"],
  ["transferred", "Transferred / Moved"],
  ["completed_bmt", "Treatment Completed (BMT)"],
  ["deceased", "Deceased"],
];
export const fatherStatus: Choice[] = [
  ["alive", "Alive"],
  ["deceased", "Deceased"],
];
export const housing: Choice[] = [
  ["owned", "Owned"],
  ["rented", "Rented"],
  ["shared", "Shared / Family"],
];
export const tiers: Choice[] = [
  ["zakat_eligible", "Zakat Eligible"],
  ["partial", "Needs Partial Support"],
  ["self_sustaining", "Self-Sustaining"],
];
export const splenectomy: Choice[] = [
  ["no", "No"],
  ["yes", "Yes"],
  ["unknown", "Unknown"],
];
export const screening: Choice[] = [
  ["unknown", "Unknown"],
  ["negative", "Negative"],
  ["positive", "Positive"],
];
export const diagnoses = [
  "Beta Thalassemia Major",
  "Beta Thalassemia Intermedia",
  "Hemophilia",
  "Aplastic Anemia",
  "Other",
];
export const donorStatus: Choice[] = [
  ["eligible", "Eligible"],
  ["temporarily_deferred", "Temporarily Deferred"],
  ["permanently_deferred", "Permanently Deferred"],
];
export const reactions: Choice[] = [
  ["none", "None"],
  ["mild", "Mild"],
  ["severe", "Severe"],
];
export const checkupStatus: Choice[] = [
  ["scheduled", "Scheduled"],
  ["completed", "Completed"],
  ["missed", "Missed"],
  ["rescheduled", "Rescheduled"],
];
export const assistanceTypes: Choice[] = [
  ["stipend", "Monthly Stipend"],
  ["travel", "Travel"],
  ["reimbursement", "Reimbursement"],
  ["emergency", "Emergency"],
  ["ration_other", "Ration / Other"],
];
export const paymentMethods: Choice[] = [
  ["cash", "Cash"],
  ["bank_transfer", "Bank Transfer"],
  ["jazzcash", "JazzCash"],
  ["easypaisa", "Easypaisa"],
  ["cheque", "Cheque"],
  ["in_kind", "In Kind"],
];
export const donorTypes: Choice[] = [
  ["one_time", "One-Time"],
  ["monthly", "Monthly Regular"],
  ["institutional", "Institutional"],
];
export const fundTypes: Choice[] = [
  ["zakat", "Zakat"],
  ["sadaqah", "Sadaqah"],
  ["general", "General"],
];
export const staffStatus: Choice[] = [
  ["active", "Active"],
  ["on_leave", "On Leave"],
  ["resigned", "Resigned"],
];
export const countries = [
  "Pakistan",
  "United Kingdom",
  "UAE",
  "Saudi Arabia",
  "Other",
];
export const supportPackages: Choice[] = [
  ["free_medicines", "Free Medicines"],
  ["free_lab_tests", "Free Lab Tests"],
  ["blood_transfusion_support", "Transfusion Support"],
  ["financial_assistance", "Financial Assistance"],
];

/**
 * Label for a stored value, falling back to a readable version of the value itself.
 * An empty value stays blank.
 */
export function labelOf(list: Choice[], value: string | null | undefined) {
  if (value == null || value === "") return "";
  return (
    list.find(([v]) => v === value)?.[1] ??
    value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ")
  );
}
