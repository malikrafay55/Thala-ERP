import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  BloodDonor,
  Profile,
  Transfusion,
  TransfusionInput,
} from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { DateField } from "../../../shared/ui/DateField";
import { Button } from "../../../shared/ui/button";
import { RemotePicker } from "../../../shared/components/RemotePicker";
import { field, num, today, val } from "../../../shared/ui/Care";
import { reactions } from "../../../shared/ui/vocab";
import {
  formatDate,
  groupText,
  joinParts,
  phoneText,
  plural,
} from "../../../shared/format";
import { AllergyNotice } from "../../profile/components/parts";
import { clinicSettings, grams, openBooking, suggestion } from "../api";
import { CancelBookingDialog } from "./CancelBooking";
import { firstClinicDay } from "../../../shared/format/clinicDay";

const GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
const NOT_BOOKED = "none";

/** Open bookings of this child: not performed and not cancelled, earliest first. */
export function openBookings(p: Profile) {
  return (p.transfusions ?? [])
    .filter((t) => !t.performed_on && !t.cancelled_at)
    .sort((a, b) => (a.due_on ?? "").localeCompare(b.due_on ?? ""));
}
const bookingText = (b: Transfusion) =>
  joinParts([
    "Booking on " + formatDate(b.due_on),
    b.facility ? "at " + b.facility : "",
  ]).replace(", at ", " at ");

/**
 * Record a transfusion visit. It links itself to the child's open booking (GET
 * /patients/{id}/open-booking) and says so; Change picks another open booking or "Not a
 * booked visit", and a wrong booking can be cancelled with a reason from here. The
 * allergy notice stays pinned at the top while the fields scroll.
 */
export function RecordVisit({
  p,
  close,
  saved,
  changed,
}: {
  p: Profile;
  close: () => void;
  /** After a save: reload the profile and close; `next` is the date of the booking it made. */
  saved: (next?: string) => Promise<void>;
  /** After a booking was cancelled from the sheet: reload the profile, keep the sheet. */
  changed: () => Promise<void>;
}) {
  const c = p.patient,
    patient_id = c.id;
  const [found, setFound] = useState<Transfusion | null>();
  const [lookupError, setLookupError] = useState("");
  const [link, setLink] = useState<string>();
  const [changing, setChanging] = useState(false);
  const [cancelling, setCancelling] = useState<Transfusion>();
  const [day, setDay] = useState(today());
  const [group, setGroup] = useState(c.blood_group);
  const [chosenDonor, setDonor] = useState<BloodDonor>();
  const [due, setDue] = useState("");
  const [manual, setManual] = useState(false);
  const [hint, setHint] = useState("");
  const [range, setRange] = useState<[number, number] | null>(null);
  const [hb, setHb] = useState("");
  const hbBox = useRef<HTMLInputElement>(null);

  // C1: link to the open booking by default.
  useEffect(() => {
    let live = true;
    openBooking(patient_id)
      .then((r) => {
        if (!live) return;
        setFound(r.data);
        setLink((l) => l ?? (r.data ? r.data.id : NOT_BOOKED));
      })
      .catch((e) => {
        if (!live) return;
        setFound(null);
        setLink((l) => l ?? NOT_BOOKED);
        setLookupError((e as Error).message);
      });
    clinicSettings()
      .then((s) => {
        const lo = grams(s.hb_check_low_g_dl),
          hi = grams(s.hb_check_high_g_dl);
        // Owner decision D12: no range check until a clinician sets both ends.
        if (live && lo != null && hi != null) setRange([lo, hi]);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [patient_id]);

  const bookings = useMemo(() => {
    const list = openBookings(p);
    if (found && !list.some((b) => b.id === found.id)) list.unshift(found);
    return list;
  }, [p, found]);
  const linked = bookings.find((b) => b.id === link);
  const anyBooking = bookings.length > 0;
  // A visit that is not the booked one leaves the booking open and sets no next date.
  const keepsBooking = anyBooking && !linked;

  // The donor arranged for the linked booking fills in, with the group that donor gives, so
  // only Hb and the reaction are left to type for a booked visit.
  const arranged = p.donor_access ? linked?.assigned_donor_id : undefined;
  useEffect(() => {
    if (!arranged) return;
    let live = true;
    request<BloodDonor>("/blood-donors/" + arranged)
      .then((r) => {
        if (!live) return;
        setDonor((d) => d ?? r.data);
        setGroup(r.data.blood_group);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [arranged]);

  useEffect(() => {
    if (link === undefined || !day) return;
    if (keepsBooking) {
      setDue("");
      setHint("");
      return;
    }
    let live = true;
    if (!manual) setDue("");
    suggestion(patient_id, day)
      .then(({ data }) => {
        if (!live) return;
        if (!manual) setDue(data.next_due_on ?? "");
        setHint(
          data.interval_days
            ? `Suggested by repeating the ${plural(data.interval_days, "day", "days")} since the last visit. Change it if the doctor asked.`
            : "No earlier interval to suggest from. Enter the date the doctor gave, or leave it empty.",
        );
      })
      .catch(() => live && setHint("No suggestion could be made."));
    return () => {
      live = false;
    };
  }, [day, link, keepsBooking, manual, patient_id]);

  // D12 typing check, only while the clinic has set a range.
  useEffect(() => {
    const box = hbBox.current;
    if (!box) return;
    const n = Number(hb);
    box.setCustomValidity(
      range && hb.trim() && Number.isFinite(n) && (n < range[0] || n > range[1])
        ? `${hb} is outside ${range[0]} to ${range[1]} g/dL, the range set for this clinic. Check for a typing mistake.`
        : "",
    );
  }, [hb, range]);

  // The centre of the last visit fills in when the booking does not name one, and the amount
  // and its unit start from the last visit, the usual case for a child on a regular schedule.
  const visits = [...(p.transfusions ?? [])]
    .filter((t) => t.performed_on)
    .sort((a, b) => b.performed_on!.localeCompare(a.performed_on!));
  const lastFacility = visits.find((t) => t.facility)?.facility;
  const lastAmount = visits.find((t) => t.quantity != null);

  return (
    <>
      <FormSheet
        title="Record visit"
        description={`${c.full_name}, ${c.reg_no}, blood group ${groupText(c.blood_group)}`}
        notice={
          <AllergyNotice
            allergies={c.allergies}
            warnings={p.warnings}
            className="text-sm"
          />
        }
        submitLabel="Save visit"
        purpose="slip"
        close={close}
        save={async (f, media_ids) => {
          const input: TransfusionInput = {
            patient_id,
            media_ids,
            due_on: null,
            facility: val(f, "facility") || null,
            performed_on: day,
            pre_hb: num(f, "pre_hb"),
            quantity: num(f, "quantity"),
            unit: val(f, "unit") || null,
            reaction: val(f, "reaction") || null,
            reaction_notes: val(f, "reaction_notes") || null,
            actual_donor_id: val(f, "actual_donor_id") || null,
            transfused_group: group,
            next_due_on: keepsBooking ? null : due || null,
            mismatch_reason:
              group !== c.blood_group
                ? val(f, "mismatch_reason") || null
                : null,
          };
          await request(
            "/transfusions" + (linked ? "/" + linked.id + "/complete" : ""),
            "POST",
            input,
            linked?.updated_at,
          );
          await saved(input.next_due_on ?? undefined);
        }}
      >
        <div
          data-booking-link
          className="rounded-md border bg-muted/40 px-3 py-2.5 text-sm"
          aria-live="polite"
        >
          {link === undefined ? (
            <span className="text-muted-foreground">
              Looking for a booked visit…
            </span>
          ) : !changing ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {linked
                  ? "Linked to booking on " +
                    formatDate(linked.due_on) +
                    (linked.facility ? " at " + linked.facility : "")
                  : anyBooking
                    ? "Not a booked visit. The booking on " +
                      formatDate(bookings[0].due_on) +
                      " stays open."
                    : "No booked visit. This is recorded as a new visit."}
              </span>
              {anyBooking && (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0"
                  onClick={() => setChanging(true)}
                >
                  Change
                </Button>
              )}
            </div>
          ) : (
            <div className="grid gap-2">
              <label>
                Which visit is this
                <NativeSelect
                  name="booking"
                  value={link}
                  onChange={(e) => {
                    setLink(e.target.value);
                    setManual(false);
                  }}
                >
                  {bookings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {bookingText(b)}
                    </option>
                  ))}
                  <option value={NOT_BOOKED}>Not a booked visit</option>
                </NativeSelect>
              </label>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0"
                  onClick={() => setChanging(false)}
                >
                  Done
                </Button>
                {(linked ?? bookings[0]) && (
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0 text-danger"
                    onClick={() => setCancelling(linked ?? bookings[0])}
                  >
                    Cancel the booking on{" "}
                    {formatDate((linked ?? bookings[0]).due_on)}
                  </Button>
                )}
              </div>
            </div>
          )}
          {lookupError && (
            <p role="alert" className="mt-1 text-danger">
              {lookupError}
            </p>
          )}
        </div>
        <label>
          Visit date
          <DateField
            name="performed_on"
            required
            value={day}
            onChange={setDay}
            className="mt-1.5"
          />
        </label>
        {/* Keyed on the link so the booked centre fills in once the booking is found. */}
        <div key={"facility-" + (link ?? "")} className="contents">
          {field(
            "facility",
            "Hospital or blood centre",
            "text",
            false,
            linked?.facility ?? lastFacility,
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label>
            Group given
            <NativeSelect
              name="group"
              required
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            >
              {GROUPS.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Hb before transfusion
            <Input
              ref={hbBox}
              name="pre_hb"
              type="number"
              step="any"
              min="0"
              required
              inputMode="decimal"
              value={hb}
              onChange={(e) => setHb(e.target.value)}
            />
          </label>
        </div>
        {group !== c.blood_group && (
          <>
            <p role="alert" className="text-sm font-medium text-danger">
              Not the child's group ({groupText(c.blood_group)}). Check the bag
              and the hospital record.
            </p>
            {field("mismatch_reason", "Why a different group was given")}
          </>
        )}
        <div className="grid grid-cols-2 gap-3">
          {field(
            "quantity",
            "Amount given",
            "number",
            false,
            lastAmount?.quantity,
          )}
          <label>
            Measured in
            <NativeSelect
              name="unit"
              defaultValue={lastAmount?.unit === "ml" ? "ml" : "units"}
            >
              <option value="units">Units</option>
              <option value="ml">ml</option>
            </NativeSelect>
          </label>
        </div>
        {p.donor_access && (
          <RemotePicker<BloodDonor>
            label="Donor (optional)"
            name="actual_donor_id"
            path="/blood-donors"
            value={chosenDonor?.id ?? ""}
            selected={chosenDonor}
            pick={setDonor}
            placeholder="No linked donor. Type a name or phone to find one"
            option={(d) => ({
              label: d.name + " (" + groupText(d.blood_group) + ")",
              hint: joinParts([
                phoneText(d.phone),
                d.area,
                d.eligibility_note ?? "",
              ]),
            })}
          />
        )}
        {chosenDonor?.eligibility_note && (
          <p role="status" className="text-sm font-medium text-warn">
            {chosenDonor.name} is {chosenDonor.eligibility_note.toLowerCase()}
            {chosenDonor.reason ? " (" + chosenDonor.reason + ")" : ""}. You can
            still save; the record notes that the donor was deferred.
          </p>
        )}
        <label>
          Reaction
          <NativeSelect name="reaction" defaultValue="none">
            {reactions.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
            <option value="">Not recorded</option>
          </NativeSelect>
        </label>
        {field("reaction_notes", "Notes (optional)", "text", true)}
        {keepsBooking ? (
          <p className="text-sm text-muted-foreground">
            The next due date stays with the open booking.
          </p>
        ) : (
          <label>
            Next transfusion due (optional)
            <DateField
              name="next_due_on"
              value={due}
              onChange={(v) => {
                setManual(true);
                setDue(v);
              }}
              className="mt-1.5"
            />
            {hint && (
              <small className="mt-1 block font-normal text-muted-foreground">
                {hint}
              </small>
            )}
          </label>
        )}
      </FormSheet>
      {cancelling && (
        <CancelBookingDialog
          booking={cancelling}
          open
          onOpenChange={(o) => !o && setCancelling(undefined)}
          done={async () => {
            setLink(NOT_BOOKED);
            setFound(null);
            setChanging(false);
            await changed();
          }}
        />
      )}
    </>
  );
}

/** Book the next transfusion (no visit recorded yet). */
export function ScheduleTransfusion({
  p,
  close,
  saved,
}: {
  p: Profile;
  close: () => void;
  saved: () => Promise<void>;
}) {
  // The first date offered is a clinic day: on the weekly off day it is the next one.
  const [start, setStart] = useState<string>();
  useEffect(() => {
    let on = true;
    clinicSettings()
      .then((c) => on && setStart(firstClinicDay(today(), c.weekly_off)))
      .catch(() => on && setStart(today()));
    return () => {
      on = false;
    };
  }, []);
  return (
    <FormSheet
      title="Schedule transfusion"
      description={`${p.patient.full_name}, ${p.patient.reg_no}`}
      close={close}
      save={async (f) => {
        const input: TransfusionInput = {
          patient_id: p.patient.id,
          media_ids: [],
          due_on: val(f, "due_on"),
          facility: val(f, "facility") || null,
          performed_on: null,
          pre_hb: null,
          quantity: null,
          unit: null,
          reaction: null,
          reaction_notes: null,
          actual_donor_id: null,
          transfused_group: null,
          next_due_on: null,
          mismatch_reason: null,
        };
        await request("/transfusions", "POST", input);
        await saved();
      }}
    >
      <div key={start ?? "loading"} className="contents">
        {field("due_on", "Due date", "date", false, start ?? today())}
      </div>
      {field("facility", "Hospital or blood centre", "text", true)}
    </FormSheet>
  );
}

/** Move an open booking to another day, with a reason for the history. */
export function EditDueDate({
  booking,
  close,
  saved,
}: {
  booking: Transfusion;
  close: () => void;
  saved: () => Promise<void>;
}) {
  return (
    <FormSheet
      title="Edit due date"
      description={bookingText(booking)}
      close={close}
      save={async (f) => {
        await request(
          "/transfusions/" + booking.id,
          "PATCH",
          { due_on: val(f, "due_on"), reason: val(f, "reason") },
          booking.updated_at,
        );
        await saved();
      }}
    >
      {field("due_on", "New due date", "date", false, booking.due_on)}
      {field("reason", "Reason for the change")}
    </FormSheet>
  );
}
