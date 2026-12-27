import { Textarea } from "@/shared/ui/textarea";
import { NativeSelect } from "@/shared/ui/native-select";
import { useEffect, useId, useState } from "react";
import type { CancelReason, Transfusion } from "../../../shared/api/generated";
import { ConfirmDialog } from "../../../shared/ui/ConfirmDialog";
import { formatDate, joinParts } from "../../../shared/format";
import { cancelBooking, cancelReasons } from "../api";
import { selectClass, textareaClass } from "../../profile/components/parts";

/**
 * Cancel an open booking with a reason from the clinic's list (owner decision D3). The
 * booking stays in the history as cancelled and the change is audited on the server.
 */
type Booking = Pick<Transfusion, "id" | "due_on" | "facility" | "updated_at">;
export function CancelBookingDialog({
  booking,
  open,
  onOpenChange,
  done,
}: {
  /** The open booking; only what the dialog shows and sends is needed (Home passes a queue row). */
  booking: Booking;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  done: (cancelled: Transfusion) => void | Promise<void>;
}) {
  const id = useId();
  const [reasons, setReasons] = useState<CancelReason[]>();
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setNote("");
    setError("");
    cancelReasons()
      .then(setReasons)
      .catch((e) => setError((e as Error).message));
  }, [open]);
  const chosen = reasons?.find((r) => r.code === reason);
  async function confirm() {
    if (!chosen) return setError("Choose why the booking is cancelled.");
    if (chosen.note_required && !note.trim())
      return setError("Write the reason in the box.");
    setBusy(true);
    setError("");
    try {
      const r = await cancelBooking(booking, {
        reason: chosen.code,
        note: note.trim() || null,
      });
      await done(r.data);
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={"Cancel the booking on " + formatDate(booking.due_on)}
      description={
        joinParts([
          booking.facility ? "At " + booking.facility : "",
          "The booking stays in the history as cancelled, with your reason",
        ]) + "."
      }
      confirmLabel={busy ? "Cancelling…" : "Cancel booking"}
      cancelLabel="Keep booking"
      destructive
      busy={busy}
      onConfirm={confirm}
    >
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <label htmlFor={id + "-reason"} className="text-sm font-medium">
            Why is it cancelled
          </label>
          <NativeSelect
            id={id + "-reason"}
            name="cancel_reason"
            className={selectClass}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError("");
            }}
          >
            <option value="" disabled>
              {reasons ? "Choose a reason" : "Loading reasons…"}
            </option>
            {reasons?.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={id + "-note"} className="text-sm font-medium">
            {chosen?.note_required ? (
              "The reason"
            ) : (
              <>
                More detail{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </>
            )}
          </label>
          <Textarea
            id={id + "-note"}
            name="cancel_note"
            className={textareaClass}
            maxLength={300}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setError("");
            }}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
