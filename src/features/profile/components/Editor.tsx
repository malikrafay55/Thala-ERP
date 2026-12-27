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
import { FormSheet } from "../../../shared/ui/FormSheet";
import { DateField } from "../../../shared/ui/DateField";
import { isoToday } from "../../../shared/format/date";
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
  family: "Edit shared household",
  support: "Update support",
  lifecycle: "Change status",
  documents: "Add documents",
  child: "Edit child details",
};
const today = () => isoToday();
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
    [progress, pending] = useState(false),
    [docs, change] = useState<Doc[]>([]),
    [area, setArea] = useState<Region>({
      ...noRegion,
      village_id: c.village_id,
    }),
    [aid, setAid] = useState(!!p.support?.financial_assistance);
  return (
    <FormSheet
      title={titles[mode]}
      description={
        mode === "family"
          ? `Changes apply to every child linked to ${fam?.family_code}.`
          : `${c.full_name}, ${c.reg_no}`
      }
      submitLabel="Save changes"
      close={close}
      className="sm:max-w-[560px]"
      save={async (data) => {
        if (progress) throw Error("Wait for the upload to finish.");
        if (mode === "documents" && !docs.length)
          throw Error("Add at least one file.");
        const root = "/patients/" + c.id;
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
      }}
    >
      {mode === "documents" ? (
        <Attachments ids={docs} change={change} pending={pending} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 [&>.wide]:sm:col-span-2 [&_.col-span-full]:sm:col-span-2">
          {mode === "child" && (
            <>
              <Field
                name="full_name"
                label="Full Name"
                required
                value={c.full_name}
              />
              <label>
                Date of birth
                <DateField
                  name="dob"
                  required={true}
                  defaultValue={c.dob}
                  className="mt-1.5"
                />
              </label>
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
                className="sm:col-span-2"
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
              <label>
                Diagnosis date (optional)
                <DateField
                  name="diagnosed_on"
                  required={false}
                  defaultValue={c.diagnosed_on}
                  className="mt-1.5"
                />
              </label>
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
                className="sm:col-span-2"
              />
              <Field
                name="reason"
                label="Reason for Change"
                required
                className="sm:col-span-2"
              />
            </>
          )}
          {mode === "family" && fam && (
            <>
              <Field
                name="reason"
                label="Reason for Change"
                required
                className="sm:col-span-2"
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
                className="sm:col-span-2"
              />
            </>
          )}
          {mode === "support" && (
            <>
              <fieldset className="flex flex-wrap items-center gap-4 rounded-md border px-4 py-3 [&_legend]:px-1 [&_legend]:text-sm col-span-full">
                <legend>Support package</legend>
                {supportPackages.map(([k, label]) => (
                  <label
                    key={k}
                    className="flex items-center gap-2 text-sm font-medium accent-primary"
                  >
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
              <label>
                Support starts
                <DateField
                  name="effective_on"
                  required={true}
                  defaultValue={today()}
                  className="mt-1.5"
                />
              </label>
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
              <label>
                Since
                <DateField
                  name="status_date"
                  required={true}
                  defaultValue={today()}
                  className="mt-1.5"
                />
              </label>
              <Field
                name="status_note"
                label="Reason for Status Change"
                required
                className="sm:col-span-2"
              />
            </>
          )}
        </div>
      )}
    </FormSheet>
  );
}
