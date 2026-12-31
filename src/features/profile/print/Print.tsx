import { useEffect, useRef, useState } from "react";
import { request } from "../../../shared/api/client";
import type {
  ClinicSettings,
  Document,
  LabMetric,
  Output,
  Profile,
} from "../../../shared/api/generated";
import { useEmergency } from "../../../shared/ui/License";
import { DateField } from "../../../shared/ui/DateField";
import { Checkbox } from "../../../shared/ui/checkbox";
import { PrintFrame } from "../../../shared/print/PrintFrame";
import {
  DocTable,
  Facts,
  Letterhead,
  Notes,
  Section,
  SlipBar,
  type Fact,
} from "../../../shared/print/parts";
import {
  areaLabel,
  formatCnic,
  reactionLine,
  sentence,
  supportSentence,
} from "../../../shared/print/words";
import {
  formatDate,
  groupText,
  isoToday,
  joinParts,
  labUnit,
  phoneText,
  plural,
  printTitle,
  spaceUnits,
  units,
} from "../../../shared/format";
import { figure } from "../../../shared/format/figures";
import {
  assistanceTypes,
  checkupStatus,
  fundTypes,
  genders,
  housing,
  labelOf,
  lifecycles,
  paymentMethods,
  screening,
  splenectomy,
  tiers,
} from "../../../shared/ui/vocab";

/** A print asked for from the profile's menus; `n` changes per request. */
export type PrintRun = {
  kind: "file" | "log" | "slip";
  from?: string;
  to?: string;
  n: number;
};
type Job = { kind: PrintRun["kind"]; from: string; to: string; safe: boolean };

const TEMPLATE = {
  file: "patient-file",
  log: "transfusion-log",
  slip: "registration-slip",
} as const;
const LABEL = {
  file: "Complete file",
  log: "Transfusion log",
  slip: "Registration slip",
} as const;

const say = (choices: Parameters<typeof labelOf>[0], v?: string | null) =>
  v ? sentence(labelOf(choices, v)) : "";
const ageText = (months: number) =>
  months < 24
    ? plural(months, "month", "months")
    : plural(Math.floor(months / 12), "year", "years");

/**
 * Complete patient file (and its donor-safe copy), registration slip and transfusion log.
 * Each run loads the server's print read model; the donor-safe copy comes redacted from the
 * server, so the screen cannot show what it leaves out.
 */
export function Print({
  id,
  photo,
  run,
}: {
  id: string;
  photo?: string;
  run?: PrintRun;
}) {
  const emergency = useEmergency();
  const [job, setJob] = useState<Job>();
  const [data, setData] = useState<{ job: Job; out: Output }>();
  const [reminder, setReminder] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const live = useRef(0);
  useEffect(() => {
    if (run && !emergency)
      setJob({
        kind: run.kind,
        from: run.from ?? "",
        to: run.to ?? "",
        safe: false,
      });
  }, [run?.n]);
  useEffect(() => {
    if (!job) return;
    const ticket = ++live.current;
    setBusy(true);
    setError("");
    const slip = job.kind === "slip";
    Promise.all([
      request<Output>("/outputs/" + TEMPLATE[job.kind], "POST", {
        id,
        format: "a4",
        from: slip ? null : job.from || null,
        to: slip ? null : job.to || null,
        ...(job.kind === "file" && job.safe ? { copy: "donor_safe" } : {}),
      }),
      slip
        ? request<ClinicSettings>("/clinic-settings").then(
            (r) => r.data.slip_reminder ?? "",
            () => "",
          )
        : Promise.resolve(""),
    ])
      .then(([r, note]) => {
        if (ticket !== live.current) return;
        setData({ job, out: r.data });
        setReminder(note);
      })
      .catch((e) => {
        if (ticket === live.current) setError((e as Error).message);
      })
      .finally(() => {
        if (ticket === live.current) setBusy(false);
      });
  }, [job, id]);
  if (emergency) return null;
  const close = () => {
    live.current++;
    setJob(undefined);
    setData(undefined);
    setBusy(false);
  };
  if (!data || !job)
    return error ? (
      <p role="alert" className="mt-3 text-sm text-danger">
        {error}
      </p>
    ) : null;
  const { out } = data;
  const c = out.sections.patient;
  const safe = out.copy === "donor_safe";
  const kind = data.job.kind;
  const fileKind =
    kind === "slip"
      ? "registration_slip"
      : kind === "log"
        ? "transfusion_log"
        : safe
          ? "donor_copy"
          : "complete_file";
  const ranged = kind !== "slip";
  return (
    <PrintFrame
      label={LABEL[job.kind] + " preview"}
      backLabel="Back to profile"
      fileName={printTitle(fileKind, {
        name: c.full_name,
        reg_no: c.reg_no,
        date: out.as_of,
      })}
      reference={c.full_name + ", " + c.reg_no}
      close={close}
      busy={busy || data.job !== job || !!error}
      tools={
        <>
          {ranged && (
            <>
              <label>
                From
                <DateField
                  value={job.from}
                  onChange={(from) =>
                    from !== job.from && setJob({ ...job, from })
                  }
                  aria-label="Records from"
                />
              </label>
              <label>
                Through
                <DateField
                  value={job.to}
                  onChange={(to) => to !== job.to && setJob({ ...job, to })}
                  aria-label="Records through"
                />
              </label>
            </>
          )}
          {job.kind === "file" && (
            <span className="print-check">
              <Checkbox
                id="donor-safe-copy"
                checked={job.safe}
                onCheckedChange={(v) => setJob({ ...job, safe: v === true })}
              />
              <label htmlFor="donor-safe-copy">
                Donor copy (clinical minimum only: leaves out identity details,
                screening results, family, aid and documents)
              </label>
            </span>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </>
      }
    >
      {data.job !== job || error ? (
        <p role="status">
          {error
            ? "Preview unavailable. Close and try again."
            : "Loading preview…"}
        </p>
      ) : kind === "slip" ? (
        <RegistrationSlip out={out} photo={photo} reminder={reminder} />
      ) : kind === "log" ? (
        <TransfusionLog out={out} range={data.job} />
      ) : (
        <PatientFile out={out} photo={photo} range={data.job} />
      )}
    </PrintFrame>
  );
}

/** "Records from 1 Oct 2026 to 22 Dec 2026", or all records. */
function rangeText(r: { from: string; to: string }) {
  if (r.from && r.to)
    return "Records from " + formatDate(r.from) + " to " + formatDate(r.to);
  if (r.from) return "Records from " + formatDate(r.from);
  if (r.to) return "Records up to " + formatDate(r.to);
  return "All records";
}

function Photo({ src }: { src?: string }) {
  return src ? (
    <img src={src} alt="Child" className="doc-photo" />
  ) : (
    <div className="doc-photo-empty">No photo</div>
  );
}

/** Allergy line: red when recorded, amber when nobody asked yet. */
function allergyFact(allergies: string | null): Fact {
  const t = allergies?.trim() ?? "";
  if (!t)
    return { label: "Allergies", value: "Not recorded", className: "doc-warn" };
  if (
    ["none", "nil", "n/a", "no", "no known allergies"].includes(t.toLowerCase())
  )
    return { label: "Allergies", value: "No known allergies" };
  return { label: "Allergies", value: t, className: "doc-alert" };
}

function findMetric(metrics: LabMetric[], pattern: RegExp) {
  return metrics.filter((m) => pattern.test(m.name.trim()));
}
const HB = /^(hb|hgb|ha?emoglobin)\b/i;
const FERRITIN = /ferritin/i;

/** Every reading of the metrics matching `pattern`, oldest first. */
function readings(p: Profile, pattern: RegExp) {
  const ids = new Set(findMetric(p.metrics, pattern).map((m) => m.id));
  const out: { date: string; value: number; unit: string }[] = [];
  for (const r of p.reports ?? [])
    for (const v of r.values)
      if (ids.has(v.metric_id))
        out.push({
          date: r.test_date,
          value: v.value,
          unit: labUnit(p.metrics.find((m) => m.id === v.metric_id)?.unit),
        });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
const reading = (x?: { date: string; value: number; unit: string }) =>
  x
    ? joinParts([x.value + (x.unit ? " " + x.unit : ""), formatDate(x.date)])
    : "";

/** "Hb 7.2 g/dL on 3 Oct 2026, 8.9 g/dL on 3 Dec 2026, 4 readings." First and last only. */
function trend(name: string, xs: ReturnType<typeof readings>) {
  if (xs.length < 2) return "";
  const first = xs[0],
    last = xs[xs.length - 1];
  const v = (x: (typeof xs)[number]) =>
    x.value + (x.unit ? " " + x.unit : "") + " on " + formatDate(x.date);
  return `${name}: ${v(first)}, then ${v(last)}, ${plural(xs.length, "reading", "readings")} in this file.`;
}

function documentType(mime: string) {
  return (mime.split("/").pop() ?? "").toUpperCase().replace("JPEG", "JPG");
}
/** "CBC report from Excel Labs, 3 Dec 2026": what the document is, from where it is linked. */
function documentName(p: Profile, d: Document) {
  const lab = p.reports?.find((r) => r.media_ids.includes(d.id));
  if (lab) {
    const cat = p.categories.find((c) => c.id === lab.test_type_id)?.name;
    return `${cat ?? "Lab"} report from ${lab.lab_name}, ${formatDate(lab.test_date)}`;
  }
  const visit = p.consultations?.find((r) => r.media_ids.includes(d.id));
  if (visit)
    return `Prescription from ${visit.doctor}, ${formatDate(visit.completed_on ?? visit.scheduled_on)}`;
  const blood = p.transfusions?.find((r) => r.media_ids.includes(d.id));
  if (blood)
    return joinParts([
      "Transfusion slip",
      blood.facility,
      formatDate(blood.performed_on ?? blood.due_on),
    ]);
  const aid = p.assistance?.find((r) => r.media_ids.includes(d.id));
  if (aid)
    return `Aid receipt, ${sentence(labelOf(assistanceTypes, aid.kind))}, ${formatDate(aid.paid_on)}`;
  const purpose: Record<string, string> = {
    photo: "Photo of the child",
    b_form: "B-Form copy",
    bform: "B-Form copy",
    identity: "Identity document",
    lab_report: "Lab report",
    slip: "Transfusion slip",
    aid_receipt: "Aid receipt",
  };
  return (
    purpose[d.purpose] ??
    sentence(
      d.purpose.replaceAll("_", " ").replace(/^\w/, (x) => x.toUpperCase()),
    )
  );
}

function identityFacts(out: Output, safe: boolean): Fact[] {
  const c = out.sections.patient;
  const p = out.sections;
  return [
    { label: "Registration number", value: c.reg_no },
    {
      label: "Date of birth",
      value: formatDate(c.dob) + ", " + ageText(p.age_months),
    },
    { label: "Gender", value: say(genders, c.gender) },
    { label: "Blood group", value: groupText(c.blood_group) },
    { label: "Status", value: say(lifecycles, c.lifecycle_status) },
    { label: "Registered on", value: formatDate(c.created_at) },
    { label: "B-Form", value: safe ? "" : (c.b_form ?? "Not recorded") },
    {
      label: "Phone",
      value: safe
        ? ""
        : joinParts([phoneText(c.phone), phoneText(c.secondary_phone)]),
    },
    {
      label: safe ? "Area" : "Address",
      value: safe ? areaLabel(p.area) : areaLabel(c.address, p.area),
      wide: true,
    },
  ];
}

function PatientFile({
  out,
  photo,
  range,
}: {
  out: Output;
  photo?: string;
  range: { from: string; to: string };
}) {
  const p = out.sections;
  const c = p.patient;
  const safe = out.copy === "donor_safe";
  const hb = readings(p, HB);
  const ferritin = readings(p, FERRITIN);
  const done = (p.transfusions ?? []).filter((t) => t.performed_on);
  const lastDone = done
    .slice()
    .sort((a, b) =>
      (b.performed_on ?? "").localeCompare(a.performed_on ?? ""),
    )[0];
  const support = supportSentence(p.support);
  const f = p.family;
  return (
    <article className="paper doc" data-copy={out.copy}>
      <Letterhead
        organisation={out.branding}
        title={safe ? "Patient file, donor copy" : "Complete patient file"}
        detail={rangeText(range)}
      />
      <div className="doc-identity">
        <div>
          <p className="doc-name">{c.full_name}</p>
          <Facts items={identityFacts(out, safe)} />
        </div>
        <Photo src={photo} />
      </div>
      {safe && (
        <p className="doc-notes doc-lead">
          Donor copy with the clinical minimum only. Left out:{" "}
          {out.hidden
            .map((h) =>
              /^[A-Z][a-z]/.test(h) ? h[0].toLowerCase() + h.slice(1) : h,
            )
            .join(", ")}
          .
        </p>
      )}
      <Section title="Clinical summary" keep>
        <Facts
          items={[
            allergyFact(c.allergies),
            {
              label: "Last lab Hb",
              value: reading(hb[hb.length - 1]) || "Not recorded",
            },
            {
              label: "Hb before last transfusion",
              value: lastDone
                ? joinParts([
                    lastDone.pre_hb != null
                      ? String(lastDone.pre_hb)
                      : "Not recorded",
                    formatDate(lastDone.performed_on),
                  ])
                : "No transfusion recorded",
            },
            {
              label: "Latest ferritin",
              value: reading(ferritin[ferritin.length - 1]) || "Not recorded",
            },
            {
              label: "Next transfusion",
              value: p.next_due ? formatDate(p.next_due) : "Not booked",
            },
            {
              label: "Next checkup",
              value: p.next_checkup ? formatDate(p.next_checkup) : "Not booked",
            },
          ]}
        />
        {p.warnings
          .filter((w) => !w.startsWith("Allergies:"))
          .map((w) => (
            <p key={w} className="doc-alert">
              {w} positive
            </p>
          ))}
      </Section>
      <div className="doc-columns">
        <Section title="Medical profile" keep>
          <Facts
            items={[
              { label: "Diagnosis", value: c.diagnosis, wide: true },
              {
                label: "Diagnosed",
                value: joinParts([
                  formatDate(c.diagnosed_on),
                  c.diagnosis_center,
                ]),
                wide: true,
              },
              { label: "Splenectomy", value: say(splenectomy, c.splenectomy) },
              !safe && {
                label: "Hepatitis B",
                value: c.hep_b ? say(screening, c.hep_b) : "Not tested",
              },
              !safe && {
                label: "Hepatitis C",
                value: c.hep_c ? say(screening, c.hep_c) : "Not tested",
              },
              !safe && {
                label: "HIV",
                value: c.hiv ? say(screening, c.hiv) : "Not tested",
              },
              {
                label: "Previous treatments",
                value: c.previous_treatments,
                wide: true,
              },
              { label: "Clinical notes", value: c.clinical_notes, wide: true },
            ]}
          />
        </Section>
        <Section title="Household and support" keep>
          {f ? (
            <Facts
              items={[
                {
                  label: "Father",
                  value: f.father_name + (f.father_alive ? "" : " (deceased)"),
                },
                !safe && {
                  label: "Father CNIC",
                  value: formatCnic(f.father_cnic),
                },
                !safe && { label: "Mother", value: f.mother_name },
                !safe && {
                  label: "Father's work",
                  value: joinParts([f.occupation, f.work_details]),
                },
                { label: "Family code", value: f.family_code },
                {
                  label: "Household",
                  value: joinParts([
                    plural(f.members, "member", "members"),
                    plural(f.earners, "earner", "earners"),
                    plural(
                      f.affected_children,
                      "affected child",
                      "affected children",
                    ),
                  ]),
                  wide: true,
                },
                !safe && {
                  label: "Monthly income",
                  value: "PKR " + figure(f.income_paisa),
                },
                { label: "Housing", value: say(housing, f.housing) },
                { label: "Support level", value: say(tiers, f.tier) },
                !safe && {
                  label: "Brothers and sisters",
                  value: p.siblings
                    .map((x) => x.full_name + " " + x.reg_no)
                    .join(", "),
                  wide: true,
                },
              ]}
            />
          ) : (
            <p className="doc-empty">
              Household details are not shown for this account.
            </p>
          )}
          <p>
            <span className="doc-muted">Support from the centre: </span>
            {support || "None recorded."}
          </p>
        </Section>
      </div>
      {p.history.length > 0 && (
        <Section title="Support changes">
          <DocTable
            columns={[
              { label: "From", width: "16%", nowrap: true },
              { label: "Support", width: "44%" },
              { label: "Reason", width: "40%" },
            ]}
            rows={p.history.map((s) => [
              formatDate(s.effective_on),
              supportSentence(s) || "No support",
              joinParts([s.reason, s.notes]),
            ])}
          />
        </Section>
      )}
      <Transfusions p={p} />
      {p.reports && <LabReports p={p} hb={hb} ferritin={ferritin} />}
      {p.consultations && (
        <Section title="Checkups and growth">
          {p.consultations.length ? (
            <DocTable
              columns={
                safe
                  ? [
                      { label: "Date", width: "16%", nowrap: true },
                      { label: "Doctor and clinic", width: "26%" },
                      { label: "Status", width: "16%", nowrap: true },
                      { label: "Weight", width: "12%", num: true },
                      { label: "Height", width: "12%", num: true },
                      { label: "Follow-up", width: "18%", nowrap: true },
                    ]
                  : [
                      { label: "Date", width: "13%", nowrap: true },
                      { label: "Doctor and clinic", width: "20%" },
                      { label: "Status", width: "12%", nowrap: true },
                      { label: "Weight", width: "9%", num: true },
                      { label: "Height", width: "8%", num: true },
                      { label: "Follow-up", width: "13%", nowrap: true },
                      { label: "Purpose and instructions", width: "25%" },
                    ]
              }
              rows={p.consultations.map((x) => {
                const base = [
                  formatDate(x.completed_on ?? x.scheduled_on),
                  joinParts([x.doctor, x.facility]),
                  say(checkupStatus, x.status),
                  x.weight_kg != null ? x.weight_kg + " kg" : "",
                  x.height_cm != null ? x.height_cm + " cm" : "",
                  formatDate(x.follow_up_on),
                ];
                return safe
                  ? base
                  : [
                      ...base,
                      joinParts([x.purpose, x.instructions, x.treatment]),
                    ];
              })}
            />
          ) : (
            <p className="doc-empty">No checkups in this period.</p>
          )}
        </Section>
      )}
      {p.issues && (
        <Section title="Medicines issued">
          {p.issues.length ? (
            <DocTable
              columns={[
                { label: "Date", width: "13%", nowrap: true },
                { label: "Medicine", width: "25%" },
                { label: "Quantity", width: "12%", num: true },
                { label: "Dosage", width: "20%" },
                { label: "Days", width: "7%", num: true },
                { label: "Batch", width: "11%" },
                { label: "Fund", width: "12%" },
              ]}
              rows={p.issues.map((x) => [
                formatDate(x.issued_on),
                joinParts([x.name, spaceUnits(x.strength)]),
                units(x.quantity, x.unit),
                x.dosage,
                String(x.duration_days),
                x.batch_no,
                say(fundTypes, x.funding),
              ])}
            />
          ) : (
            <p className="doc-empty">No medicines in this period.</p>
          )}
        </Section>
      )}
      {p.assistance && (
        <Section title="Financial aid">
          {p.assistance.length ? (
            <DocTable
              columns={[
                { label: "Date", width: "13%", nowrap: true },
                { label: "Kind", width: "17%" },
                { label: "PKR", width: "12%", num: true },
                { label: "Fund", width: "10%" },
                { label: "Paid by", width: "13%" },
                { label: "Paid to", width: "17%" },
                { label: "Cash book", width: "18%" },
              ]}
              rows={p.assistance.map((x) => [
                formatDate(x.paid_on),
                say(assistanceTypes, x.kind),
                figure(x.amount_paisa),
                say(fundTypes, x.fund),
                say(paymentMethods, x.method),
                x.recipient,
                x.auto_post
                  ? x.voided
                    ? "Posting cancelled"
                    : (x.voucher_no ?? "Posted")
                  : "Not posted",
              ])}
              total={
                p.assistance.length > 1
                  ? [
                      "Total",
                      "",
                      figure(
                        p.assistance
                          .filter((x) => !x.voided)
                          .reduce((t, x) => t + x.amount_paisa, 0),
                      ),
                      "",
                      "",
                      "",
                      "",
                    ]
                  : undefined
              }
            />
          ) : (
            <p className="doc-empty">No financial aid in this period.</p>
          )}
        </Section>
      )}
      {!safe && (
        <Section title="Document index">
          {p.documents.length ? (
            <DocTable
              columns={[
                { label: "Document", width: "62%" },
                { label: "Type", width: "12%" },
                { label: "Added", width: "26%", nowrap: true },
              ]}
              rows={p.documents.map((d) => [
                d.original_name ? (
                  <>
                    {documentName(p, d)}
                    <span className="doc-sub">{d.original_name}</span>
                  </>
                ) : (
                  documentName(p, d)
                ),
                <span className="doc-muted">{documentType(d.mime)}</span>,
                formatDate(d.created_at),
              ])}
            />
          ) : (
            <p className="doc-empty">No documents in this period.</p>
          )}
        </Section>
      )}
      <Notes
        lines={[
          "Dates limit the history in this file. Current details always show.",
        ]}
      />
    </article>
  );
}

function Transfusions({ p }: { p: Profile }) {
  if (!p.transfusions) return null;
  const rows = p.transfusions
    .slice()
    .sort((a, b) =>
      (a.performed_on ?? a.due_on ?? "").localeCompare(
        b.performed_on ?? b.due_on ?? "",
      ),
    );
  return (
    <Section title="Transfusions">
      {rows.length ? (
        <DocTable
          columns={[
            { label: "Date", width: "13%", nowrap: true },
            { label: "Booked for", width: "13%", nowrap: true },
            { label: "Hb before", width: "8%", num: true },
            { label: "Group", width: "7%" },
            { label: "Quantity", width: "9%", num: true },
            { label: "Facility", width: "24%" },
            { label: "Reaction and notes", width: "26%" },
          ]}
          rows={rows.map((t) =>
            t.performed_on
              ? [
                  formatDate(t.performed_on),
                  formatDate(t.due_on),
                  t.pre_hb != null ? t.pre_hb.toFixed(1) : "",
                  groupText(t.transfused_group),
                  t.quantity != null && t.unit ? units(t.quantity, t.unit) : "",
                  t.facility ?? "",
                  joinParts([
                    reactionLine(t.reaction, t.reaction_notes),
                    t.mismatch_reason
                      ? "Group difference: " + t.mismatch_reason
                      : "",
                  ]),
                ]
              : [
                  "",
                  formatDate(t.due_on),
                  "",
                  "",
                  "",
                  t.facility ?? "",
                  t.cancelled_at
                    ? `Booking for ${formatDate(t.due_on)} cancelled on ${formatDate(t.cancelled_at)}${t.cancel_reason ? `: ${t.cancel_reason}` : ""}`
                    : "Booked, not recorded yet",
                ],
          )}
        />
      ) : (
        <p className="doc-empty">No transfusions in this period.</p>
      )}
      {rows.some((t) => t.performed_on) && (
        <p className="doc-muted">
          {plural(
            rows.filter((t) => t.performed_on).length,
            "transfusion",
            "transfusions",
          )}{" "}
          recorded in this file.
        </p>
      )}
    </Section>
  );
}

function LabReports({
  p,
  hb,
  ferritin,
}: {
  p: Profile;
  hb: ReturnType<typeof readings>;
  ferritin: ReturnType<typeof readings>;
}) {
  const reports = (p.reports ?? [])
    .slice()
    .sort((a, b) => a.test_date.localeCompare(b.test_date));
  // One table per test, columns in the catalogue order (CBC: Hb, WBC, Platelets, RBC, HCT, MCV, MCH, MCHC).
  const tests = p.categories.filter((c) =>
    reports.some((r) => r.test_type_id === c.id),
  );
  const lines = [trend("Hb", hb), trend("Ferritin", ferritin)].filter(Boolean);
  return (
    <Section title="Lab reports">
      {!reports.length && (
        <p className="doc-empty">No lab reports in this period.</p>
      )}
      {tests.map((t) => {
        const rs = reports.filter((r) => r.test_type_id === t.id);
        const used = new Set(
          rs.flatMap((r) => r.values.map((v) => v.metric_id)),
        );
        const metrics = p.metrics.filter(
          (m) => m.test_type_id === t.id && used.has(m.id),
        );
        // At most eight readings side by side (a full CBC in one table); longer panels
        // continue in tables of even size.
        const parts = Math.max(Math.ceil(metrics.length / 8), 1);
        const size = Math.max(Math.ceil(metrics.length / parts), 1);
        const chunks: LabMetric[][] = [];
        for (let i = 0; i < metrics.length; i += size)
          chunks.push(metrics.slice(i, i + size));
        if (!chunks.length) chunks.push([]);
        return (
          <div key={t.id}>
            <h3>{t.name}</h3>
            {chunks.map((ms, k) => (
              <DocTable
                key={k}
                label={t.name}
                dense={ms.length > 5}
                columns={[
                  {
                    label: "Date",
                    width: ms.length > 5 ? "13%" : "14%",
                    nowrap: true,
                  },
                  {
                    label: "Lab",
                    width:
                      ms.length > 5 ? "14%" : ms.length > 4 ? "15%" : "26%",
                  },
                  ...ms.map((m) => ({
                    label: (
                      <>
                        {m.name}
                        {m.unit && (
                          <span className="doc-sub">{labUnit(m.unit)}</span>
                        )}
                      </>
                    ),
                    num: true,
                  })),
                  ...(ms.length ? [] : [{ label: "Notes" }]),
                ]}
                rows={rs.map((r) => [
                  formatDate(r.test_date),
                  r.lab_name,
                  ...ms.map((m) => {
                    const v = r.values.find((x) => x.metric_id === m.id);
                    return v ? String(v.value) : "";
                  }),
                  ...(ms.length ? [] : [r.notes ?? ""]),
                ])}
              />
            ))}
          </div>
        );
      })}
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
    </Section>
  );
}

function TransfusionLog({
  out,
  range,
}: {
  out: Output;
  range: { from: string; to: string };
}) {
  const p = out.sections;
  const c = p.patient;
  return (
    <article className="paper doc">
      <Letterhead
        organisation={out.branding}
        title="Transfusion log"
        detail={rangeText(range)}
      />
      <p className="doc-name">{c.full_name}</p>
      <Facts
        three
        items={[
          { label: "Registration number", value: c.reg_no },
          { label: "Blood group", value: groupText(c.blood_group) },
          {
            label: "Date of birth",
            value: formatDate(c.dob) + ", " + ageText(p.age_months),
          },
          allergyFact(c.allergies),
          {
            label: "Last Hb before transfusion",
            value: p.last_hb != null ? String(p.last_hb) : "",
          },
          {
            label: "Next transfusion",
            value: p.next_due ? formatDate(p.next_due) : "Not booked",
          },
        ]}
      />
      <Transfusions p={p} />
    </article>
  );
}

function RegistrationSlip({
  out,
  photo,
  reminder,
}: {
  out: Output;
  photo?: string;
  reminder: string;
}) {
  const p = out.sections;
  const c = p.patient;
  const support = supportSentence(p.support);
  return (
    <article className="paper doc">
      <SlipBar
        organisation={out.branding}
        title="Patient registration slip"
        detail={formatDate(out.as_of || isoToday())}
      />
      <div className="doc-identity">
        <div>
          <p className="slip-reg">{c.reg_no}</p>
          <p className="doc-name">{c.full_name}</p>
          <Facts
            items={[
              {
                label: "Date of birth",
                value: formatDate(c.dob) + ", " + ageText(p.age_months),
              },
              { label: "Gender", value: say(genders, c.gender) },
              { label: "Blood group", value: groupText(c.blood_group) },
              { label: "Diagnosis", value: c.diagnosis },
              { label: "Registered on", value: formatDate(c.created_at) },
              { label: "B-Form", value: c.b_form ?? "Not recorded" },
              allergyFact(c.allergies),
            ]}
          />
        </div>
        <Photo src={photo} />
      </div>
      <Section title="Guardian and contact" keep>
        <Facts
          items={[
            {
              label: "Father or guardian",
              value: out.father_name ?? "Not recorded",
            },
            {
              label: "CNIC",
              value: out.father_cnic
                ? formatCnic(out.father_cnic)
                : "Not recorded",
            },
            {
              label: "Phone",
              value: joinParts([
                phoneText(c.phone),
                phoneText(c.secondary_phone),
              ]),
            },
            { label: "Family code", value: out.family_code ?? "" },
            {
              label: "Address",
              value: areaLabel(c.address, p.area),
              wide: true,
            },
          ]}
        />
      </Section>
      <p>
        <span className="doc-muted">Support from the centre: </span>
        {support || "None recorded."}
      </p>
      {reminder && <p className="slip-reminder">{reminder}</p>}
      <div className="doc-boxes">
        <div>Parent or guardian signature</div>
        <div>Authorised signature and stamp</div>
      </div>
    </article>
  );
}
