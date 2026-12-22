import { Gallery } from "../../../shared/ui/Gallery";
import { useState } from "react";
import { checkupStatus, labelOf } from "../../../shared/ui/vocab";
import { FormSheet } from "../../../shared/ui/FormSheet";
import {
  field,
  Trend,
  today,
  val,
  num,
  type Props,
} from "../../../shared/ui/Care";
import { Button } from "../../../shared/ui/button";
import { request } from "../../../shared/api/client";
import type {
  Profile,
  Consultation,
  ConsultationInput,
  VisitStatus,
} from "../../../shared/api/generated";
export function VisitLog({
  p,
  change,
}: {
  p: Profile;
  change?: (r: Consultation) => void;
}) {
  return (
    <>
      {p.consultations?.map((r) => (
        <div key={r.id} className="event">
          <strong>
            {r.scheduled_on}: {labelOf(checkupStatus, r.status)} with {r.doctor}
            , {r.facility}
          </strong>
          <p>{r.purpose}</p>
          {r.completed_on && (
            <>
              <p>
                Seen {r.completed_on}. Weight {r.weight_kg ?? "not recorded"}
                {r.weight_kg != null ? " kg" : ""}, height{" "}
                {r.height_cm ?? "not recorded"}
                {r.height_cm != null ? " cm" : ""}. Follow-up{" "}
                {r.follow_up_on ?? "not set"}.
              </p>
              <p>Instructions: {r.instructions}</p>
              <p>Treatment: {r.treatment}</p>
              {!!r.media_ids.length &&
                (change ? (
                  <Gallery
                    action="View prescription"
                    docs={p.documents.filter((d) => r.media_ids.includes(d.id))}
                  />
                ) : (
                  <p>Prescription in Documents</p>
                ))}
            </>
          )}
          {change && ["scheduled", "missed"].includes(r.status) && (
            <Button onClick={() => change(r)}>Update visit</Button>
          )}
        </div>
      ))}
    </>
  );
}
export function Visits({ p, add, close, saved }: Props) {
  const [row, set] = useState<Consultation>(),
    [scheduled, schedule] = useState(today()),
    [seen, markSeen] = useState<string>(),
    [status, choose] = useState("scheduled");
  const done = status === "completed",
    reset = () => {
      schedule(today());
      markSeen(undefined);
      set(undefined);
      choose("scheduled");
      close();
    };
  return (
    <>
      <h2>Checkups & growth</h2>
      <div className="grid sm:grid-cols-2 gap-4">
        {(["weight_kg", "height_cm"] as const).map((k) => (
          <Trend
            key={k}
            title={k === "weight_kg" ? "Weight (kg)" : "Height (cm)"}
            points={(p.consultations ?? []).map((r) => [
              r.completed_on ?? "",
              r[k],
            ])}
          />
        ))}
      </div>
      <VisitLog
        p={p}
        change={
          p.editable.includes("consultations")
            ? (r) => {
                set(r);
                choose(r.status === "missed" ? "rescheduled" : "completed");
              }
            : undefined
        }
      />
      {(row || add) && (
        <FormSheet
          title={
            row ? "Update Visit of " + row.scheduled_on : "External Checkup"
          }
          close={reset}
          purpose={done ? "prescription" : undefined}
          save={async (f, media_ids) => {
            const common = {
              status,
              media_ids,
              completed_on: val(f, "completed_on") || null,
              weight_kg: num(f, "weight_kg"),
              height_cm: num(f, "height_cm"),
              instructions: val(f, "instructions") || null,
              treatment: val(f, "treatment") || null,
              follow_up_on: val(f, "follow_up_on") || null,
            };
            const input: VisitStatus | ConsultationInput = row
              ? {
                  ...common,
                  reason: val(f, "reason"),
                  scheduled_on: val(f, "scheduled_on") || null,
                }
              : {
                  ...common,
                  patient_id: p.patient.id,
                  scheduled_on: val(f, "scheduled_on"),
                  doctor: val(f, "doctor"),
                  facility: val(f, "facility"),
                  purpose: val(f, "purpose"),
                };
            await request(
              "/consultations" + (row ? "/" + row.id + "/status" : ""),
              "POST",
              input,
              row?.updated_at,
            );
            reset();
            await saved();
          }}
        >
          <label>
            Checkup Status
            <select
              name="status"
              value={status}
              onChange={(e) => choose(e.target.value)}
            >
              {(row
                ? row.status === "missed"
                  ? ["rescheduled"]
                  : ["completed", "missed", "rescheduled"]
                : ["scheduled", "completed"]
              ).map((x) => (
                <option key={x} value={x}>
                  {labelOf(checkupStatus, x)}
                </option>
              ))}
            </select>
          </label>
          {(!row || status === "rescheduled") && (
            <label>
              {row ? "Replacement date" : "Scheduled date"}
              <input
                type="date"
                required
                name="scheduled_on"
                value={scheduled}
                onChange={(e) => schedule(e.target.value)}
              />
            </label>
          )}
          {row ? (
            field("reason", "Reason for update")
          ) : (
            <>
              {field("doctor", "External doctor")}
              {field("facility", "Clinic or hospital")}
              {field("purpose", "Visit purpose")}
            </>
          )}
          {done && (
            <>
              <label>
                Seen on
                <input
                  type="date"
                  required
                  name="completed_on"
                  value={seen ?? scheduled}
                  onChange={(e) => markSeen(e.target.value)}
                />
              </label>
              {field("weight_kg", "Weight (kg)", "number", true)}
              {field("height_cm", "Height (cm)", "number", true)}
              {field("instructions", "Doctor’s instructions", "text", true)}
              {field("treatment", "Prescribed treatment", "text", true)}
              <label>
                Follow-up date
                <input
                  type="date"
                  name="follow_up_on"
                  min={seen ?? scheduled}
                />
              </label>
            </>
          )}
        </FormSheet>
      )}
    </>
  );
}
