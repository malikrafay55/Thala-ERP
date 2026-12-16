import { useEffect, useState } from "react";
import type {
  Location,
  Profile,
  Document as Doc,
  SupportInput,
  Lifecycle,
  FamilyInput,
} from "../../../shared/api/generated";
import { request, all } from "../../../shared/api/client";
import { Attachments } from "../../../shared/ui/Attachments";
import { Button } from "../../../shared/ui/button";
import { details, label } from "./Details";
import { values } from "../../registration";
export type Mode = "family" | "support" | "lifecycle" | "documents" | "child";
const titles = {
  family: "Edit shared household",
  support: "Update support status",
  lifecycle: "Change lifecycle",
  documents: "Add documents",
  child: "Edit child details",
};
const options: Record<string, string[]> = {
  blood_group: "A+ A- B+ B- AB+ AB- O+ O-".split(" "),
  gender: ["female", "male", "other"],
  lifecycle_status: ["active", "transferred", "completed_bmt", "deceased"],
  tier: ["partial", "zakat_eligible", "self_sustaining"],
  housing: ["owned", "rented"],
  father_alive: ["alive", "deceased"],
};
for (const k of ["hep_b", "hep_c", "hiv"])
  options[k] = ["unknown", "negative", "positive"];
export function Editor({
  mode,
  p,
  close,
  saved,
}: {
  mode: Mode;
  p: Profile;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const [busy, wait] = useState(false),
    [progress, pending] = useState(false),
    [error, fail] = useState(""),
    [docs, change] = useState<Doc[]>([]);
  const [areas, load] = useState<{ key: string; name: string }[]>([]);
  useEffect(() => {
    if (mode !== "child") return;
    Promise.all(
      ["districts", "tehsils", "villages"].map((k) => all<Location>("/" + k)),
    )
      .then(([d, t, v]) => {
        load(
          v.map((x) => {
            const parent = t.find((y) => y.id === x.tehsil_id);
            return {
              key: x.id,
              name: [
                d.find((y) => y.id === parent?.district_id)?.name,
                parent?.name,
                x.name,
              ].join(" / "),
            };
          }),
        );
      })
      .catch(() => load([]));
  }, [mode]);
  const c = p.patient,
    today = new Date(Date.now() + 18000000).toISOString().slice(0, 10);
  const life: Lifecycle = {
    lifecycle_status: c.lifecycle_status,
    status_note: "",
    status_date: today,
  };
  const support: SupportInput = {
    free_lab_tests: !!p.support?.free_lab_tests,
    free_medicines: !!p.support?.free_medicines,
    financial_assistance: !!p.support?.financial_assistance,
    blood_transfusion_support: !!p.support?.blood_transfusion_support,
    monthly_stipend_pkr: p.support?.monthly_stipend_pkr ?? null,
    effective_on: today,
    reason: "",
    notes: null,
  };
  const fields =
    mode === "family"
      ? details(p.family!).filter(([k]) => k !== "family_code")
      : mode === "support"
        ? details(support)
        : mode === "lifecycle"
          ? details(life)
          : mode === "child"
            ? [...details(c).filter(([k]) => !(k in life)), ["reason", ""]]
            : [];
  return (
    <form
      className="panel p-5 my-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (progress || busy) return;
        const data = new FormData(e.currentTarget),
          { family, support } = values(data);
        const root = "/patients/" + c.id;
        wait(true);
        fail("");
        try {
          if (mode === "family" && p.family)
            await request<FamilyInput>(
              "/families/" + p.family.id,
              "PATCH",
              family,
              p.family.updated_at,
            );
          else if (mode === "child")
            await request(
              root,
              "PATCH",
              {
                ...Object.fromEntries(
                  fields.map(([k]) => [k, data.get(k) || null]),
                ),
                village_id: data.get("village_id") ?? c.village_id,
              },
              c.updated_at,
            );
          else
            await request(
              root + "/" + mode,
              "POST",
              mode === "documents"
                ? { media_ids: docs.map((d) => d.id) }
                : mode === "support"
                  ? support
                  : Object.fromEntries(data.entries()),
              c.updated_at,
            );
          await saved();
        } catch (e) {
          fail((e as Error).message);
        } finally {
          wait(false);
        }
      }}
    >
      <h3>{titles[mode]}</h3>
      {mode === "family" && (
        <p>Changes apply to every child linked to {p.family?.family_code}.</p>
      )}
      {mode === "documents" ? (
        <Attachments ids={docs} change={change} pending={pending} />
      ) : (
        <div className="matrix">
          {mode === "child" && areas.length > 0 && (
            <label>
              District / Tehsil / Village
              <select name="village_id" defaultValue={c.village_id}>
                {areas.map((a) => (
                  <option key={a.key} value={a.key}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {fields.map(([k, v]) => {
            const name = k === "income_paisa" ? "income_pkr" : k;
            const type =
              typeof v === "boolean"
                ? "checkbox"
                : typeof v === "number" || k === "monthly_stipend_pkr"
                  ? "number"
                  : [
                        "dob",
                        "status_date",
                        "diagnosed_on",
                        "effective_on",
                      ].includes(k)
                    ? "date"
                    : "text";
            return (
              <label key={k}>
                {label(k)}
                {options[k] ? (
                  <select
                    name={name}
                    defaultValue={
                      k === "father_alive"
                        ? v
                          ? "alive"
                          : "deceased"
                        : (v ?? "unknown")
                    }
                  >
                    {options[k].map((x) => (
                      <option value={x} key={x}>
                        {x.replaceAll("_", " ")}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    name={name}
                    required={[
                      "reason",
                      "effective_on",
                      "status_date",
                      "dob",
                      "full_name",
                      "diagnosis",
                      "phone",
                      "address",
                      "father_name",
                      "members",
                      "earners",
                      "affected_children",
                      "income_paisa",
                    ].includes(k)}
                    type={type}
                    defaultChecked={type === "checkbox" ? v : undefined}
                    defaultValue={
                      type === "checkbox"
                        ? undefined
                        : k === "income_paisa"
                          ? v / 100
                          : (v ?? "")
                    }
                    min={type === "number" ? 0 : undefined}
                    step={k === "income_paisa" ? "0.01" : undefined}
                  />
                )}
              </label>
            );
          })}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={busy || progress || (mode === "documents" && !docs.length)}
        >
          Save changes
        </Button>
      </footer>
    </form>
  );
}
