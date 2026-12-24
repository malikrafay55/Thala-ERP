import { labelOf, reactions } from "../../../shared/ui/vocab";
import type { Profile } from "../../../shared/api/generated";
export function BloodLog({ p }: { p: Profile }) {
  return (
    <>
      {p.transfusions?.map((r) => (
        <div
          className="my-3 border-l-[3px] border-l-primary/30 px-3 py-1 text-sm wrap-anywhere"
          key={r.id}
        >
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
