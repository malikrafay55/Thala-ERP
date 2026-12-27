import { useEffect, useMemo, useState } from "react";
import { PhoneCall } from "lucide-react";
import { toast } from "@/shared/ui/toast";
import { request } from "../../../shared/api/client";
import type {
  AlertRow,
  ClinicSettings,
  Consultation,
} from "../../../shared/api/generated";
import {
  formatDate,
  formatDateTime,
  isoToday,
  phoneText,
  placeName,
  plural,
} from "../../../shared/format";
import { donorCheck, nextClinicDay } from "../../../shared/format/clinicDay";
import { Button } from "../../../shared/ui/button";
import { DateField } from "../../../shared/ui/DateField";
import { PageHeader } from "../../../shared/ui/Filters";
import { useEmergency } from "../../../shared/ui/License";
import { type Access, can, edit } from "../../../shared/ui/Operations";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { EmptyState, ErrorState, LoadingRows } from "../../../shared/ui/states";
import { useAlertRows, When } from "./worklist";

/** The module whose edit right a rebooking needs. */
const SOURCE: Record<string, string> = {
  transfusion: "transfusions",
  consultation: "consultations",
  lab_order: "labs",
};
type Outcome = "rebooked" | "no_answer" | "wrong_number" | "will_come";
/** What each outcome writes as the parent contact's note (the history reads it as it is). */
const NOTE: Record<Outcome, (day: string) => string> = {
  rebooked: (d) => "Reached and rebooked for " + formatDate(d),
  no_answer: () => "No answer",
  wrong_number: () => "Wrong number",
  will_come: (d) => "Will come on " + formatDate(d),
};

/** Overdue transfusions, missed checkups and ferritin tests: the parents to ring today. */
export const toCall = (x: AlertRow) =>
  !!x.patient_id &&
  (x.bucket === "overdue" ||
    (x.source.kind === "lab_order" && /ferritin/i.test(x.label ?? "")));
const day = (stamp: string) => isoToday(Date.parse(stamp));

/**
 * Call sheet (Patients): every parent to call in one list, the phone in large type, and one
 * press per call for what happened. Each outcome is a parent contact (POST /alerts/contact);
 * Reached and rebooked first moves the booking (POST /alerts/reschedule), then saves the contact.
 */
export function CallSheet({
  p,
  open,
}: {
  p: Access;
  open: (patient: string) => void;
}) {
  const emergency = useEmergency();
  const today = isoToday();
  const { rows, error, refresh } = useAlertRows("/alerts");
  const [off, setOff] = useState<string | null>();
  useEffect(() => {
    request<ClinicSettings>("/clinic-settings")
      .then((r) => setOff(r.data.weekly_off ?? null))
      .catch(() => setOff(null));
  }, []);
  // Outcomes saved on this screen, so a rebooked row (no longer overdue) still shows as called.
  const [done, setDone] = useState<
    { id: string; name: string; text: string; at: string }[]
  >([]);
  const [asking, setAsking] = useState<{ id: string; outcome: Outcome }>();
  const [busy, setBusy] = useState("");
  const follow = edit(p, "alerts") && !emergency;
  const profile = can(p, "profile");

  const list = useMemo(
    () =>
      (rows ?? [])
        .filter(toCall)
        .sort(
          (a, b) =>
            Number(b.bucket === "overdue") - Number(a.bucket === "overdue") ||
            (a.due_on ?? "").localeCompare(b.due_on ?? "") ||
            (a.name ?? "").localeCompare(b.name ?? ""),
        ),
    [rows],
  );
  const calledToday = (x: AlertRow) =>
    done.some((d) => d.id === x.source.id) ||
    (x.contacts[0] && day(x.contacts[0].contacted_at) === today);
  const waiting = list.filter((x) => !calledToday(x));
  const called = [
    ...done,
    ...list
      .filter((x) => calledToday(x) && !done.some((d) => d.id === x.source.id))
      .map((x) => ({
        id: x.source.id,
        name: x.name ?? "",
        text: x.contacts[0]?.notes ?? "Parent contacted",
        at: x.contacts[0]?.contacted_at ?? "",
      })),
  ];

  /**
   * Saves one call. Reached and rebooked moves the booking first and writes the parent contact
   * only once the move has gone through (review loop 3 #1), so the history never says rebooked for
   * a booking that did not move. A day equal to the booking's own day needs no move: the contact
   * alone is saved.
   */
  async function record(x: AlertRow, outcome: Outcome, on = "") {
    const notes = NOTE[outcome](on);
    setBusy(x.source.id);
    let source = x.source;
    let revision = x.updated_at;
    let moved = false;
    // A committed donor stays committed on the new day: staff check they can come.
    let check = "";
    try {
      if (outcome === "rebooked" && on !== x.due_on) {
        const r = await request<{
          updated_at: string;
          arrangement_status?: string;
        }>(
          "/alerts/reschedule",
          "POST",
          {
            source: x.source,
            due_on: on,
            reason: "Rebooked on a call with the parent",
          },
          x.updated_at,
        );
        moved = true;
        check = donorCheck(r.data, on);
        if (x.source.kind === "consultation") {
          // A rescheduled checkup is replaced by a new visit: the call is noted on that visit,
          // and the history still reads it with the earlier one.
          const next = (
            await request<Consultation[]>(
              "/consultations?patient_id=" +
                encodeURIComponent(x.patient_id ?? "") +
                "&status=scheduled&from=" +
                on +
                "&to=" +
                on,
            )
          ).data.find((c) => c.previous_id === x.source.id);
          if (!next) throw Error("The new checkup could not be found.");
          source = { kind: "consultation", id: next.id };
          revision = next.updated_at;
        } else revision = r.data.updated_at;
      }
      await request("/alerts/contact", "POST", { source, notes }, revision);
      setDone((d) => [
        {
          id: x.source.id,
          name: x.name ?? "",
          text: notes,
          at: new Date().toISOString(),
        },
        ...d,
      ]);
      setAsking(undefined);
      toast.success(x.name + ": " + notes + ".", {
        description: check || undefined,
        action:
          outcome === "wrong_number" && profile
            ? { label: "Open profile", onClick: () => open(x.patient_id!) }
            : undefined,
      });
      refresh();
    } catch (e) {
      if (moved) {
        // The booking moved but the note did not save: say so, and leave the row to the refresh.
        setAsking(undefined);
        toast.error(
          x.name +
            " is rebooked for " +
            formatDate(on) +
            ", but the call was not noted: " +
            (e as Error).message +
            (check ? " " + check : ""),
        );
        refresh();
      } else toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const count = waiting.length;
  return (
    <div className="grid gap-4">
      <PageHeader
        title="Call sheet"
        description={
          rows
            ? count
              ? plural(count, "parent", "parents") +
                " to call for overdue transfusions, missed checkups and ferritin tests."
              : "No parents left to call."
            : "Parents to call for overdue transfusions, missed checkups and ferritin tests."
        }
      />
      {error && (
        <ErrorState
          title="The call sheet could not be loaded"
          message={error}
          retry={refresh}
        />
      )}
      {!rows && !error && <LoadingRows rows={5} label="Loading the calls" />}
      {rows && !waiting.length && !called.length && (
        <EmptyState icon={PhoneCall} title="No calls to make">
          No child is overdue and no ferritin test is due.
        </EmptyState>
      )}
      {waiting.length > 0 && (
        <ul aria-label="Parents to call" className="border-t">
          {waiting.map((x) => {
            const id = x.source.id;
            const rebook = follow && edit(p, SOURCE[x.source.kind] ?? "");
            const last = x.contacts[0];
            const ask = asking?.id === id ? asking.outcome : undefined;
            return (
              <li
                key={x.source.kind + id}
                aria-label={x.name ?? undefined}
                className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_11rem] items-center gap-x-5 gap-y-2 border-b py-3 max-lg:grid-cols-[minmax(0,1fr)_11rem]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <PersonAvatar
                    name={x.name ?? ""}
                    mediaId={x.photo_id}
                    size="md"
                    lazy
                  />
                  <div className="min-w-0">
                    {profile ? (
                      <button
                        type="button"
                        onClick={() => open(x.patient_id!)}
                        className="max-w-full truncate text-left font-semibold text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {x.name}
                      </button>
                    ) : (
                      <div className="truncate font-semibold">{x.name}</div>
                    )}
                    <div className="text-sm text-muted-foreground tabular-nums">
                      {x.reg_no}
                      {x.place ? ", " + placeName(x.place) : ""}
                    </div>
                  </div>
                </div>
                <div className="min-w-0 text-sm max-lg:col-span-2 max-lg:row-start-2">
                  <div>
                    <span className="text-foreground">
                      {x.label?.startsWith("Lab test: ")
                        ? x.label.slice(10)
                        : x.label}
                    </span>
                    {", "}
                    <When x={x} today={today} />
                  </div>
                  {last && (
                    <div className="text-muted-foreground">
                      Last call {formatDateTime(last.contacted_at)}:{" "}
                      {last.notes ?? "parent contacted"}
                    </div>
                  )}
                </div>
                <div className="text-right text-lg font-semibold tabular-nums">
                  {x.phone ? (
                    phoneText(x.phone)
                  ) : (
                    <span className="text-sm font-normal text-muted-foreground">
                      Phone not shown
                    </span>
                  )}
                </div>
                {follow && (
                  <div className="col-span-full flex flex-wrap gap-2">
                    {rebook && (
                      <Button
                        size="sm"
                        variant={ask === "rebooked" ? "default" : "outline"}
                        disabled={busy === id}
                        onClick={() => setAsking({ id, outcome: "rebooked" })}
                      >
                        Reached and rebooked
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === id}
                      onClick={() => void record(x, "no_answer")}
                    >
                      No answer
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === id}
                      onClick={() => void record(x, "wrong_number")}
                    >
                      Wrong number
                    </Button>
                    <Button
                      size="sm"
                      variant={ask === "will_come" ? "default" : "outline"}
                      disabled={busy === id}
                      onClick={() => setAsking({ id, outcome: "will_come" })}
                    >
                      Will come on a date
                    </Button>
                  </div>
                )}
                {ask && (
                  <DayForm
                    key={ask}
                    label={ask === "rebooked" ? "Rebook for" : "Coming on"}
                    confirm={ask === "rebooked" ? "Rebook" : "Save"}
                    first={nextClinicDay(today, off)}
                    min={today}
                    busy={busy === id}
                    cancel={() => setAsking(undefined)}
                    save={(on) => void record(x, ask, on)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {called.length > 0 && (
        <section aria-label="Called today" className="grid gap-2">
          <h2 className="text-base font-semibold">Called today</h2>
          <ul className="border-t text-sm">
            {called.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap justify-between gap-x-4 border-b py-2"
              >
                <span>
                  <span className="font-medium text-foreground">{c.name}</span>
                  {": " + c.text}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {formatDateTime(c.at)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The date step of an outcome that needs one: the next clinic day, changeable. */
function DayForm({
  label,
  confirm,
  first,
  min,
  busy,
  cancel,
  save,
}: {
  label: string;
  confirm: string;
  first: string;
  min: string;
  busy: boolean;
  cancel: () => void;
  save: (iso: string) => void;
}) {
  const [on, setOn] = useState(first);
  const bad = !on || on < min;
  return (
    <form
      className="col-span-full flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) save(on);
      }}
    >
      <label className="grid gap-1 text-sm font-medium">
        {label}
        <DateField value={on} onChange={setOn} aria-label={label} />
      </label>
      <Button type="submit" size="sm" disabled={bad || busy}>
        {busy ? "Saving…" : confirm}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={cancel}>
        Cancel
      </Button>
      {on && on < min && (
        <p role="alert" className="text-sm text-danger">
          Choose today or a later day.
        </p>
      )}
    </form>
  );
}
