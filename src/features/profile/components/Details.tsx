import type { Support } from "../../../shared/api/generated";
import { decimalPkr } from "../../../shared/api/money";
export const labels: Record<string, string> = {
  dob: "Date of birth",
  b_form: "B-Form",
  father_cnic: "Father’s CNIC",
  income_paisa: "Monthly income (PKR)",
  hep_b: "Hep B",
  hep_c: "Hep C",
  hiv: "HIV",
  monthly_stipend_pkr: "Monthly stipend (PKR)",
  blood_transfusion_support: "Transfusion support",
  full_name: "Child name",
  affected_children: "Affected children",
  status_date: "Status date",
  diagnosed_on: "Diagnosis date",
};
export const label = (k: string) =>
  labels[k] ?? (k.charAt(0).toUpperCase() + k.slice(1)).replaceAll("_", " ");
export const details = (obj: object) =>
  Object.entries(obj).filter(
    ([k]) =>
      ![
        "id",
        "reg_no",
        "family_id",
        "village_id",
        "created_by",
        "created_at",
        "updated_at",
        "extra_data",
      ].includes(k),
  );
export const formatCnic = (n?: string | null) =>
  n?.replace(/^(\d{5})(\d{7})(\d)$/, "$1-$2-$3") ?? "Not recorded";
export function Details({ record }: { record: object }) {
  return (
    <dl className="my-4 grid grid-cols-[repeat(auto-fit,minmax(min(210px,100%),1fr))] gap-4 [&_dt]:text-caption [&_dt]:text-muted-foreground [&_dd]:wrap-anywhere">
      {details(record).map(([k, v]) => (
        <div
          key={k}
          className={String(v ?? "").length > 160 ? "long" : undefined}
        >
          <dt>{label(k)}</dt>
          <dd>
            {k === "income_paisa"
              ? decimalPkr(v, true)
              : typeof v === "boolean"
                ? v
                  ? "Yes"
                  : "No"
                : k === "father_cnic"
                  ? formatCnic(v)
                  : [
                        "gender",
                        "lifecycle_status",
                        "hep_b",
                        "hep_c",
                        "hiv",
                        "splenectomy",
                        "housing",
                        "tier",
                      ].includes(k)
                    ? v == null
                      ? "Not recorded"
                      : String(v)
                          .replaceAll("_", " ")
                          .replace(/\b\w/g, (c) => c.toUpperCase())
                    : String(v ?? "Not recorded")}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function badges(s: Support | null) {
  if (!s) return [];
  const result = Object.entries(s)
    .filter(([, v]) => v === true)
    .map(([k]) => label(k));
  if (s.monthly_stipend_pkr)
    result.push(
      "PKR " + s.monthly_stipend_pkr.toLocaleString("en-PK") + " / month",
    );
  return result;
}
export function History({ items }: { items: Support[] }) {
  return (
    <>
      {items.map((s) => (
        <article
          className="my-3 border-l-[3px] border-l-primary/30 px-3 py-1 text-sm wrap-anywhere"
          key={s.id}
        >
          <strong>
            {s.effective_on}: {badges(s).join(", ") || "No entitlements"}
          </strong>
          <p>
            {s.reason} {s.notes}
          </p>
          <small>Recorded by {s.actor ?? s.created_by}</small>
        </article>
      ))}
    </>
  );
}
