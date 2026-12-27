import { useState } from "react";
import { toast } from "@/shared/ui/toast";
import { request } from "../../shared/api/client";
import type { QueueRow } from "../../shared/api/generated";
import { formatDate, phoneText, placeName, plural } from "../../shared/format";
import {
  donorCheck,
  nextClinicDay,
  shortClinicDay,
} from "../../shared/format/clinicDay";
import { Button } from "../../shared/ui/button";
import { CancelBookingDialog } from "../transfusions/components/CancelBooking";

/** Karachi hour from which Home offers to close the day by itself. */
export const CLOSE_FROM_HOUR = 16;
/** Whether the clinic day is over on the Karachi clock (4 pm or later). */
export const afterHours = (now: number) =>
  new Date(now + 5 * 3_600_000).getUTCHours() >= CLOSE_FROM_HOUR;

/**
 * Close the day (Home): the children booked for today who never came, each rebooked for the next
 * clinic day (the weekly off day skipped) or marked not coming with a reason, and one press to
 * rebook them all. Rebooking moves the booking (PATCH /transfusions/{id}, reason "Did not come on
 * …"); not coming cancels it (POST /transfusions/{id}/cancel), which releases a committed donor.
 */
export function EndOfDay({
  rows,
  day,
  off,
  canAct,
  open,
  changed,
  close,
}: {
  /** Today's bookings still not here (state not_here). */
  rows: QueueRow[];
  day: string;
  off?: string | null;
  canAct: boolean;
  open?: (r: QueueRow) => void;
  changed: () => void;
  /** Present when the card was opened with Close the day; hides it again. */
  close?: () => void;
}) {
  const next = nextClinicDay(day, off);
  const nextText = shortClinicDay(next, day);
  const [busy, setBusy] = useState<string[]>([]);
  const [cancelling, setCancelling] = useState<QueueRow>();
  const reason = "Did not come on " + formatDate(day);

  async function rebook(list: QueueRow[]) {
    setBusy(list.map((r) => r.transfusion_id));
    const failed: string[] = [];
    // A committed donor stays committed on the new day: staff check each one can come.
    const checks: string[] = [];
    for (const r of list) {
      try {
        await request(
          "/transfusions/" + r.transfusion_id,
          "PATCH",
          { due_on: next, reason },
          r.updated_at,
        );
        const check = donorCheck(r, next);
        if (check) checks.push(check);
      } catch (e) {
        failed.push(r.name + ": " + (e as Error).message);
      }
    }
    setBusy([]);
    const moved = list.length - failed.length;
    if (moved)
      toast.success(
        (moved === 1 && list.length === 1
          ? list[0].name + " is"
          : plural(moved, "child is", "children are")) +
          " rebooked for " +
          formatDate(next) +
          ".",
        checks.length ? { description: checks.join(" ") } : undefined,
      );
    if (failed.length) toast.error(failed.join(" "));
    changed();
  }

  return (
    <section
      aria-label="Close the day"
      className="grid gap-3 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Close the day</h2>
          <p className="text-body text-muted-foreground">
            {rows.length
              ? (rows.length === 1
                  ? "1 booked child did not come today."
                  : rows.length + " booked children did not come today.") +
                " Rebook each for " +
                nextText +
                ", the next clinic day, or mark them not coming."
              : "Every child booked for today came. Nothing is left to rebook."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAct && rows.length > 1 && (
            <Button
              disabled={busy.length > 0}
              onClick={() => void rebook(rows)}
            >
              {"Rebook all " + rows.length + " for " + nextText}
            </Button>
          )}
          {close && (
            <Button variant="outline" onClick={close}>
              Done
            </Button>
          )}
        </div>
      </div>
      {rows.length > 0 && (
        <ul aria-label="Did not come" className="border-t">
          {rows.map((r) => {
            const wait = busy.includes(r.transfusion_id);
            return (
              <li
                key={r.transfusion_id}
                aria-label={r.name}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b py-2.5 last:border-b-0"
              >
                <div className="min-w-0">
                  {open ? (
                    <button
                      type="button"
                      onClick={() => open(r)}
                      className="text-left font-semibold text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
                    >
                      {r.name}
                    </button>
                  ) : (
                    <span className="font-semibold">{r.name}</span>
                  )}
                  <div className="text-sm text-muted-foreground tabular-nums">
                    {[r.reg_no, placeName(r.place), phoneText(r.phone ?? "")]
                      .filter(Boolean)
                      .join(", ")}
                  </div>
                </div>
                {canAct && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={wait}
                      onClick={() => void rebook([r])}
                    >
                      {wait ? "Saving…" : "Rebook for " + nextText}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={wait}
                      onClick={() => setCancelling(r)}
                    >
                      Not coming
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {cancelling && (
        <CancelBookingDialog
          booking={{
            id: cancelling.transfusion_id,
            due_on: cancelling.due_on ?? day,
            facility: null,
            updated_at: cancelling.updated_at,
          }}
          open
          onOpenChange={(o) => !o && setCancelling(undefined)}
          done={() => {
            toast.success(cancelling.name + "'s booking is cancelled.");
            setCancelling(undefined);
            changed();
          }}
        />
      )}
    </section>
  );
}
