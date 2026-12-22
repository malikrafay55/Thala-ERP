import { useRows, Select } from "../../../shared/ui/Operations";
import { labelOf, reactions } from "../../../shared/ui/vocab";
import type { BloodDonor } from "../../../shared/api/generated";
import { useState } from "react";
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
import { useEffect } from "react";
import type {
  Profile,
  TransfusionInput,
  Suggestion,
} from "../../../shared/api/generated";
export function BloodLog({ p }: { p: Profile }) {
  return (
    <>
      {p.transfusions?.map((r) => (
        <div className="event" key={r.id}>
          <strong>
            {r.performed_on ?? "Due " + r.due_on}
            {r.facility ? " at " + r.facility + ": " : ": "}
            {r.performed_on
              ? "Completed"
              : "arrangement " + r.arrangement_status.replaceAll("_", " ")}
          </strong>
          {r.donation_mismatch && (
            <p role="status">
              The donation is still on the original donor’s record. Ask a
              supervisor to check it separately.
            </p>
          )}
          {r.assigned_donor_id && <p>Planned donor: {r.assigned_donor_id}</p>}
          {r.performed_on && (
            <>
              <p>
                {r.due_on && (
                  <>
                    Arrangement at completion:{" "}
                    {r.arrangement_status.replaceAll("_", " ")}
                    <br />
                  </>
                )}
                Planned {r.due_on ?? "unscheduled"}. Pre-transfusion Hb{" "}
                {r.pre_hb}, {r.transfused_group}, {r.quantity} {r.unit}.
                Reaction:{" "}
                {r.reaction ? labelOf(reactions, r.reaction) : "not recorded"}
                {r.reaction_notes ? ", " + r.reaction_notes : ""}
              </p>
              {r.actual_donor_id && <p>Actual donor: {r.actual_donor_id}</p>}
              {r.mismatch_reason && (
                <p>Group difference acknowledged: {r.mismatch_reason}</p>
              )}
              <p>Next due at recording {r.next_due_on ?? "unscheduled"}</p>
            </>
          )}
          {!!r.media_ids.length && (
            <p>Documents: {r.media_ids.length} slip / receipt files</p>
          )}
        </div>
      ))}
    </>
  );
}
export function Blood({ p, add, close, saved }: Props) {
  const donors = useRows<BloodDonor>(
    p.donor_access && add ? "/blood-donors" : "",
    true,
  );
  const [matched, match] = useState(""),
    booking = p.transfusions?.find((x) => !x.performed_on),
    pending = add && matched !== booking?.id ? undefined : booking,
    [reschedule, changeDate] = useState(false),
    [plan, setPlan] = useState(false),
    [day, date] = useState(today),
    [due, setDue] = useState(""),
    [manual, override] = useState(false),
    [hint, setHint] = useState(""),
    [group, setGroup] = useState("");
  const patient_id = p.patient.id,
    edit = p.editable.includes("transfusions");
  useEffect(() => {
    if (!add || !day || plan) return;
    if (booking && !pending) {
      setDue("");
      setHint("The booked visit will stay open.");
      return;
    }
    let active = true;
    if (!manual) setDue("");
    request<Suggestion>(
      "/patients/" + patient_id + "/transfusion-suggestion?performed_on=" + day,
    )
      .then(({ data }) => {
        if (active) {
          if (!manual) setDue(data.next_due_on ?? "");
          setHint(
            data.interval_days
              ? "Previous interval: " +
                  data.interval_days +
                  " days. Suggested " +
                  data.next_due_on
              : "No previous interval available.",
          );
        }
      })
      .catch(() => {
        if (active) setHint("Suggestion unavailable.");
      });
    return () => {
      active = false;
    };
  }, [day, add, manual, patient_id, plan, booking, pending]);
  return (
    <>
      <h2>Transfusions</h2>
      {edit && !booking && (
        <Button variant="outline" onClick={() => setPlan(true)}>
          Schedule transfusion
        </Button>
      )}
      <Trend
        title="Pre-transfusion Hb"
        points={(p.transfusions ?? []).map((r) => [
          r.performed_on ?? "",
          r.pre_hb,
        ])}
      />
      <BloodLog p={p} />
      {pending && edit && !add && (
        <>
          <p>Use + Transfusion to record this visit.</p>
          <Button variant="outline" onClick={() => changeDate(true)}>
            Edit due date
          </Button>
          {reschedule && (
            <FormSheet
              title="Edit due date"
              close={() => changeDate(false)}
              save={async (f) => {
                await request(
                  "/transfusions/" + pending.id,
                  "PATCH",
                  { due_on: val(f, "due_on"), reason: val(f, "reason") },
                  pending.updated_at,
                );
                changeDate(false);
                await saved();
              }}
            >
              {field(
                "due_on",
                "Revised due date",
                "date",
                false,
                pending.due_on,
              )}
              {field("reason", "Reason for change")}
            </FormSheet>
          )}
        </>
      )}
      {(add || plan) && (
        <FormSheet
          title={
            plan
              ? "Schedule transfusion"
              : pending
                ? "Complete visit due " + pending.due_on
                : "Record transfusion"
          }
          close={() => {
            match("");
            setPlan(false);
            close();
          }}
          purpose="slip"
          save={async (f, media_ids) => {
            const input: TransfusionInput = {
              patient_id,
              media_ids,
              due_on: val(f, "due_on") || null,
              facility: val(f, "facility") || null,
              performed_on: plan ? null : day,
              pre_hb: num(f, "pre_hb"),
              quantity: num(f, "quantity"),
              unit: val(f, "unit") || null,
              reaction: val(f, "reaction") || null,
              reaction_notes: val(f, "reaction_notes") || null,
              actual_donor_id: val(f, "actual_donor_id") || null,
              transfused_group: plan ? null : group,
              next_due_on: plan || (booking && !pending) ? null : due || null,
              mismatch_reason: val(f, "mismatch_reason") || null,
            };
            await request(
              "/transfusions" + (pending ? "/" + pending.id + "/complete" : ""),
              "POST",
              input,
              pending?.updated_at,
            );
            match("");
            setPlan(false);
            await saved();
          }}
        >
          {add && booking && (
            <label className="flex! gap-2 items-center">
              <input
                className="w-auto!"
                type="checkbox"
                checked={matched === booking.id}
                onChange={(e) => match(e.target.checked ? booking.id : "")}
              />
              This is the visit booked for {booking.due_on}
              {booking.facility ? " at " + booking.facility : ""}
            </label>
          )}
          {field(
            "facility",
            "External hospital or blood centre",
            "text",
            plan,
            pending?.facility,
          )}
          {plan ? (
            field("due_on", "Due date", "date", false, today())
          ) : (
            <>
              <label>
                Performed on
                <input
                  required
                  type="date"
                  name="performed_on"
                  max={today()}
                  min={p.patient.dob}
                  value={day}
                  onChange={(e) => date(e.target.value)}
                />
              </label>
              {field("pre_hb", "Pre-transfusion Hb", "number")}
              <label>
                Group transfused
                <select
                  name="group"
                  required
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                >
                  <option value="">Select group</option>
                  {["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"].map(
                    (x) => (
                      <option key={x}>{x}</option>
                    ),
                  )}
                </select>
              </label>
              {group && group !== p.patient.blood_group && (
                <>
                  <p className="warning" role="alert">
                    Group mismatch with patient {p.patient.blood_group}. Verify
                    the external record.
                  </p>
                  {field(
                    "mismatch_reason",
                    "Acknowledge difference with reason",
                  )}
                </>
              )}
              <div className="grid grid-cols-2 gap-2">
                {field("quantity", "Quantity", "number")}
                <label>
                  Measure
                  <select name="unit">
                    <option>units</option>
                    <option>ml</option>
                  </select>
                </label>
              </div>
              {p.donor_access && (
                <>
                  {donors.error}
                  <Select
                    name="actual_donor_id"
                    label="Actual donor (optional)"
                    blank="No linked donor"
                    items={donors.rows.map(
                      (d) =>
                        [
                          d.id,
                          d.name + " (" + d.blood_group + "), " + d.area,
                        ] as [string, string],
                    )}
                  />
                </>
              )}
              <label>
                Transfusion Reaction
                <select name="reaction" defaultValue="none">
                  <option value="">Not recorded</option>
                  {reactions.map(([v, text]) => (
                    <option key={v} value={v}>
                      {text}
                    </option>
                  ))}
                </select>
              </label>
              {field("reaction_notes", "Reaction Notes", "text", true)}
              <p>{hint}</p>
              {(!booking || pending) && (
                <label>
                  Next due (editable, optional)
                  <input
                    type="date"
                    name="next_due_on"
                    value={due}
                    onChange={(e) => {
                      override(true);
                      setDue(e.target.value);
                    }}
                  />
                </label>
              )}
            </>
          )}
        </FormSheet>
      )}
    </>
  );
}
