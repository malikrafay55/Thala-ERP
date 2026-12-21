import { useState } from "react";
import type {
  Profile,
  Document as Doc,
  SupportInput,
  FamilyChange,
  Family,
} from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { decimalPkr } from "../../../shared/api/money";
import { Attachments } from "../../../shared/ui/Attachments";
import { Button } from "../../../shared/ui/button";
import { values } from "../../registration";
import {
  ChoiceField,
  DiagnosisField,
  Field,
  diagnosis,
} from "../../../shared/ui/Fields";
import {
  LocationCascader,
  noRegion,
  type Region,
} from "../../../shared/components/LocationCascader";
import {
  bloodGroups,
  fatherStatus,
  genders,
  housing,
  lifecycles,
  screening,
  splenectomy,
  supportPackages,
  tiers,
} from "../../../shared/ui/vocab";
export type Mode = "family" | "support" | "lifecycle" | "documents" | "child";
const titles = {
  family: "Edit Shared Household",
  support: "Update Support Status",
  lifecycle: "Change Lifecycle Status",
  documents: "Add Documents",
  child: "Edit Child Details",
};
const today = () => new Date(Date.now() + 18000000).toISOString().slice(0, 10);
const text = (d: FormData, k: string) => String(d.get(k) ?? "").trim() || null;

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
  const c = p.patient,
    fam = p.family,
    [busy, wait] = useState(false),
    [progress, pending] = useState(false),
    [error, fail] = useState(""),
    [docs, change] = useState<Doc[]>([]),
    [area, setArea] = useState<Region>({
      ...noRegion,
      village_id: c.village_id,
    }),
    [aid, setAid] = useState(!!p.support?.financial_assistance);
  return (
    <form
      className="panel form-section my-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (progress || busy) return;
        const data = new FormData(e.currentTarget);
        const root = "/patients/" + c.id;
        wait(true);
        fail("");
        try {
          const { family, support } = values(data);
          if (mode === "family" && fam)
            await request<Family>(
              "/families/" + fam.id,
              "PATCH",
              {
                family,
                reason: String(data.get("reason") ?? ""),
              } satisfies FamilyChange,
              fam.updated_at,
            );
          else if (mode === "child")
            await request(
              root,
              "PATCH",
              {
                full_name: text(data, "full_name"),
                dob: text(data, "dob"),
                gender: text(data, "gender"),
                blood_group: text(data, "blood_group"),
                b_form: text(data, "b_form"),
                village_id: area.village_id || c.village_id,
                address: text(data, "address"),
                phone: text(data, "phone"),
                secondary_phone: text(data, "secondary_phone"),
                diagnosis: diagnosis(data),
                diagnosed_on: text(data, "diagnosed_on"),
                diagnosis_center: text(data, "diagnosis_center"),
                previous_treatments: text(data, "previous_treatments"),
                allergies: text(data, "allergies"),
                hep_b: text(data, "hep_b"),
                hep_c: text(data, "hep_c"),
                hiv: text(data, "hiv"),
                splenectomy: text(data, "splenectomy"),
                clinical_notes: text(data, "clinical_notes"),
                reason: text(data, "reason"),
              },
              c.updated_at,
            );
          else if (mode === "documents")
            await request(
              root + "/documents",
              "POST",
              { media_ids: docs.map((d) => d.id) },
              c.updated_at,
            );
          else if (mode === "support")
            await request(
              root + "/support",
              "POST",
              support satisfies SupportInput,
              c.updated_at,
            );
          else
            await request(
              root + "/lifecycle",
              "POST",
              {
                lifecycle_status: text(data, "lifecycle_status"),
                status_date: text(data, "status_date"),
                status_note: text(data, "status_note"),
              },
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
      <h2>{titles[mode]}</h2>
      {mode === "family" && (
        <p>Changes apply to every child linked to {fam?.family_code}.</p>
      )}
      {mode === "documents" ? (
        <Attachments ids={docs} change={change} pending={pending} />
      ) : (
        <div className="form-grid">
          {mode === "child" && (
            <>
              <Field
                name="full_name"
                label="Full Name"
                required
                value={c.full_name}
              />
              <Field
                name="dob"
                label="Date of Birth"
                type="date"
                required
                value={c.dob}
                max={today()}
              />
              <ChoiceField
                name="gender"
                label="Gender"
                items={genders}
                value={c.gender.toLowerCase()}
              />
              <ChoiceField
                name="blood_group"
                label="Blood Group"
                items={bloodGroups}
                value={c.blood_group}
              />
              <Field name="b_form" label="B-Form / CRC" value={c.b_form} />
              <LocationCascader value={area} change={setArea} />
              <Field
                name="address"
                label="Address"
                required
                value={c.address}
                className="wide"
              />
              <Field
                name="phone"
                label="Phone"
                type="tel"
                required
                value={c.phone}
              />
              <Field
                name="secondary_phone"
                label="Secondary Phone"
                type="tel"
                value={c.secondary_phone}
              />
              <DiagnosisField value={c.diagnosis} />
              <Field
                name="diagnosed_on"
                label="Diagnosis Date"
                type="date"
                value={c.diagnosed_on}
                max={today()}
              />
              <Field
                name="diagnosis_center"
                label="Diagnosis Centre"
                value={c.diagnosis_center}
              />
              <Field
                name="previous_treatments"
                label="Previous Treatments"
                value={c.previous_treatments}
              />
              <Field name="allergies" label="Allergies" value={c.allergies} />
              <ChoiceField
                name="splenectomy"
                label="Splenectomy"
                items={splenectomy}
                value={c.splenectomy ?? "unknown"}
              />
              <ChoiceField
                name="hep_b"
                label="Hep B"
                items={screening}
                value={c.hep_b ?? "unknown"}
              />
              <ChoiceField
                name="hep_c"
                label="Hep C"
                items={screening}
                value={c.hep_c ?? "unknown"}
              />
              <ChoiceField
                name="hiv"
                label="HIV"
                items={screening}
                value={c.hiv ?? "unknown"}
              />
              <Field
                name="clinical_notes"
                label="Clinical Notes"
                value={c.clinical_notes}
                className="wide"
              />
              <Field
                name="reason"
                label="Reason for Change"
                required
                className="wide"
              />
            </>
          )}
          {mode === "family" && fam && (
            <>
              <Field
                name="reason"
                label="Reason for Change"
                required
                className="wide"
              />
              <Field
                name="father_name"
                label="Father Name"
                required
                value={fam.father_name}
              />
              <ChoiceField
                name="father_alive"
                label="Father Status"
                items={fatherStatus}
                value={fam.father_alive ? "alive" : "deceased"}
              />
              <Field
                name="father_cnic"
                label="Father CNIC"
                value={fam.father_cnic}
              />
              <Field
                name="occupation"
                label="Father Occupation"
                value={fam.occupation}
              />
              <Field
                name="work_details"
                label="Work Details"
                value={fam.work_details}
              />
              <Field
                name="mother_name"
                label="Mother Name"
                value={fam.mother_name}
              />
              <Field
                name="mother_occupation"
                label="Mother Occupation"
                value={fam.mother_occupation}
              />
              <Field
                name="income_pkr"
                label="Monthly Income (PKR)"
                type="number"
                required
                min={0}
                step="0.01"
                value={decimalPkr(fam.income_paisa)}
              />
              <Field
                name="members"
                label="Household Members"
                type="number"
                required
                min={1}
                value={fam.members}
              />
              <Field
                name="earners"
                label="Earning Members"
                type="number"
                required
                min={0}
                value={fam.earners}
              />
              <Field
                name="affected_children"
                label="Affected Children"
                type="number"
                required
                min={0}
                value={fam.affected_children}
              />
              <ChoiceField
                name="housing"
                label="Housing"
                items={housing}
                value={fam.housing}
              />
              <ChoiceField
                name="tier"
                label="Financial Tier"
                items={tiers}
                value={fam.tier}
              />
              <Field
                name="verification_notes"
                label="Verification Notes"
                value={fam.verification_notes}
                className="wide"
              />
            </>
          )}
          {mode === "support" && (
            <>
              <fieldset className="support-strip col-span-full">
                <legend>Support package</legend>
                {supportPackages.map(([k, label]) => (
                  <label key={k} className="check">
                    <input
                      type="checkbox"
                      name={k}
                      defaultChecked={
                        !!p.support?.[k as keyof typeof p.support]
                      }
                      onChange={
                        k === "financial_assistance"
                          ? (e) => setAid(e.target.checked)
                          : undefined
                      }
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
              <Field
                name="monthly_stipend_pkr"
                label="Monthly Stipend (PKR)"
                type="number"
                min={0}
                disabled={!aid}
                value={p.support?.monthly_stipend_pkr}
              />
              <Field
                name="effective_on"
                label="Effective From"
                type="date"
                required
                value={today()}
              />
              <Field name="reason" label="Reason" required />
              <Field name="notes" label="Notes" />
            </>
          )}
          {mode === "lifecycle" && (
            <>
              <ChoiceField
                name="lifecycle_status"
                label="Lifecycle Status"
                items={lifecycles}
                value={c.lifecycle_status}
              />
              <Field
                name="status_date"
                label="Status Date"
                type="date"
                required
                value={today()}
                max={today()}
              />
              <Field
                name="status_note"
                label="Reason for Status Change"
                required
                className="wide"
              />
            </>
          )}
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
          Save Changes
        </Button>
      </footer>
    </form>
  );
}
