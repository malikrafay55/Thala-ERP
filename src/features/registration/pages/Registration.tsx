import type { Document as Doc } from "../../../shared/api/generated";

import { Attachments } from "../../../shared/ui/Attachments";

import { values } from "../components/fields";

import { useState, useEffect } from "react";

import { Button } from "../../../shared/ui/button";

import { choices, submit } from "../api";

import type { Intake } from "../types";

const today = () => new Date(Date.now() + 18000000).toISOString().slice(0, 10);

export function Registration({
  family,

  finish,
}: {
  family: string;

  finish: (id: string) => void;
}) {
  const [options, set] = useState<Awaited<ReturnType<typeof choices>>>([
      [],

      [],

      [],

      [],
    ]),
    [f, link] = useState(family),
    [d, district] = useState(""),
    [t, tehsil] = useState(""),
    [err, fail] = useState(""),
    [busy, wait] = useState(false);

  useEffect(() => {
    choices()
      .then(set)

      .catch((e) => fail(e.message));
  }, []);

  const [ds, ts, vs, fs] = options;

  const linked = fs.find((x) => x.id === f);

  const [docs, setDocs] = useState<Doc[]>([]),
    [pending, setPending] = useState(false),
    [dob, setDob] = useState("");

  const years = dob
    ? Number(today().slice(0, 4)) -
      Number(dob.slice(0, 4)) -
      Number(today().slice(5) < dob.slice(5))
    : 0;

  const input = (name: string, type = "text", required = false, value = "") => (
    <label key={name}>
      {name.replaceAll("_", " ")}

      <input
        type={type}

        name={name}

        required={required}

        defaultValue={value}

        onChange={name === "dob" ? (e) => setDob(e.target.value) : undefined}

        max={type === "date" && name !== "effective_on" ? today() : undefined}

        step={name === "income_pkr" ? "0.01" : undefined}

        min={type === "number" ? 0 : undefined}
      />
    </label>
  );

  const select = (name: string, values: string[]) => (
    <label key={name}>
      {name.replaceAll("_", " ")}

      <select name={name} required>
        {name === "blood_group" && <option value="">Select blood group</option>}

        {values.map((v) => (
          <option key={v} value={v}>
            {v.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    </label>
  );

  const section = (title: string, content: React.ReactNode) => (
    <details className="panel p-5 mb-4" open>
      <summary className="font-semibold cursor-pointer">{title}</summary>

      <div className="matrix">{content}</div>
    </details>
  );

  return (
    <form
      onChange={(e) => {
        if (
          err.includes("duplicate") &&
          e.target.getAttribute("name") !== "confirm_duplicate"
        )
          fail("");
      }}

      onSubmit={async (e) => {
        e.preventDefault();

        const data = new FormData(e.currentTarget);

        const v = values(data);

        const body: Intake = {
          ...v,
          family: f ? { id: f } : v.family,
          media_ids: docs.map((d) => d.id),
          confirm_duplicate: data.has("confirm_duplicate"),
        };

        if (pending || busy) return;

        wait(true);

        try {
          finish((await submit(body)).data.id);
        } catch (e) {
          fail((e as Error).message);
        } finally {
          wait(false);
        }
      }}
    >
      <h1>Register child</h1>

      {section(
        "1 · Child details",

        <>
          {input("full_name", "text", true)}

          {input("dob", "date", true)}
          {dob && <p>Age · {years} years</p>}

          {select("gender", ["female", "male", "other"])}

          {select("blood_group", [
            "A+",

            "A-",

            "B+",

            "B-",

            "AB+",

            "AB-",

            "O+",

            "O-",
          ])}

          {input("b_form")}

          {select("lifecycle_status", [
            "active",

            "transferred",

            "completed_bmt",

            "deceased",
          ])}

          {input("status_date", "date", true, today())}

          {input("status_note")}
          <Attachments ids={docs} change={setDocs} pending={setPending} />
        </>,
      )}

      {section(
        "2 · Area & contact",

        <>
          <label>
            District
            <select
              required

              value={d}

              onChange={(e) => {
                district(e.target.value);

                tehsil("");
              }}
            >
              <option value="">Select</option>

              {ds.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Tehsil
            <select required value={t} onChange={(e) => tehsil(e.target.value)}>
              <option value="">Select</option>

              {ts

                .filter((x) => x.district_id === d)

                .map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>

          <label>
            Village
            <select required name="village_id">
              <option value="">Select</option>

              {vs

                .filter((x) => x.tehsil_id === t)

                .map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>

          {input("address", "text", true)}

          {input("phone", "tel", true)}

          {input("secondary_phone", "tel")}
        </>,
      )}

      {section(
        "3 · Shared family",

        <>
          <label>
            Link family
            <select value={f} onChange={(e) => link(e.target.value)}>
              <option value="">New family</option>

              {fs.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.family_code} · {x.father_name}
                </option>
              ))}
            </select>
          </label>

          {linked && (
            <section className="col-span-full rounded-lg bg-teal-50 p-4">
              <h3>
                {linked.father_name} · {linked.family_code}
              </h3>
              <p>
                This registration shares the household below. Changes to it
                apply to all siblings.
              </p>
              <dl className="details">
                {Object.entries(linked)
                  .filter(
                    ([k]) =>
                      ![
                        "id",
                        "created_at",
                        "updated_at",
                        "created_by",
                      ].includes(k),
                  )
                  .map(([k, v]) => (
                    <div key={k}>
                      <dt>
                        {k === "income_paisa"
                          ? "Income (PKR)"
                          : k.replaceAll("_", " ")}
                      </dt>
                      <dd>
                        {k === "income_paisa"
                          ? linked.income_paisa / 100
                          : String(v ?? "—")}
                      </dd>
                    </div>
                  ))}
              </dl>
            </section>
          )}

          {!f && (
            <>
              {input("father_name", "text", true)}

              {select("father_alive", ["alive", "deceased"])}

              {[
                "father_cnic",

                "occupation",

                "work_details",

                "mother_name",

                "mother_occupation",

                "verification_notes",
              ].map((x) => input(x))}

              {["income_pkr", "members", "earners", "affected_children"].map(
                (x) => input(x, "number", true),
              )}

              {select("housing", ["owned", "rented"])}

              {select("tier", ["partial", "zakat_eligible", "self_sustaining"])}
            </>
          )}
        </>,
      )}

      {section(
        "4 · Support & medical history",

        <>
          {[
            "free_medicines",

            "free_lab_tests",

            "blood_transfusion_support",

            "financial_assistance",
          ].map((x) => input(x, "checkbox"))}

          {input("monthly_stipend_pkr", "number")}

          {input("effective_on", "date", true, today())}

          {input("reason", "text", true, "Initial assessment")}

          {input("notes")}

          {input("diagnosis", "text", true)}

          {input("diagnosed_on", "date")}

          {[
            "diagnosis_center",

            "previous_treatments",

            "allergies",

            "splenectomy",

            "clinical_notes",
          ].map((x) => input(x))}

          {["hep_b", "hep_c", "hiv"].map((x) =>
            select(x, ["unknown", "positive", "negative"]),
          )}
        </>,
      )}

      {err && <p role="alert">{err}</p>}

      {err.includes("duplicate") &&
        input("confirm_duplicate", "checkbox", true)}

      <footer>
        <Button type="button" variant="outline" onClick={() => finish("")}>
          Cancel
        </Button>

        <Button disabled={busy || pending || (!!f && !linked)}>
          Save registration
        </Button>
      </footer>
    </form>
  );
}
