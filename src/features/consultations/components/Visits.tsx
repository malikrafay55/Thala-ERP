import { NativeSelect } from "@/shared/ui/native-select";
import { Gallery } from "../../../shared/ui/Gallery";
import { useState } from "react";
import { checkupStatus, labelOf } from "../../../shared/ui/vocab";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val, num, type Props } from "../../../shared/ui/Care";
import { Button } from "../../../shared/ui/button";
import { DateField } from "../../../shared/ui/DateField";
import { formatDate, joinParts, plural } from "../../../shared/format";
import {
  SectionTitle,
  SimpleTable,
  ThumbButton,
  daysFrom,
} from "../../profile/components/parts";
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
        <div
          key={r.id}
          className="my-3 border-l-[3px] border-l-primary/30 px-3 py-1 text-sm wrap-anywhere"
        >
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
export function Visits({
  p,
  add,
  close,
  saved,
  view,
}: Props & { view?: (mediaId: string) => void }) {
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
  const rows = [...(p.consultations ?? [])].sort((a, b) =>
    b.scheduled_on.localeCompare(a.scheduled_on),
  );
  const canChange = p.editable.includes("consultations");
  return (
    <section aria-labelledby="checkups">
      <SectionTitle id="checkups">Checkups</SectionTitle>
      <SimpleTable
        label="Checkups"
        empty="No checkups yet."
        head={[
          "Date",
          "Status",
          "Doctor and place",
          "Weight and height",
          "Follow-up",
          "Prescription",
          "",
        ]}
        rowKeys={rows.map((r) => r.id)}
        rows={rows.map((r) => [
          <span className="whitespace-nowrap">
            {formatDate(r.completed_on ?? r.scheduled_on)}
          </span>,
          <CheckupStatus r={r} />,
          <span>
            {r.doctor}
            <span className="block text-sm text-muted-foreground">
              {joinParts([r.facility, r.purpose])}
            </span>
            {(r.instructions || r.treatment) && (
              <span className="block text-sm text-muted-foreground">
                {joinParts([r.instructions, r.treatment])}
              </span>
            )}
          </span>,
          r.weight_kg != null || r.height_cm != null ? (
            joinParts([
              r.weight_kg != null ? r.weight_kg + " kg" : "",
              r.height_cm != null ? r.height_cm + " cm" : "",
            ])
          ) : (
            <span className="text-muted-foreground">Not recorded</span>
          ),
          r.follow_up_on ? (
            <span className="whitespace-nowrap">
              {formatDate(r.follow_up_on)}
            </span>
          ) : (
            <span className="text-muted-foreground">Not set</span>
          ),
          r.media_ids.length ? (
            <span className="flex gap-1.5">
              {p.documents
                .filter((d) => r.media_ids.includes(d.id))
                .map((d) => (
                  <ThumbButton
                    key={d.id}
                    mediaId={d.id}
                    mime={d.mime}
                    label={"Open prescription from " + r.doctor}
                    onClick={() => view?.(d.id)}
                  />
                ))}
            </span>
          ) : (
            <span className="text-muted-foreground">None</span>
          ),
          canChange && ["scheduled", "missed"].includes(r.status) ? (
            <Button
              variant="ghost"
              size="sm"
              className="whitespace-nowrap"
              onClick={() => {
                set(r);
                choose(r.status === "missed" ? "rescheduled" : "completed");
              }}
            >
              Update visit
            </Button>
          ) : null,
        ])}
      />
      {(row || add) && (
        <FormSheet
          title={
            row
              ? "Update checkup of " + formatDate(row.scheduled_on)
              : "Add checkup"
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
            Checkup status
            <NativeSelect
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
            </NativeSelect>
          </label>
          {(!row || status === "rescheduled") && (
            <label>
              {row ? "Replacement date" : "Scheduled date"}
              <DateField
                required
                name="scheduled_on"
                value={scheduled}
                onChange={schedule}
                className="mt-1.5"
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
                <DateField
                  required
                  name="completed_on"
                  value={seen ?? scheduled}
                  onChange={markSeen}
                  className="mt-1.5"
                />
              </label>
              {field("weight_kg", "Weight (kg)", "number", true)}
              {field("height_cm", "Height (cm)", "number", true)}
              {field("instructions", "Doctor’s instructions", "text", true)}
              {field("treatment", "Prescribed treatment", "text", true)}
              <label>
                Follow-up date
                <DateField name="follow_up_on" className="mt-1.5" />
              </label>
            </>
          )}
        </FormSheet>
      )}
    </section>
  );
}

/** Checkup status in words; a scheduled checkup that is due today or overdue says so in colour. */
function CheckupStatus({ r }: { r: Consultation }) {
  if (r.status !== "scheduled") return <>{labelOf(checkupStatus, r.status)}</>;
  const days = daysFrom(r.scheduled_on);
  if (days === 0)
    return <span className="font-semibold text-warn">Due today</span>;
  if (days < 0)
    return (
      <span className="font-semibold text-danger">
        Overdue {plural(-days, "day", "days")}
      </span>
    );
  return <>Booked</>;
}
