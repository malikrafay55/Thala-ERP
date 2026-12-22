import { privateSession } from "../../../shared/api/privateSession";
import type { Document as Doc } from "../../../shared/api/generated";
import { Attachments } from "../../../shared/ui/Attachments";
import { values } from "../components/fields";
import { decimalPkr } from "../../../shared/api/money";
import { useRef, useState, useEffect } from "react";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/ConfirmDialog";
import type { LeaveDetail } from "../../../shared/ui/leave";
import { families as loadFamilies, submit } from "../api";
import type { Family, Intake } from "../types";
import {
  LocationCascader,
  noRegion,
  type Region,
} from "../../../shared/components/LocationCascader";
import { ChoiceField, DiagnosisField, Field } from "../../../shared/ui/Fields";
import {
  bloodGroups,
  fatherStatus,
  genders,
  housing,
  labelOf,
  lifecycles,
  screening,
  splenectomy,
  supportPackages,
  tiers,
} from "../../../shared/ui/vocab";

const today = () => new Date(Date.now() + 18000000).toISOString().slice(0, 10);

function Section({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="panel form-section" aria-labelledby={"section-" + n}>
      <h2 id={"section-" + n}>
        <span className="step">{n}</span>
        {title}
      </h2>
      <div className="form-grid">{children}</div>
    </section>
  );
}

export function Registration({
  owner,
  family,
  locations,
  addVillages,
  finish,
}: {
  owner: string;
  family: string;
  /** Can read locations (needed to choose a village). */
  locations: boolean;
  /** Can add a missing village inline. */
  addVillages: boolean;
  finish: (id: string) => void;
}) {
  const key = owner + ":registration:" + family;
  type Draft = {
    fields: [string, string, boolean?][];
    f: string;
    area: Region;
    aid: boolean;
    dob: string;
  };
  const [draft, restore] = useState<Draft | null>(() => {
    try {
      return JSON.parse(privateSession.getItem(key) || "null");
    } catch {
      return null;
    }
  });
  const initial = (name: string) =>
    draft?.fields.find(([field]) => field === name)?.[1];
  const [families, setFamilies] = useState<Family[]>([]),
    [f, link] = useState(draft?.f ?? family),
    [area, setArea] = useState<Region>(draft?.area ?? noRegion),
    [err, fail] = useState(""),
    [busy, wait] = useState(false),
    [docs, setDocs] = useState<Doc[]>([]),
    [pending, setPending] = useState(false),
    [dob, setDob] = useState(draft?.dob ?? ""),
    [aid, setAid] = useState(draft?.aid ?? false);

  useEffect(() => {
    loadFamilies()
      .then(setFamilies)
      .catch((e) => fail(e.message));
  }, []);

  const [generation, reset] = useState(0);
  const ref = useRef<HTMLFormElement>(null),
    dirty = useRef(false),
    leaving = useRef(false),
    timer = useRef<number>(0);
  function discard() {
    clearTimeout(timer.current);
    dirty.current = false;
    privateSession.removeItem(key);
    restore(null);
  }
  function saveDraft() {
    const form = ref.current;
    if (!form || !dirty.current) return;
    const fields = Array.from(form.elements)
      .filter(
        (el): el is HTMLInputElement =>
          el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement,
      )
      .filter(
        (el) =>
          el.name &&
          !["file", "password", "hidden"].includes(el.type) &&
          el.name !== "confirm_duplicate",
      )
      .map((el) => [el.name, el.value, el.checked]);
    privateSession.setItem(key, JSON.stringify({ fields, f, area, aid, dob }));
  }
  const saveRef = useRef(saveDraft);
  saveRef.current = saveDraft;
  useEffect(() => {
    if (draft) {
      dirty.current = true;
      link(draft.f);
      setArea(draft.area);
      setAid(draft.aid);
      setDob(draft.dob);
    }
    const leave = (e: Event) => {
      if (dirty.current && !leaving.current) {
        saveRef.current();
        e.preventDefault();
        const { retry } = (e as CustomEvent<LeaveDetail>).detail;
        void confirmAction({
          title: "Leave registration?",
          description:
            "Unsaved fields will be kept for this session. Reattach files when you return.",
          confirmLabel: "Leave",
          cancelLabel: "Stay",
        }).then((yes) => {
          if (!yes) return;
          leaving.current = true;
          retry();
          leaving.current = false;
        });
      }
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        saveRef.current();
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("leave-form", leave);
    window.addEventListener("beforeunload", unload);
    return () => {
      clearTimeout(timer.current);
      if (!draft || ref.current) saveRef.current();
      window.removeEventListener("leave-form", leave);
      window.removeEventListener("beforeunload", unload);
    };
  }, []);
  useEffect(() => {
    if (!draft) return;
    for (const [name, value, checked] of draft.fields) {
      const el = ref.current?.elements.namedItem(name);
      if (el instanceof HTMLInputElement) {
        if (el.type === "checkbox") el.checked = !!checked;
        else if (el.type !== "file") el.value = value;
      } else if (
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement
      )
        el.value = value;
    }
    // Restored values are unsaved work: announce them the way typing does,
    // so an update or sign-out treats the form as holding entries.
    ref.current?.dispatchEvent(new Event("input", { bubbles: true }));
  }, [draft]);
  const linked = families.find((x) => x.id === f);
  const years = dob
    ? Number(today().slice(0, 4)) -
      Number(dob.slice(0, 4)) -
      Number(today().slice(5) < dob.slice(5))
    : null;

  return (
    <form
      key={generation}
      ref={ref}
      className="registration"
      onChange={(e) => {
        dirty.current = true;
        clearTimeout(timer.current);
        timer.current = window.setTimeout(() => saveRef.current(), 0);
        if (
          err.includes("duplicate") &&
          (e.target as HTMLElement).getAttribute("name") !== "confirm_duplicate"
        )
          fail("");
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (pending || busy) return;
        const data = new FormData(e.currentTarget);
        wait(true);
        try {
          const v = values(data);
          const body: Intake = {
            ...v,
            family: f ? { id: f } : v.family,
            media_ids: docs.map((d) => d.id),
            confirm_duplicate: data.has("confirm_duplicate"),
          };
          const saved = (await submit(body)).data.id;
          discard();
          finish(saved);
        } catch (e) {
          fail((e as Error).message);
        } finally {
          wait(false);
        }
      }}
    >
      {draft && (
        <p className="notice">
          Unsaved registration draft restored. Reattach files if needed.{" "}
          <Button
            type="button"
            onClick={() => {
              discard();
              reset((n) => n + 1);
              link(family);
              setArea(noRegion);
              setAid(false);
              setDob("");
              setDocs([]);
            }}
          >
            Discard draft
          </Button>
        </p>
      )}
      <div className="page-head">
        <div>
          <h1>{family ? "Register Sibling" : "Register Child"}</h1>
          <p>
            Required fields are checked when you save. Anything else can be
            added later from the profile.
          </p>
        </div>
      </div>

      <Section n={1} title="Child Details">
        <Field name="full_name" label="Full Name" required maxLength={120} />
        <Field
          name="dob"
          label="Date of Birth"
          type="date"
          required
          max={today()}
          onChange={(e) => setDob(e.target.value)}
          hint={years != null && years >= 0 ? `Age ${years} years` : undefined}
        />
        <ChoiceField
          name="gender"
          label="Gender"
          items={genders}
          placeholder="Select gender"
        />
        <ChoiceField
          name="blood_group"
          label="Blood Group"
          items={bloodGroups}
          placeholder="Select blood group"
        />
        <Field name="b_form" label="B-Form / CRC" maxLength={40} />
        <ChoiceField
          name="lifecycle_status"
          label="Lifecycle Status"
          items={lifecycles}
          value="active"
        />
        <Field
          name="status_date"
          label="Status Date"
          type="date"
          required
          value={today()}
          max={today()}
        />
        <Field name="status_note" label="Status Note" maxLength={300} />
        <Attachments ids={docs} change={setDocs} pending={setPending} />
      </Section>

      <Section n={2} title="Area & Contact">
        {locations ? (
          <LocationCascader
            value={area}
            change={(region) => {
              setArea(region);
              if (dirty.current) {
                clearTimeout(timer.current);
                timer.current = window.setTimeout(() => saveRef.current(), 0);
              }
            }}
            defaultDistrict="Kotli"
            allowCreate={addVillages}
          />
        ) : (
          <p className="col-span-full" role="alert">
            Location access is required to choose the child's village. Ask an
            administrator to grant Locations view.
          </p>
        )}
        <Field
          name="address"
          label="Address"
          required
          maxLength={300}
          className="wide"
        />
        <Field name="phone" label="Phone" type="tel" required />
        <Field name="secondary_phone" label="Secondary Phone" type="tel" />
      </Section>

      <Section n={3} title="Family & Household">
        <label className="wide">
          Link to an existing family
          <select value={f} onChange={(e) => link(e.target.value)}>
            <option value="">New family</option>
            {families.map((x) => (
              <option key={x.id} value={x.id}>
                {x.family_code}, {x.father_name}
              </option>
            ))}
          </select>
        </label>
        {linked && (
          <div className="col-span-full linked-family">
            <h3>
              {linked.father_name} ({linked.family_code})
            </h3>
            <p>
              This registration shares the household below. Changes to it apply
              to all siblings.
            </p>
            <dl className="details">
              <div>
                <dt>Father</dt>
                <dd>
                  {linked.father_name},{" "}
                  {linked.father_alive ? "Alive" : "Deceased"}
                </dd>
              </div>
              <div>
                <dt>Father CNIC</dt>
                <dd>{linked.father_cnic ?? "Not recorded"}</dd>
              </div>
              <div>
                <dt>Mother</dt>
                <dd>{linked.mother_name ?? "Not recorded"}</dd>
              </div>
              <div>
                <dt>Monthly Income (PKR)</dt>
                <dd>{decimalPkr(linked.income_paisa, true)}</dd>
              </div>
              <div>
                <dt>Household</dt>
                <dd>
                  {linked.members} members, {linked.earners} earning
                </dd>
              </div>
              <div>
                <dt>Housing</dt>
                <dd>{labelOf(housing, linked.housing)}</dd>
              </div>
              <div>
                <dt>Financial Tier</dt>
                <dd>{labelOf(tiers, linked.tier)}</dd>
              </div>
            </dl>
          </div>
        )}
        {!f && (
          <>
            <Field
              name="father_name"
              label="Father Name"
              required
              maxLength={120}
            />
            <ChoiceField
              name="father_alive"
              label="Father Status"
              items={fatherStatus}
              value="alive"
            />
            <Field
              name="father_cnic"
              label="Father CNIC"
              placeholder="13 digits"
              maxLength={15}
            />
            <Field
              name="occupation"
              label="Father Occupation"
              maxLength={120}
            />
            <Field name="work_details" label="Work Details" maxLength={200} />
            <Field name="mother_name" label="Mother Name" maxLength={120} />
            <Field
              name="mother_occupation"
              label="Mother Occupation"
              maxLength={120}
            />
            <Field
              name="income_pkr"
              label="Monthly Income (PKR)"
              type="number"
              required
              min={0}
              step="0.01"
            />
            <Field
              name="members"
              label="Household Members"
              type="number"
              required
              min={1}
            />
            <Field
              name="earners"
              label="Earning Members"
              type="number"
              required
              min={0}
            />
            <Field
              name="affected_children"
              label="Affected Children"
              type="number"
              required
              min={0}
            />
            <ChoiceField
              name="housing"
              label="Housing"
              items={housing}
              placeholder="Select housing"
            />
            <ChoiceField
              name="tier"
              label="Financial Tier"
              items={tiers}
              placeholder="Select tier"
            />
            <Field
              name="verification_notes"
              label="Verification Notes"
              maxLength={300}
              className="wide"
            />
          </>
        )}
      </Section>

      <Section n={4} title="Support & Medical History">
        <fieldset className="support-strip col-span-full">
          <legend>Support package</legend>
          {supportPackages.map(([k, label]) => (
            <label key={k} className="check">
              <input
                type="checkbox"
                name={k}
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
          hint={
            aid ? undefined : "Enable Financial Assistance to set a stipend"
          }
        />
        <Field
          name="effective_on"
          label="Support Effective From"
          type="date"
          required
          value={today()}
        />
        <Field
          name="reason"
          label="Assessment Reason"
          required
          value="Initial assessment"
          maxLength={200}
        />
        <Field name="notes" label="Support Notes" maxLength={300} />
        <DiagnosisField
          value={initial("diagnosis_other") || initial("diagnosis_preset")}
        />
        <Field
          name="diagnosed_on"
          label="Diagnosis Date"
          type="date"
          max={today()}
        />
        <Field
          name="diagnosis_center"
          label="Diagnosis Centre"
          maxLength={150}
        />
        <Field
          name="previous_treatments"
          label="Previous Treatments"
          maxLength={300}
        />
        <Field name="allergies" label="Allergies" maxLength={200} />
        <ChoiceField
          name="splenectomy"
          label="Splenectomy"
          items={splenectomy}
          value="unknown"
        />
        <ChoiceField
          name="hep_b"
          label="Hep B"
          items={screening}
          value="unknown"
        />
        <ChoiceField
          name="hep_c"
          label="Hep C"
          items={screening}
          value="unknown"
        />
        <ChoiceField name="hiv" label="HIV" items={screening} value="unknown" />
        <Field
          name="clinical_notes"
          label="Clinical Notes"
          maxLength={500}
          className="wide"
        />
      </Section>

      {err && <p role="alert">{err}</p>}
      {err.includes("duplicate") && (
        <label className="check">
          <input type="checkbox" name="confirm_duplicate" required />
          This is a different child. Register anyway.
        </label>
      )}
      <footer className="form-actions">
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            if (
              dirty.current &&
              !(await confirmAction({
                title: "Discard this unsaved registration?",
                description: "The fields you typed will be cleared.",
                confirmLabel: "Discard",
                cancelLabel: "Keep editing",
                destructive: true,
              }))
            )
              return;
            discard();
            finish("");
          }}
        >
          Cancel
        </Button>
        <Button disabled={busy || pending || (!!f && !linked)}>
          {busy ? "Saving…" : "Save Registration"}
        </Button>
      </footer>
    </form>
  );
}
